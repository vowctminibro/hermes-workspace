/**
 * MeCompanionPanel — slim chat panel that lives at the right edge of
 * /me. Posts to /api/me-chat-stream which auto-injects the user's
 * hub.yaml as system context, so the user can ask "what should I focus
 * on?" / "summarise my tools by impact" / "I'm scattered, where should
 * I start?" without re-pasting their state.
 *
 * Read-only in V1: the model can suggest changes but cannot mutate
 * hub.yaml. Inline editing on widgets is the source of truth.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  Sent02Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons'
import { cn } from '@/lib/utils'

type UpdateMarker = {
  path: string
  value: string
  raw: string
}

type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'update'; marker: UpdateMarker }

const HUMAN_PATH_LABEL: Record<string, string> = {
  'current_focus.title': 'Current focus title',
  'current_focus.description': 'Current focus description',
  'identity.display_name': 'Display name',
  'identity.bio': 'Bio',
  'identity.status': 'Status',
  'identity.links': 'Identity links',
  'goals.this_week': 'This week’s goals',
  'goals.long_term': 'Long-term goals',
  tools: 'Tools',
  work_categories: 'Work categories',
  communities: 'Communities',
  subscriptions: 'Subscriptions',
  events: 'Schedule',
}

/**
 * Parse <update path="…" value="…" /> markers out of an assistant
 * message. Hides any trailing partial marker (mid-stream) so the user
 * doesn't see half-typed XML before the closing slash arrives.
 */
function parseSegments(content: string): Array<Segment> {
  const segments: Array<Segment> = []
  // Path is double-quoted; value can be double-quoted (plain string) or
  // single-quoted (JSON arrays whose inner quotes are double).
  const re =
    /<update\s+path="([^"]+)"\s+value=(?:"([^"]*)"|'([^']*)')\s*\/>/g
  let lastIdx = 0
  let match: RegExpExecArray | null = null
  while ((match = re.exec(content)) !== null) {
    if (match.index > lastIdx) {
      segments.push({
        kind: 'text',
        text: content.slice(lastIdx, match.index),
      })
    }
    segments.push({
      kind: 'update',
      marker: {
        path: match[1],
        value: match[2] ?? match[3] ?? '',
        raw: match[0],
      },
    })
    lastIdx = match.index + match[0].length
  }
  if (lastIdx < content.length) {
    segments.push({ kind: 'text', text: content.slice(lastIdx) })
  }
  // Hide partial trailing marker — the user shouldn't see "<update" mid-stream.
  if (segments.length > 0) {
    const last = segments[segments.length - 1]
    if (last.kind === 'text') {
      const partialIdx = last.text.indexOf('<update')
      if (partialIdx !== -1) {
        last.text = last.text.slice(0, partialIdx)
      }
    }
  }
  return segments
}

function ApplyCard({
  marker,
  onApply,
}: {
  marker: UpdateMarker
  onApply: (path: string, parsedValue: unknown) => Promise<void>
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>(
    'idle',
  )
  const [error, setError] = useState<string | null>(null)
  const label = HUMAN_PATH_LABEL[marker.path] ?? marker.path

  // Try to JSON-parse for arrays; fall back to raw string.
  const parsed = useMemo(() => {
    const trimmed = marker.value.trim()
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return JSON.parse(trimmed) as unknown
      } catch {
        return marker.value
      }
    }
    return marker.value
  }, [marker.value])

  const preview = useMemo(() => {
    if (Array.isArray(parsed)) {
      return parsed
        .map((v) => {
          if (v && typeof v === 'object') {
            return Object.entries(v as Record<string, unknown>)
              .filter(([, val]) => val !== undefined && val !== '')
              .map(([k, val]) => `${k}: ${String(val)}`)
              .join(' · ')
          }
          return String(v)
        })
        .join('\n• ')
    }
    return String(parsed)
  }, [parsed])

  const apply = async () => {
    setState('saving')
    setError(null)
    try {
      await onApply(marker.path, parsed)
      setState('done')
    } catch (err) {
      setState('error')
      setError((err as Error).message)
    }
  }

  return (
    <div className="my-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-amber-200/70">
        <span>Suggested change · {label}</span>
        {state === 'done' ? (
          <span className="inline-flex items-center gap-1 text-emerald-300">
            <HugeiconsIcon
              icon={CheckmarkCircle02Icon}
              size={11}
              strokeWidth={1.5}
            />
            Applied
          </span>
        ) : null}
      </div>
      <div className="mb-2 max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-black/30 p-2 text-[12px] text-amber-50">
        {Array.isArray(parsed) ? '• ' + preview : preview}
      </div>
      {state === 'error' && error ? (
        <div className="mb-1 text-[11px] text-rose-300">{error}</div>
      ) : null}
      {state !== 'done' ? (
        <button
          type="button"
          onClick={() => void apply()}
          disabled={state === 'saving'}
          className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-3 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <HugeiconsIcon icon={Tick02Icon} size={11} strokeWidth={1.5} />
          {state === 'saving' ? 'Saving…' : 'Apply'}
        </button>
      ) : null}
    </div>
  )
}

