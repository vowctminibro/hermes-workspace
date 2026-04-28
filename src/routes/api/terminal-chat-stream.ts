/**
 * /api/terminal-chat-stream — slim chat completion endpoint backing the
 * terminal companion panel.
 *
 * Accepts a free-form message history plus an optional terminal context
 * snippet, prepends a system prompt that primes the model to suggest
 * shell commands as fenced bash blocks (the UI parses these and offers
 * one-click "Run in terminal"), and streams content chunks back as SSE.
 *
 * Body: { messages: [{role, content}, …], terminalContext?: string }
 */
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
  requireJsonContentType,
} from '../../server/rate-limit'
import { openaiChat } from '../../server/openai-compat-api'
import type { OpenAICompatMessage } from '../../server/openai-compat-api'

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

function sanitizeContent(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function readMessages(value: unknown): Array<OpenAICompatMessage> {
  if (!Array.isArray(value)) return []
  const out: Array<OpenAICompatMessage> = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const role =
      typeof record.role === 'string' && record.role.trim()
        ? record.role.trim()
        : ''
    const content = sanitizeContent(record.content)
    if (!role || !content) continue
    if (role !== 'user' && role !== 'assistant' && role !== 'system') continue
    out.push({ role, content })
  }
  return out.slice(-MAX_HISTORY_MESSAGES)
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

        const terminalContext =
          typeof body.terminalContext === 'string'
            ? body.terminalContext.slice(-MAX_TERMINAL_CONTEXT_BYTES)
            : ''

        const finalMessages: Array<OpenAICompatMessage> = [
          { role: 'system', content: SYSTEM_PROMPT },
        ]
        if (terminalContext.trim()) {
          finalMessages.push({
            role: 'system',
            content:
              'Recent terminal output (most recent at the bottom):\n```\n' +
              terminalContext +
              '\n```',
          })
        }
        finalMessages.push(...messages)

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
            try {
              const generator = await openaiChat(finalMessages, {
                stream: true,
              })
              for await (const chunk of generator) {
                if (chunk.type === 'content' && chunk.text) {
                  send('chunk', { text: chunk.text })
                }
                // reasoning + tool chunks are dropped for the slim panel —
                // the user is in a terminal, they want answers, not a
                // play-by-play of tool decisions.
              }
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
