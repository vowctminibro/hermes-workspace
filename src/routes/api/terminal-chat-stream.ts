/**
 * /api/terminal-chat-stream — slim chat completion endpoint backing the
 * terminal companion panel.
 *
 * Talks to MiniMax directly (the user's primary model in this project's
 * Hermes config) instead of routing through the gateway's
 * /v1/chat/completions — at the time this was wired up, the gateway
 * answered that path with zero-token completions. Going direct keeps the
 * companion responsive.
 *
 * Strips MiniMax's <think>…</think> reasoning blocks so only the user-
 * facing response reaches the client. The system prompt nudges replies
 * toward fenced ```bash code blocks for the UI's one-click "Run".
 *
 * Body: { messages: [{role, content}, …], terminalContext?: string }
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
  requireJsonContentType,
} from '../../server/rate-limit'

/**
 * Hermes API keys live in ~/.hermes/.env (per project convention) but vite
 * only auto-loads hermes-workspace/.env. Lazy-merge the parent file once on
 * first call so MINIMAX_API_KEY / XIAOMI_API_KEY are available without
 * forcing the user to duplicate secrets into the workspace's own .env.
 */
let hermesEnvLoaded = false
function ensureHermesEnvLoaded(): void {
  if (hermesEnvLoaded) return
  hermesEnvLoaded = true
  const hermesHome = process.env.HERMES_HOME || join(homedir(), '.hermes')
  const envPath = join(hermesHome, '.env')
  let raw: string
  try {
    raw = readFileSync(envPath, 'utf8')
  } catch {
    return
  }
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (key && !(key in process.env)) {
      process.env[key] = value
    }
  }
}

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

type ChatMessage = { role: string; content: string | Array<ContentPart> }

function messageHasImage(msg: ChatMessage): boolean {
  if (typeof msg.content === 'string') return false
  return msg.content.some((part) => part.type === 'image_url')
}

const SYSTEM_PROMPT = [
  'You are a concise terminal companion embedded next to the user’s shell.',
  'When suggesting commands, wrap them in fenced ```bash code blocks so the',
  'UI can offer a one-click "Run" button. Keep explanations tight (2–4',
  'sentences max unless asked); the user is technical and prefers brevity.',
  'When the user shares terminal output, infer what they want without making',
  'them ask explicitly. Default to safe, reversible commands; flag anything',
  'destructive (rm -rf, DROP, force-push) before suggesting it.',
].join(' ')

const MAX_HISTORY_MESSAGES = 24
const MAX_TERMINAL_CONTEXT_BYTES = 4000

function readContentParts(value: unknown): Array<ContentPart> | null {
  if (!Array.isArray(value)) return null
  const parts: Array<ContentPart> = []
  for (const part of value) {
    if (!part || typeof part !== 'object') continue
    const record = part as Record<string, unknown>
    if (record.type === 'text' && typeof record.text === 'string') {
      parts.push({ type: 'text', text: record.text })
    } else if (record.type === 'image_url') {
      const imageUrl = record.image_url as
        | { url?: unknown }
        | null
        | undefined
      const url =
        imageUrl && typeof imageUrl.url === 'string' ? imageUrl.url : ''
      if (url) parts.push({ type: 'image_url', image_url: { url } })
    }
  }
  return parts.length > 0 ? parts : null
}

function readMessages(value: unknown): Array<ChatMessage> {
  if (!Array.isArray(value)) return []
  const out: Array<ChatMessage> = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const role =
      typeof record.role === 'string' && record.role.trim()
        ? record.role.trim()
        : ''
    if (!role || (role !== 'user' && role !== 'assistant' && role !== 'system'))
      continue

    if (typeof record.content === 'string' && record.content) {
      out.push({ role, content: record.content })
      continue
    }
    const parts = readContentParts(record.content)
    if (parts) {
      out.push({ role, content: parts })
      continue
    }
  }
  return out.slice(-MAX_HISTORY_MESSAGES)
}

/**
 * Streaming filter that drops everything between <think> and </think>
 * markers (MiniMax emits its chain-of-thought there). Buffers a few
 * trailing bytes so partial markers spanning chunks are recognised.
 */
class ThinkStripper {
  private buffer = ''
  private inThink = false
  private static readonly OPEN = '<think>'
  private static readonly CLOSE = '</think>'

  push(chunk: string): string {
    this.buffer += chunk
    let output = ''
    while (true) {
      if (this.inThink) {
        const idx = this.buffer.indexOf(ThinkStripper.CLOSE)
        if (idx === -1) {
          // Hold back enough bytes to spot a future close that gets split
          // across chunks.
          const keep = ThinkStripper.CLOSE.length - 1
          this.buffer = this.buffer.slice(-keep)
          return output
        }
        this.buffer = this.buffer.slice(idx + ThinkStripper.CLOSE.length)
        this.inThink = false
      } else {
        const idx = this.buffer.indexOf(ThinkStripper.OPEN)
        if (idx === -1) {
          // Emit everything except the last few bytes (might be a partial
          // <think> opener).
          const keep = ThinkStripper.OPEN.length - 1
          const safe = Math.max(0, this.buffer.length - keep)
          output += this.buffer.slice(0, safe)
          this.buffer = this.buffer.slice(safe)
          return output
        }
        output += this.buffer.slice(0, idx)
        this.buffer = this.buffer.slice(idx + ThinkStripper.OPEN.length)
        this.inThink = true
      }
    }
  }

  flush(): string {
    if (this.inThink) return ''
    const remaining = this.buffer
    this.buffer = ''
    return remaining
  }
}

type ProviderConfig = {
  baseUrl: string
  apiKey: string
  model: string
}

