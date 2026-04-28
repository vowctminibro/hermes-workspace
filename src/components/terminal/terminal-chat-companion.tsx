/**
 * TerminalChatCompanion — AI chat panel that lives next to the terminal.
 *
 * Uses /api/terminal-chat-stream (which proxies to the Hermes gateway)
 * for streamed responses. Each user message is sent with a snapshot of
 * recent terminal output so the model can reference what's on screen.
 *
 * Bash code blocks in assistant replies render with a "Run" affordance
 * that pipes the command back into the active terminal via the parent's
 * onRunCommand callback.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  Delete02Icon,
  PlayIcon,
  Sent02Icon,
} from '@hugeicons/core-free-icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTerminalPanelStore } from '@/stores/terminal-panel-store'
import type { TerminalChatMessage } from '@/stores/terminal-panel-store'

type Props = {
  /** Returns recent terminal output that should be sent as model context. */
  getTerminalContext: () => string
  /** Pipes a command into the active terminal (appends \r). */
  onRunCommand: (command: string) => void
}

type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'code'; lang: string; code: string }

function parseSegments(content: string): Array<Segment> {
  const re = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g
  const segments: Array<Segment> = []
  let lastIndex = 0
  let match: RegExpExecArray | null = null
  while ((match = re.exec(content)) !== null) {
    if (match.index > lastIndex) {
      const text = content.slice(lastIndex, match.index)
      if (text) segments.push({ kind: 'text', text })
    }
    segments.push({
      kind: 'code',
      lang: match[1] || 'text',
      code: match[2].replace(/\n$/, ''),
    })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < content.length) {
    const tail = content.slice(lastIndex)
    if (tail) segments.push({ kind: 'text', text: tail })
  }
  // Streaming partials: a half-arrived ``` opener won't have a closing
  // fence yet. Detect that and flip the trailing text into an in-progress
  // code block so we don't flicker the user's eyes by switching layout
  // when the closing fence finally arrives.
  if (segments.length === 0) return [{ kind: 'text', text: content }]
  const last = segments[segments.length - 1]
  if (last.kind === 'text') {
    const openerMatch = last.text.match(/```([a-zA-Z0-9_-]*)\n?([\s\S]*)$/)
    if (openerMatch) {
      const before = last.text.slice(0, openerMatch.index)
      const newSegs: Array<Segment> = []
      if (before) newSegs.push({ kind: 'text', text: before })
      newSegs.push({
        kind: 'code',
        lang: openerMatch[1] || 'text',
        code: openerMatch[2],
      })
      segments.splice(segments.length - 1, 1, ...newSegs)
    }
  }
  return segments
}

function CodeSegment({
  lang,
  code,
  onRun,
}: {
  lang: string
  code: string
  onRun: (cmd: string) => void
}) {
  const isRunnable =
    lang === 'bash' || lang === 'sh' || lang === 'shell' || lang === 'zsh'
  return (
    <div className="overflow-hidden rounded-md border border-zinc-700/70 bg-zinc-900/60">
      <div className="flex items-center justify-between border-b border-zinc-700/70 bg-zinc-800/60 px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-400">
        <span>{lang}</span>
        {isRunnable ? (
          <button
            type="button"
            onClick={() => onRun(code)}
            className="flex items-center gap-1 rounded bg-teal-500/10 px-1.5 py-0.5 text-[10px] font-medium text-teal-300 hover:bg-teal-500/20"
            title="Run in active terminal"
          >
            <HugeiconsIcon icon={PlayIcon} size={10} strokeWidth={2} />
            Run
          </button>
        ) : null}
      </div>
      <pre className="overflow-x-auto p-2 font-mono text-[11.5px] leading-relaxed text-zinc-100">
        {code}
      </pre>
    </div>
  )
}

function MessageBody({
  message,
  onRun,
}: {
  message: TerminalChatMessage
  onRun: (cmd: string) => void
}) {
  const segments = useMemo(
    () => parseSegments(message.content),
    [message.content],
  )
  return (
    <div className="space-y-2">
      {segments.map(function renderSegment(segment, idx) {
        if (segment.kind === 'text') {
          return (
            <div
              key={idx}
              className="whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-200"
            >
              {segment.text}
            </div>
          )
        }
        return (
          <CodeSegment
            key={idx}
            lang={segment.lang}
            code={segment.code}
            onRun={onRun}
          />
        )
      })}
      {message.pending && message.content === '' ? (
        <div className="flex gap-1 py-1">
          <span className="size-1.5 animate-pulse rounded-full bg-zinc-500" />
          <span
            className="size-1.5 animate-pulse rounded-full bg-zinc-500"
            style={{ animationDelay: '120ms' }}
          />
          <span
            className="size-1.5 animate-pulse rounded-full bg-zinc-500"
            style={{ animationDelay: '240ms' }}
          />
        </div>
      ) : null}
    </div>
  )
}

export function TerminalChatCompanion({
  getTerminalContext,
  onRunCommand,
}: Props) {
  const messages = useTerminalPanelStore((state) => state.chatMessages)
  const addChatMessage = useTerminalPanelStore((state) => state.addChatMessage)
  const appendToChatMessage = useTerminalPanelStore(
    (state) => state.appendToChatMessage,
  )
  const finalizeChatMessage = useTerminalPanelStore(
    (state) => state.finalizeChatMessage,
  )
  const clearChatMessages = useTerminalPanelStore(
    (state) => state.clearChatMessages,
  )
  const setChatPanelVisible = useTerminalPanelStore(
    (state) => state.setChatPanelVisible,
  )

  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Auto-scroll to bottom on new content.
  useEffect(
    function autoScroll() {
      const el = scrollRef.current
      if (!el) return
      el.scrollTop = el.scrollHeight
    },
    [messages],
  )

  // Cancel any in-flight stream when the component unmounts (panel closed).
  useEffect(function abortOnUnmount() {
    return function cleanup() {
      abortRef.current?.abort()
    }
  }, [])

  const send = useCallback(
    async function send(prompt: string) {
      const trimmed = prompt.trim()
      if (!trimmed || sending) return
      setSending(true)
      setInput('')

      const userMsg: TerminalChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: trimmed,
      }
      const assistantMsg: TerminalChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: '',
        pending: true,
      }
      addChatMessage(userMsg)
      addChatMessage(assistantMsg)

      const controller = new AbortController()
      abortRef.current = controller

      const allMessages = useTerminalPanelStore
        .getState()
        .chatMessages.filter(function notEmpty(m) {
          return m.content.trim().length > 0
        })
        .map(function toApiShape(m) {
          return { role: m.role, content: m.content }
        })

      try {
        const response = await fetch('/api/terminal-chat-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: allMessages,
            terminalContext: getTerminalContext(),
          }),
          signal: controller.signal,
        })
        if (!response.ok || !response.body) {
          throw new Error(`chat: ${response.status}`)
        }
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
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
                if (parsed.text)
                  appendToChatMessage(assistantMsg.id, parsed.text)
              } catch {
                /* ignore malformed chunk */
              }
            } else if (eventName === 'error' && eventData) {
              try {
                const parsed = JSON.parse(eventData) as { message?: string }
                appendToChatMessage(
                  assistantMsg.id,
                  `\n\n_[error: ${parsed.message ?? 'unknown'}]_`,
                )
              } catch {
                /* */
              }
            }
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          appendToChatMessage(
            assistantMsg.id,
            `\n\n_[connection error: ${(err as Error).message}]_`,
          )
        }
      } finally {
        finalizeChatMessage(assistantMsg.id)
        setSending(false)
        abortRef.current = null
      }
    },
    [
      addChatMessage,
      appendToChatMessage,
      finalizeChatMessage,
      getTerminalContext,
      sending,
    ],
  )

  const handleSubmit = useCallback(
    function handleSubmit(event: React.FormEvent) {
      event.preventDefault()
      void send(input)
    },
    [input, send],
  )

  const handleKeyDown = useCallback(
    function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        void send(input)
      }
    },
    [input, send],
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-950 text-zinc-200">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-zinc-800/70 bg-zinc-900/80 px-3 text-[11px] tracking-wide text-zinc-400">
        <div className="flex items-center gap-2">
          <span className="size-1.5 rounded-full bg-teal-400/90 shadow-[0_0_6px] shadow-teal-400/60" />
          <span className="font-medium uppercase text-zinc-300">
            Companion
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50"
            onClick={() => clearChatMessages()}
            aria-label="Clear chat"
            title="Clear chat history"
          >
            <HugeiconsIcon icon={Delete02Icon} size={16} strokeWidth={1.5} />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50"
            onClick={() => setChatPanelVisible(false)}
            aria-label="Close companion"
            title="Close (Cmd+J)"
          >
            <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.5} />
          </Button>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-zinc-500">
            <p className="text-[13px] font-medium text-zinc-400">
              Ask about the terminal
            </p>
            <p className="max-w-[260px] text-[11px] leading-relaxed">
              I can read your recent output, suggest commands, and run them
              for you. Try:{' '}
              <span className="italic text-zinc-400">
                "what's eating disk?"
              </span>
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map(function renderMessage(message) {
              const isUser = message.role === 'user'
              return (
                <div
                  key={message.id}
                  className={cn(
                    'flex',
                    isUser ? 'justify-end' : 'justify-start',
                  )}
                >
                  <div
                    className={cn(
                      'max-w-[92%] rounded-lg px-3 py-2',
                      isUser
                        ? 'bg-teal-500/15 text-teal-50 ring-1 ring-teal-500/30'
                        : 'bg-zinc-900/80 text-zinc-100 ring-1 ring-zinc-800',
                    )}
                  >
                    {isUser ? (
                      <div className="whitespace-pre-wrap text-[13px] leading-relaxed">
                        {message.content}
                      </div>
                    ) : (
                      <MessageBody
                        message={message}
                        onRun={onRunCommand}
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-zinc-800/70 bg-zinc-900/40 p-2"
      >
        <div className="flex items-end gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2 py-1.5 focus-within:border-teal-500/60">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask anything…"
            rows={1}
            disabled={sending}
            className="flex-1 resize-none bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:opacity-50"
            style={{ maxHeight: '120px' }}
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="flex size-7 shrink-0 items-center justify-center rounded-md bg-teal-500/15 text-teal-300 hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-30"
            aria-label="Send"
          >
            <HugeiconsIcon icon={Sent02Icon} size={14} strokeWidth={1.5} />
          </button>
        </div>
      </form>
    </div>
  )
}
