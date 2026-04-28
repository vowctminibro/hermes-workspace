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
  Attachment01Icon,
  File01Icon,
  PlayIcon,
  Sent02Icon,
} from '@hugeicons/core-free-icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useTerminalPanelStore } from '@/stores/terminal-panel-store'
import type {
  TerminalChatAttachment,
  TerminalChatMessage,
} from '@/stores/terminal-panel-store'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_ATTACHMENTS_PER_MESSAGE = 5
const TEXT_MIME_PATTERN = /^(text\/|application\/(json|xml|yaml|x-yaml|x-sh|javascript|typescript|toml))/i
const TEXT_EXT_PATTERN =
  /\.(txt|md|markdown|json|jsonl|ya?ml|toml|csv|tsv|log|sh|bash|zsh|fish|js|mjs|cjs|jsx|ts|tsx|py|rb|go|rs|c|h|cpp|hpp|java|kt|swift|php|sql|html?|css|scss|less|env|gitignore|dockerfile|conf|ini|xml)$/i
const IMAGE_MIME_PATTERN = /^image\//i

type Props = {
  /** Returns recent terminal output that should be sent as model context. */
  getTerminalContext: () => string
  /** Pipes a command into the active terminal (appends \r). */
  onRunCommand: (command: string) => void
}

function classifyFile(file: File): {
  kind: 'image' | 'text' | 'unsupported'
  contentType: string
} {
  const mime = (file.type || '').toLowerCase()
  if (mime && IMAGE_MIME_PATTERN.test(mime)) {
    return { kind: 'image', contentType: mime }
  }
  if (mime && TEXT_MIME_PATTERN.test(mime)) {
    return { kind: 'text', contentType: mime }
  }
  // Some text-shaped files come through with empty type or octet-stream;
  // fall back to extension sniffing.
  if (TEXT_EXT_PATTERN.test(file.name)) {
    return { kind: 'text', contentType: mime || 'text/plain' }
  }
  return { kind: 'unsupported', contentType: mime || 'application/octet-stream' }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsText(file)
  })
}