type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  pending?: boolean
}

type Props = {
  config: unknown
  onClose: () => void
  onApplyEdit: (path: string, value: unknown) => Promise<void>
}

export function MeCompanionPanel({ config, onClose, onApplyEdit }: Props) {
  const [messages, setMessages] = useState<Array<ChatMessage>>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Trigger re-fetch indirectly: when config changes (parent reloaded
  // from yaml), the assistant's next reply will see the updated state
  // because the server reads hub.yaml fresh on every request. We don't
  // need to do anything here — just keeping the prop available so React
  // doesn't warn about an unused prop.
  void config

  useEffect(
    function autoScroll() {
      const el = scrollRef.current
      if (!el) return
      el.scrollTop = el.scrollHeight
    },
    [messages],
  )

  useEffect(
    function abortOnUnmount() {
      return function cleanup() {
        abortRef.current?.abort()
      }
    },
    [],
  )

  const send = useCallback(
    async function send(prompt: string) {
      const trimmed = prompt.trim()
      if (!trimmed || sending) return
      setSending(true)
      setInput('')
      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: trimmed,
      }
      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: '',
        pending: true,
      }
      setMessages((prev) => [...prev, userMsg, assistantMsg])

      const controller = new AbortController()
      abortRef.current = controller

      try {
        const allMessages = [...messages, userMsg].map((m) => ({
          role: m.role,
          content: m.content,
        }))
        const res = await fetch('/api/me-chat-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ messages: allMessages }),
          signal: controller.signal,
        })
        if (!res.ok || !res.body) {
          throw new Error(`chat ${res.status}`)
        }
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split('\n\n')
          buffer = blocks.pop() ?? ''
          for (const block of blocks) {
            if (!block.trim()) continue
            let eventName = ''
            let eventData = ''
            for (const line of block.split('\n')) {
              if (line.startsWith('event: ')) eventName = line.slice(7).trim()
              else if (line.startsWith('data: ')) eventData += line.slice(6)
            }
            if (eventName === 'chunk' && eventData) {
              try {
                const parsed = JSON.parse(eventData) as { text?: string }
                if (parsed.text) {
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === assistantMsg.id
                        ? { ...m, content: m.content + parsed.text }
                        : m,
                    ),
                  )
                }
              } catch {
                /* malformed */
              }
            } else if (eventName === 'error' && eventData) {
              try {
                const parsed = JSON.parse(eventData) as { message?: string }
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsg.id
                      ? {
                          ...m,
                          content:
                            m.content +
                            `\n\n_[error: ${parsed.message ?? 'unknown'}]_`,
                        }
                      : m,
                  ),
                )
              } catch {
                /* */
              }
            }
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsg.id
                ? {
                    ...m,
                    content:
                      m.content +
                      `\n\n_[connection error: ${(err as Error).message}]_`,
                  }
                : m,
            ),
          )
        }
      } finally {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsg.id ? { ...m, pending: false } : m,
          ),
        )
        setSending(false)
        abortRef.current = null
      }
    },
    [messages, sending],
  )

  const handleSubmit = useCallback(
    function handleSubmit(e: React.FormEvent) {
      e.preventDefault()
      void send(input)
    },
    [input, send],
  )

  const handleKey = useCallback(
    function handleKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        void send(input)
      }
    },
    [input, send],
  )

  return (
    <div className="flex h-full min-h-0 flex-col text-amber-50">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-amber-500/15 bg-amber-950/40 px-4">
        <div className="flex items-center gap-2 text-[12px] tracking-wide text-amber-200">
          <span className="size-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/60" />
          <span className="font-semibold uppercase">Companion</span>
          <span className="text-amber-100/40">· reads your hub</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMessages([])}
            disabled={messages.length === 0}
            className="rounded p-1.5 text-amber-100/40 hover:bg-amber-500/10 hover:text-amber-100 disabled:opacity-30"
            title="Clear chat"
            aria-label="Clear chat"
          >
            <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-amber-100/40 hover:bg-amber-500/10 hover:text-amber-100"
            title="Close"
            aria-label="Close companion"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-amber-100/50">
            <p className="text-[13px] font-medium text-amber-100/70">
              Ask about your hub
            </p>
            <p className="max-w-[260px] text-[11px] leading-relaxed">
              I see your status, focus, work categories, tools, and goals.
              Try:{' '}
              <span className="italic text-amber-100/70">
                “สรุปงานทั้งหมดของผม” / “where am I scattered?”
              </span>
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((m) => {
              const isUser = m.role === 'user'
              const segments = isUser
                ? null
                : parseSegments(m.content)
              return (
                <div
                  key={m.id}
                  className={cn(
                    'flex',
                    isUser ? 'justify-end' : 'justify-start',
                  )}
                >
                  <div
                    className={cn(
                      'max-w-[92%] rounded-lg px-3 py-2 text-[13px] leading-relaxed',
                      isUser
                        ? 'bg-amber-500/15 text-amber-50 ring-1 ring-amber-500/30 whitespace-pre-wrap'
                        : 'bg-black/35 text-amber-50/90 ring-1 ring-amber-500/15',
                    )}
                  >
                    {isUser ? (
                      m.content
                    ) : (
                      <>
                        {segments?.map((seg, i) =>
                          seg.kind === 'text' ? (
                            <span
                              key={i}
                              className="whitespace-pre-wrap"
                            >
                              {seg.text}
                            </span>
                          ) : (
                            <ApplyCard
                              key={i}
                              marker={seg.marker}
                              onApply={onApplyEdit}
                            />
                          ),
                        )}
                      </>
                    )}
                    {m.pending && m.content === '' ? (
                      <div className="flex gap-1 py-1">
                        <span className="size-1.5 animate-pulse rounded-full bg-amber-300/70" />
                        <span
                          className="size-1.5 animate-pulse rounded-full bg-amber-300/70"
                          style={{ animationDelay: '120ms' }}
                        />
                        <span
                          className="size-1.5 animate-pulse rounded-full bg-amber-300/70"
                          style={{ animationDelay: '240ms' }}
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-amber-500/15 bg-amber-950/30 p-3"
      >
        <div className="flex items-end gap-1.5 rounded-lg border border-amber-500/25 bg-black/30 px-2 py-1.5 focus-within:border-amber-400/60">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKey}
            placeholder="Ask about anything on your hub…"
            rows={1}
            disabled={sending}
            className="flex-1 resize-none bg-transparent text-[13px] text-amber-50 placeholder:text-amber-100/30 focus:outline-none disabled:opacity-50"
            style={{ maxHeight: '120px' }}
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="flex size-7 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-30"
            aria-label="Send"
          >
            <HugeiconsIcon icon={Sent02Icon} size={14} strokeWidth={1.5} />
          </button>
        </div>
      </form>
    </div>
  )
}