function xiaomiVision(): ProviderConfig | null {
  const key = process.env.XIAOMI_API_KEY
  if (!key) return null
  return {
    baseUrl: (
      process.env.XIAOMI_BASE_URL || 'https://token-plan-sgp.xiaomimimo.com/v1'
    ).replace(/\/+$/, ''),
    apiKey: key,
    model: process.env.XIAOMI_VISION_MODEL || 'mimo-v2-omni',
  }
}

function minimaxText(): ProviderConfig | null {
  const key = process.env.MINIMAX_API_KEY
  if (!key) return null
  return {
    baseUrl: (process.env.MINIMAX_BASE_URL || 'https://api.minimax.io/v1')
      .replace(/\/+$/, ''),
    apiKey: key,
    model: process.env.MINIMAX_MODEL || 'MiniMax-M2.7',
  }
}

function xiaomiText(): ProviderConfig | null {
  const key = process.env.XIAOMI_API_KEY
  if (!key) return null
  return {
    baseUrl: (
      process.env.XIAOMI_BASE_URL || 'https://token-plan-sgp.xiaomimimo.com/v1'
    ).replace(/\/+$/, ''),
    apiKey: key,
    model: process.env.XIAOMI_MODEL || 'mimo-v2-pro',
  }
}

/**
 * Pick a provider based on what's actually in the request: any image
 * attachment forces the vision-capable Xiaomi omni model (MiniMax-M2.x is
 * text-only and silently drops images). Plain text messages prefer
 * MiniMax — it's the user's primary, faster, and doesn't burn the
 * limited Xiaomi quota window.
 */
function pickProvider(messages: Array<ChatMessage>): ProviderConfig | null {
  const needsVision = messages.some(messageHasImage)
  if (needsVision) {
    return xiaomiVision() ?? minimaxText() ?? xiaomiText()
  }
  return minimaxText() ?? xiaomiText()
}

export const Route = createFileRoute('/api/terminal-chat-stream')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const csrfCheck = requireJsonContentType(request)
        if (csrfCheck) return csrfCheck
        const ip = getClientIp(request)
        if (!rateLimit(`terminal-chat:${ip}`, 30, 60_000)) {
          return rateLimitResponse()
        }

        ensureHermesEnvLoaded()

        const body = (await request.json().catch(() => ({}))) as Record<
          string,
          unknown
        >
        const messages = readMessages(body.messages)
        if (messages.length === 0) {
          return new Response(
            JSON.stringify({ ok: false, error: 'messages required' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          )
        }

        const provider = pickProvider(messages)
        if (!provider) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                'No model provider configured. Set MINIMAX_API_KEY or XIAOMI_API_KEY in ~/.hermes/.env.',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          )
        }

        const terminalContext =
          typeof body.terminalContext === 'string'
            ? body.terminalContext.slice(-MAX_TERMINAL_CONTEXT_BYTES)
            : ''

        // MiniMax rejects multi-system message lists with error 2013
        // ("invalid chat setting"). Merge all system content into a single
        // leading system message, then any user/assistant turns from the
        // panel.
        const systemParts = [SYSTEM_PROMPT]
        if (terminalContext.trim()) {
          systemParts.push(
            'Recent terminal output (most recent at the bottom):\n```\n' +
              terminalContext +
              '\n```',
          )
        }
        const finalMessages: Array<ChatMessage> = [
          { role: 'system', content: systemParts.join('\n\n') },
        ]
        for (const msg of messages) {
          // The companion only persists user/assistant turns, but defensively
          // skip any rogue system role coming up from the client.
          if (msg.role === 'system') continue
          finalMessages.push(msg)
        }

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const encoder = new TextEncoder()
            const send = (event: string, data: unknown) => {
              controller.enqueue(
                encoder.encode(
                  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
                ),
              )
            }
            const stripper = new ThinkStripper()
            try {
              const upstream = await fetch(
                `${provider.baseUrl}/chat/completions`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${provider.apiKey}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    model: provider.model,
                    messages: finalMessages,
                    stream: true,
                  }),
                },
              )
              if (!upstream.ok || !upstream.body) {
                const text = await upstream.text().catch(() => '')
                send('error', {
                  message: `provider ${upstream.status}: ${text.slice(0, 200)}`,
                })
                send('done', {})
                controller.close()
                return
              }

              const reader = upstream.body.getReader()
              const decoder = new TextDecoder()
              let buffer = ''
              // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                buffer += decoder.decode(value, { stream: true })
                let nlIdx = buffer.indexOf('\n')
                while (nlIdx !== -1) {
                  const line = buffer.slice(0, nlIdx).trim()
                  buffer = buffer.slice(nlIdx + 1)
                  nlIdx = buffer.indexOf('\n')
                  if (!line.startsWith('data:')) continue
                  const payload = line.slice(5).trim()
                  if (!payload || payload === '[DONE]') continue
                  try {
                    const parsed = JSON.parse(payload) as {
                      choices?: Array<{
                        delta?: { content?: string | null }
                      }>
                    }
                    const content = parsed.choices?.[0]?.delta?.content
                    if (typeof content === 'string' && content) {
                      const visible = stripper.push(content)
                      if (visible) send('chunk', { text: visible })
                    }
                  } catch {
                    /* ignore malformed line */
                  }
                }
              }
              const tail = stripper.flush()
              if (tail) send('chunk', { text: tail })
              send('done', {})
            } catch (err) {
              const message =
                err instanceof Error ? err.message : 'unknown error'
              send('error', { message })
            } finally {
              controller.close()
            }
          },
        })

        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          },
        })
      },
    },
  },
})