async function fileToAttachment(
  file: File,
): Promise<TerminalChatAttachment | { error: string }> {
  if (file.size > MAX_FILE_BYTES) {
    return { error: `${file.name}: too large (max 5 MB)` }
  }
  const { kind, contentType } = classifyFile(file)
  if (kind === 'unsupported') {
    return { error: `${file.name}: unsupported file type` }
  }
  try {
    const payload =
      kind === 'image' ? await readFileAsDataUrl(file) : await readFileAsText(file)
    return {
      id: crypto.randomUUID(),
      kind,
      name: file.name,
      contentType,
      size: file.size,
      payload,
    }
  } catch (err) {
    return { error: `${file.name}: ${(err as Error).message}` }
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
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
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<TerminalChatAttachment>
  >([])
  const [attachError, setAttachError] = useState<string | null>(null)
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef(0)

  const addFiles = useCallback(async function addFiles(files: Array<File>) {
    if (files.length === 0) return
    setAttachError(null)
    const additions: Array<TerminalChatAttachment> = []
    const errors: Array<string> = []
    const remaining =
      MAX_ATTACHMENTS_PER_MESSAGE - pendingAttachments.length
    for (const file of files.slice(0, remaining)) {
      const result = await fileToAttachment(file)
      if ('error' in result) errors.push(result.error)
      else additions.push(result)
    }
    if (files.length > remaining) {
      errors.push(
        `(${files.length - remaining} file(s) skipped — max ${MAX_ATTACHMENTS_PER_MESSAGE} per message)`,
      )
    }
    if (additions.length > 0) {
      setPendingAttachments((prev) => [...prev, ...additions])
    }
    if (errors.length > 0) setAttachError(errors.join('; '))
  }, [pendingAttachments.length])

  const removeAttachment = useCallback(function removeAttachment(id: string) {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id))
  }, [])

  const handleFilePick = useCallback(
    function handleFilePick(event: React.ChangeEvent<HTMLInputElement>) {
      const files = Array.from(event.target.files ?? [])
      void addFiles(files)
      // Reset so the same file can be re-selected after removal.
      event.target.value = ''
    },
    [addFiles],
  )

  const handlePaste = useCallback(
    function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
      const items = Array.from(event.clipboardData.files)
      if (items.length === 0) return
      event.preventDefault()
      void addFiles(items)
    },
    [addFiles],
  )

  const handleDragEnter = useCallback(
    function handleDragEnter(event: React.DragEvent) {
      // Only react to file drags, not text or internal element drags.
      if (!event.dataTransfer.types.includes('Files')) return
      dragDepthRef.current += 1
      if (dragDepthRef.current === 1) setIsDraggingFiles(true)
    },
    [],
  )
  const handleDragLeave = useCallback(function handleDragLeave() {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setIsDraggingFiles(false)
  }, [])
  const handleDragOver = useCallback(function handleDragOver(
    event: React.DragEvent,
  ) {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault()
  }, [])
  const handleDrop = useCallback(
    function handleDrop(event: React.DragEvent) {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      dragDepthRef.current = 0
      setIsDraggingFiles(false)
      const files = Array.from(event.dataTransfer.files)
      void addFiles(files)
    },
    [addFiles],
  )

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
      const attachmentsToSend = pendingAttachments
      if ((!trimmed && attachmentsToSend.length === 0) || sending) return
      setSending(true)
      setInput('')
      setPendingAttachments([])
      setAttachError(null)

      const userMsg: TerminalChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        content: trimmed,
        attachments:
          attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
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

      // Build the API-ready history. Text-file attachments get inlined into
      // the message body inside <file> tags so the model treats them as
      // verbatim content. Image attachments turn the user message into a
      // multi-part array — the server routes that to a vision-capable
      // model (Xiaomi omni).
      const allMessages = useTerminalPanelStore
        .getState()
        .chatMessages.filter(function nonEmpty(m) {
          return m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0
        })
        .map(function toApiShape(m) {
          if (m.role !== 'user' || !m.attachments || m.attachments.length === 0) {
            return { role: m.role, content: m.content }
          }
          const textAttachments = m.attachments.filter(
            (a) => a.kind === 'text',
          )
          const imageAttachments = m.attachments.filter(
            (a) => a.kind === 'image',
          )
          let textBody = m.content
          for (const a of textAttachments) {
            textBody += `\n\n<file name="${a.name.replace(/"/g, '&quot;')}" type="${a.contentType}">\n${a.payload}\n</file>`
          }
          if (imageAttachments.length === 0) {
            return { role: m.role, content: textBody }
          }
          const parts: Array<
            { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
          > = [
            { type: 'text', text: textBody || '(see attached image)' },
            ...imageAttachments.map((a) => ({
              type: 'image_url' as const,
              image_url: { url: a.payload },
            })),
          ]
          return { role: m.role, content: parts }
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
    <div
      className="relative flex h-full min-h-0 flex-col bg-zinc-950 text-zinc-200"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {isDraggingFiles ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-teal-400/70 bg-teal-500/10 text-sm font-medium text-teal-200">
          Drop file(s) to attach
        </div>
      ) : null}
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
                      <div className="space-y-2">
                        {message.content ? (
                          <div className="whitespace-pre-wrap text-[13px] leading-relaxed">
                            {message.content}
                          </div>
                        ) : null}
                        {message.attachments && message.attachments.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {message.attachments.map(function renderAttachment(a) {
                              if (a.kind === 'image') {
                                return (
                                  <img
                                    key={a.id}
                                    src={a.payload}
                                    alt={a.name}
                                    className="max-h-32 max-w-full rounded border border-zinc-700/60 object-cover"
                                  />
                                )
                              }
                              return (
                                <span
                                  key={a.id}
                                  className="inline-flex items-center gap-1 rounded-md bg-zinc-900/60 px-2 py-1 text-[11px] text-zinc-300 ring-1 ring-zinc-700/60"
                                  title={`${a.name} · ${formatBytes(a.size)}`}
                                >
                                  <HugeiconsIcon
                                    icon={File01Icon}
                                    size={12}
                                    strokeWidth={1.5}
                                  />
                                  {a.name}
                                </span>
                              )
                            })}
                          </div>
                        ) : null}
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
        {pendingAttachments.length > 0 ? (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {pendingAttachments.map(function renderChip(a) {
              return (
                <span
                  key={a.id}
                  className="group inline-flex items-center gap-1.5 rounded-md bg-zinc-800 px-2 py-1 text-[11px] text-zinc-300 ring-1 ring-zinc-700"
                >
                  {a.kind === 'image' ? (
                    <img
                      src={a.payload}
                      alt=""
                      className="size-5 rounded-sm object-cover"
                    />
                  ) : (
                    <HugeiconsIcon
                      icon={File01Icon}
                      size={12}
                      strokeWidth={1.5}
                      className="text-zinc-400"
                    />
                  )}
                  <span className="max-w-[120px] truncate">{a.name}</span>
                  <span className="text-zinc-500">{formatBytes(a.size)}</span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(a.id)}
                    className="rounded p-0.5 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100"
                    aria-label={`Remove ${a.name}`}
                  >
                    <HugeiconsIcon
                      icon={Cancel01Icon}
                      size={10}
                      strokeWidth={2}
                    />
                  </button>
                </span>
              )
            })}
          </div>
        ) : null}
        {attachError ? (
          <div className="mb-1.5 text-[11px] text-rose-400">{attachError}</div>
        ) : null}
        <div className="flex items-end gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2 py-1.5 focus-within:border-teal-500/60">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={
              sending ||
              pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE
            }
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-30"
            aria-label="Attach files"
            title="Attach text or image (up to 5 MB each)"
          >
            <HugeiconsIcon
              icon={Attachment01Icon}
              size={14}
              strokeWidth={1.5}
            />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,text/*,.json,.md,.yaml,.yml,.toml,.csv,.tsv,.log,.sh,.bash,.zsh,.fish,.js,.mjs,.cjs,.jsx,.ts,.tsx,.py,.rb,.go,.rs,.c,.h,.cpp,.hpp,.java,.kt,.swift,.php,.sql,.html,.css,.scss,.less,.env,.gitignore,.dockerfile,.conf,.ini,.xml"
            onChange={handleFilePick}
            className="hidden"
          />
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder="Ask anything (paste / drop files to attach)…"
            rows={1}
            disabled={sending}
            className="flex-1 resize-none bg-transparent text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:opacity-50"
            style={{ maxHeight: '120px' }}
          />
          <button
            type="submit"
            disabled={
              sending || (!input.trim() && pendingAttachments.length === 0)
            }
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
