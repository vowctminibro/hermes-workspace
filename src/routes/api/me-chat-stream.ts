/**
 * /api/me-chat-stream — chat endpoint backing the /me companion panel.
 *
 * Auto-injects the user's hub.yaml as a system message so the AI can
 * answer "what should I focus on this week?" / "summarise my tools"
 * without the user re-pasting context. Reuses the same MiniMax-direct
 * path as terminal-chat-stream (Hermes gateway's OpenAI-compat proxy
 * still answers with empty completions for /v1/chat/completions).
 *
 * V1 is read-only: the AI cannot write back to hub.yaml. Tool-call
 * driven edits are deferred — the user still updates by clicking the
 * pencil on widgets. This keeps the AI's responses safe-by-default
 * (no risk of an LLM nuking your goals list) while still giving rich
 * advisory chat.
 *
 * Body: { messages: [{role, content}, …] }
 */
import { readFileSync, existsSync } from 'node:fs'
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
import { readHubConfig } from '../../server/hub-config'

let hermesEnvLoaded = false
function ensureHermesEnv(): void {
  if (hermesEnvLoaded) return
  hermesEnvLoaded = true
  const envPath = join(
    process.env.HERMES_HOME || join(homedir(), '.hermes'),
    '.env',
  )
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq === -1) continue
    const k = t.slice(0, eq).trim()
    let v = t.slice(eq + 1).trim()
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1)
    }
    if (k && !(k in process.env)) process.env[k] = v
  }
}

type ChatMessage = { role: string; content: string }

const SYSTEM_PROMPT = `
You are embedded in Vow's personal hub at /me — a private dashboard with
his identity, current focus, status, work categories, tools, communities,
goals, and subscriptions. Help him think clearly about what is on the
page: surface patterns, suggest reframes, ask one sharp question when
he is scattered, summarise when he asks.

Reply in whichever language he opens with (Thai / English / mixed). Keep
prose tight: 2–4 sentences unless asked for depth.

# Editing the hub

When the user asks you to CHANGE something on the hub, do NOT just
describe the change in prose — emit a special self-closing marker the UI
will turn into a one-click "Apply" button. The user always confirms by
clicking; nothing is saved automatically.

Marker format (must be exactly this shape, on its own line):

<update path="PATH" value="VALUE" />

Allowed paths and value shapes:

  Scalars (string):
    - current_focus.title
    - current_focus.description
    - identity.display_name
    - identity.bio
    - identity.status

  String arrays (JSON-encoded):
    - goals.this_week        e.g. ["ship hub","write README"]
    - goals.long_term

  Object arrays (JSON-encoded — send the FULL list):
    - identity.links         items: {label, url, icon}
    - tools                  items: {name, category, note}
    - work_categories        items: {name, description, status}
    - communities            items: {name, role, url}
    - subscriptions          items: {name, cost, renews}
    - events                 items: {date, time, title, description}
                             (date format YYYY-MM-DD, time HH:MM)

Rules:
1. Use double quotes around path. For SCALAR values, use double quotes:
     <update path="current_focus.title" value="Q2 launch" />
   For ARRAY values, wrap the JSON in single quotes so its inner
   double quotes don't collide:
     <update path="goals.this_week" value='["ship hub","write README"]' />
     <update path="tools" value='[{"name":"Linear","category":"Project tracking","note":""}]' />
2. For any ARRAY path you MUST send the FULL NEW ARRAY, not just the
   delta. If the user says "เพิ่ม tool X", read the current tools
   from the hub context above and emit an array containing the existing
   items plus the new one. Same for delete: emit the array WITHOUT the
   removed item. Same for edit: emit the array with the item replaced.
3. Keep object fields you don't need to change populated with the
   existing value, never blank, so the existing data isn't wiped.
4. Place the marker AFTER your short prose explanation, on its own line.
5. Do not emit a marker if the user is just asking a question or
   thinking out loud. Only emit when there is a clear, specific change.
   If unsure, ask one clarifying question first.
6. Never emit markers for paths not in the list above.
`.trim()

const MAX_HISTORY_MESSAGES = 24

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
          this.buffer = this.buffer.slice(-(ThinkStripper.CLOSE.length - 1))
          return output
        }
        this.buffer = this.buffer.slice(idx + ThinkStripper.CLOSE.length)
        this.inThink = false
      } else {
        const idx = this.buffer.indexOf(ThinkStripper.OPEN)
        if (idx === -1) {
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
    const t = this.buffer
    this.buffer = ''
    return t
  }
}

function readMessages(value: unknown): Array<ChatMessage> {
  if (!Array.isArray(value)) return []
  const out: Array<ChatMessage> = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const r = entry as Record<string, unknown>
    const role =
      typeof r.role === 'string' && r.role.trim() ? r.role.trim() : ''
    const content = typeof r.content === 'string' ? r.content : ''
    if (!role || !content) continue
    if (role !== 'user' && role !== 'assistant') continue
    out.push({ role, content })
  }
  return out.slice(-MAX_HISTORY_MESSAGES)
}

function buildHubContext(): string {
  const cfg = readHubConfig()
  const lines: Array<string> = []
  if (cfg.identity?.display_name) {
    lines.push(`Name: ${cfg.identity.display_name}`)
  }
  if (cfg.identity?.bio) lines.push(`Bio: ${cfg.identity.bio}`)
  if (cfg.identity?.status) lines.push(`Status: ${cfg.identity.status}`)
  if (cfg.current_focus?.title) {
    lines.push(`Current focus: ${cfg.current_focus.title}`)
    if (cfg.current_focus.description) {
      lines.push(`Focus details: ${cfg.current_focus.description}`)
    }
  }
  if (cfg.work_categories && cfg.work_categories.length > 0) {
    lines.push('')
    lines.push('Work categories:')
    for (const w of cfg.work_categories) {
      lines.push(
        `  - ${w.name ?? '(unnamed)'}: ${w.description ?? ''}` +
          (w.status ? ` [now: ${w.status}]` : ''),
      )
    }
  }
  if (cfg.tools && cfg.tools.length > 0) {
    lines.push('')
    lines.push('Tools used:')
    for (const t of cfg.tools) {
      lines.push(
        `  - ${t.name ?? ''}` +
          (t.category ? ` (${t.category})` : '') +
          (t.note ? ` — ${t.note}` : ''),
      )
    }
  }
  if (cfg.goals?.this_week && cfg.goals.this_week.length > 0) {
    lines.push('')
    lines.push('This week’s goals:')
    for (const g of cfg.goals.this_week) lines.push(`  - ${g}`)
  }
  if (cfg.goals?.long_term && cfg.goals.long_term.length > 0) {
    lines.push('')
    lines.push('Long-term ambitions:')
    for (const g of cfg.goals.long_term) lines.push(`  - ${g}`)
  }
  if (cfg.identity?.links && cfg.identity.links.length > 0) {
    lines.push('')
    lines.push('Links:')
    for (const l of cfg.identity.links) {
      lines.push(`  - ${l.label ?? ''} → ${l.url ?? ''}`)
    }
  }
  if (lines.length === 0) {
    return 'The user has not filled out their hub yet — encourage them to start by adding a status, current focus, or one work category.'
  }
  return lines.join('\n')
}

export const Route = createFileRoute('/api/me-chat-stream')({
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
        if (!rateLimit(`me-chat:${ip}`, 30, 60_000)) {
          return rateLimitResponse()
        }

        ensureHermesEnv()
        const minimaxKey = process.env.MINIMAX_API_KEY
        const xiaomiKey = process.env.XIAOMI_API_KEY
        if (!minimaxKey && !xiaomiKey) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                'No model provider — set MINIMAX_API_KEY or XIAOMI_API_KEY in ~/.hermes/.env',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          )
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

        // Single combined system message — MiniMax 2013s on multi-system.
        const systemContent =
          SYSTEM_PROMPT +
          '\n\nThe user’s hub right now:\n```\n' +
          buildHubContext() +
          '\n```'

        const apiKey = minimaxKey || xiaomiKey || ''
        const baseUrl = minimaxKey
          ? (process.env.MINIMAX_BASE_URL || 'https://api.minimax.io/v1').replace(
              /\/+$/,
              '',
            )
          : (
              process.env.XIAOMI_BASE_URL ||
              'https://token-plan-sgp.xiaomimimo.com/v1'
            ).replace(/\/+$/, '')
        const model = minimaxKey
          ? process.env.MINIMAX_MODEL || 'MiniMax-M2.7'
          : process.env.XIAOMI_MODEL || 'mimo-v2-pro'

        const finalMessages = [
          { role: 'system', content: systemContent },
          ...messages,
        ]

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
              const upstream = await fetch(`${baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${apiKey}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  model,
                  messages: finalMessages,
                  stream: true,
                }),
              })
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
              // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                buffer += decoder.decode(value, { stream: true })
                let nl = buffer.indexOf('\n')
                while (nl !== -1) {
                  const line = buffer.slice(0, nl).trim()
                  buffer = buffer.slice(nl + 1)
                  nl = buffer.indexOf('\n')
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
                    /* malformed chunk */
                  }
                }
              }
              const tail = stripper.flush()
              if (tail) send('chunk', { text: tail })
              send('done', {})
            } catch (err) {
              send('error', {
                message: err instanceof Error ? err.message : 'unknown',
              })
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
