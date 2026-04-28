import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp02Icon,
  Cancel01Icon,
  ComputerTerminal01Icon,
  Copy01Icon,
  Settings01Icon,
  SidebarLeft01Icon,
} from '@hugeicons/core-free-icons'
import { Popover } from '@base-ui/react/popover'
import { TERMINAL_CLEAR_EVENT } from '@/components/terminal-shortcut-listener'
import { TerminalChatCompanion } from '@/components/terminal/terminal-chat-companion'
import { BubbleChatIcon } from '@hugeicons/core-free-icons'
import type { FitAddon } from 'xterm-addon-fit'
import type * as FitAddonModule from 'xterm-addon-fit'
import type { ITerminalAddon, Terminal } from 'xterm'
import type * as XtermModule from 'xterm'
import type * as WebLinksAddonModule from 'xterm-addon-web-links'
import type * as WebglAddonModule from 'xterm-addon-webgl'
import type * as CanvasAddonModule from 'xterm-addon-canvas'
import type { DebugAnalysis } from '@/components/terminal/debug-panel'
import type {
  TerminalCursorStyle,
  TerminalTab,
} from '@/stores/terminal-panel-store'
import { DebugPanel } from '@/components/terminal/debug-panel'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import {
  MAX_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  useTerminalPanelStore,
} from '@/stores/terminal-panel-store'

// Dynamic imports to avoid SSR crash (xterm uses `self` which doesn't exist on server).
// Loader is idempotent — concurrent callers share the same in-flight promise.
let xtermLoaded = false
let xtermLoadPromise: Promise<void> | null = null
let TerminalCtor: typeof XtermModule.Terminal
let FitAddonCtor: typeof FitAddonModule.FitAddon
let WebLinksAddonCtor: typeof WebLinksAddonModule.WebLinksAddon
let WebglAddonCtor: typeof WebglAddonModule.WebglAddon | null = null
let CanvasAddonCtor: typeof CanvasAddonModule.CanvasAddon | null = null

function ensureXterm(): Promise<void> {
  if (xtermLoaded) return Promise.resolve()
  if (xtermLoadPromise) return xtermLoadPromise
  xtermLoadPromise = (async () => {
    const [xtermMod, fitMod, linksMod] = await Promise.all([
      import('xterm'),
      import('xterm-addon-fit'),
      import('xterm-addon-web-links'),
    ])
    // Load CSS on client only
    await import('xterm/css/xterm.css')
    TerminalCtor = xtermMod.Terminal
    FitAddonCtor = fitMod.FitAddon
    WebLinksAddonCtor = linksMod.WebLinksAddon
    // Renderers are optional — if either fails to load we fall back silently.
    const [webglMod, canvasMod] = await Promise.all([
      import('xterm-addon-webgl').catch(() => null),
      import('xterm-addon-canvas').catch(() => null),
    ])
    WebglAddonCtor = webglMod?.WebglAddon ?? null
    CanvasAddonCtor = canvasMod?.CanvasAddon ?? null
    xtermLoaded = true
  })()
  return xtermLoadPromise
}

type ContextMenuState = {
  tabId: string
  x: number
  y: number
}

type TerminalWorkspaceProps = {
  mode: 'panel' | 'fullscreen'
  panelVisible?: boolean
  onMinimizePanel?: () => void
  onMaximizePanel?: () => void
  onClosePanel?: () => void
  onBack?: () => void
}

type TerminalSessionResponse = {
  sessionId?: string
  reused?: boolean
}

const DEFAULT_TERMINAL_CWD = '~/.hermes'
const TERMINAL_BG = '#0d0d0d'
const TERMINAL_SCROLLBACK = 5000
// Debounce window for resize-driven fit() calls — avoids fit-storms during drags.
const RESIZE_DEBOUNCE_MS = 50

function toDebugAnalysis(value: unknown): DebugAnalysis | null {
  if (!value || typeof value !== 'object') return null
  const entry = value as Record<string, unknown>
  const summary = typeof entry.summary === 'string' ? entry.summary.trim() : ''
  const rootCause =
    typeof entry.rootCause === 'string' ? entry.rootCause.trim() : ''
  const rawCommands = Array.isArray(entry.suggestedCommands)
    ? entry.suggestedCommands
    : []

  if (!summary || !rootCause) return null

  const suggestedCommands = rawCommands
    .map(function mapCommand(commandEntry) {
      if (!commandEntry || typeof commandEntry !== 'object') return null
      const command = commandEntry as Record<string, unknown>
      const commandText =
        typeof command.command === 'string' ? command.command.trim() : ''
      const descriptionText =
        typeof command.description === 'string'
          ? command.description.trim()
          : ''
      if (!commandText || !descriptionText) return null
      return { command: commandText, description: descriptionText }
    })
    .filter(function removeNulls(command): command is {
      command: string
      description: string
    } {
      return Boolean(command)
    })

  const docsLink =
    typeof entry.docsLink === 'string' && entry.docsLink.trim()
      ? entry.docsLink.trim()
      : undefined

  return {
    summary,
    rootCause,
    suggestedCommands,
    ...(docsLink ? { docsLink } : {}),
  }
}

function TerminalSettingsPopover({
  darkChrome = false,
}: {
  darkChrome?: boolean
}) {
  const cursorStyle = useTerminalPanelStore((state) => state.cursorStyle)
  const setCursorStyle = useTerminalPanelStore((state) => state.setCursorStyle)
  const audioBell = useTerminalPanelStore((state) => state.audioBell)
  const setAudioBell = useTerminalPanelStore((state) => state.setAudioBell)
  const fontSize = useTerminalPanelStore((state) => state.fontSize)
  const setFontSize = useTerminalPanelStore((state) => state.setFontSize)

  const cursorOptions: Array<{ value: TerminalCursorStyle; label: string }> = [
    { value: 'block', label: 'Block' },
    { value: 'bar', label: 'Bar' },
    { value: 'underline', label: 'Underline' },
  ]

  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Terminal settings"
            title="Terminal settings"
            className={cn(
              darkChrome &&
                'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50',
            )}
          />
        }
      >
        <HugeiconsIcon icon={Settings01Icon} size={20} strokeWidth={1.5} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6}>
          <Popover.Popup
            className="z-[9999] w-64 rounded-lg p-3 text-sm shadow-lg"
            style={{
              background: 'var(--theme-card)',
              color: 'var(--theme-text)',
              border: '1px solid var(--theme-border)',
              boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
            }}
          >
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium opacity-70">
                  Cursor style
                </span>
                <div
                  role="radiogroup"
                  aria-label="Cursor style"
                  className="flex gap-1"
                >
                  {cursorOptions.map(function renderOption(option) {
                    const selected = cursorStyle === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={function onSelect() {
                          setCursorStyle(option.value)
                        }}
                        className={cn(
                          'flex-1 rounded-md border px-2 py-1 text-xs',
                          selected
                            ? 'border-primary-700 bg-primary-700 text-white'
                            : 'border-primary-300 hover:bg-primary-100 dark:border-neutral-600 dark:hover:bg-neutral-700',
                        )}
                      >
                        {option.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium opacity-70">
                  Audio bell
                </span>
                <Switch
                  checked={audioBell}
                  onCheckedChange={function onToggleBell(next) {
                    setAudioBell(next)
                  }}
                />
              </label>

              <label className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium opacity-70">
                  Font size
                </span>
                <input
                  type="number"
                  min={MIN_TERMINAL_FONT_SIZE}
                  max={MAX_TERMINAL_FONT_SIZE}
                  step={1}
                  value={fontSize}
                  onChange={function onChangeSize(event) {
                    const next = Number(event.target.value)
                    if (Number.isFinite(next)) setFontSize(next)
                  }}
                  className="w-16 rounded-md border border-primary-300 bg-transparent px-2 py-1 text-right text-xs tabular-nums dark:border-neutral-600"
                />
              </label>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function TerminalWorkspace({
  mode,
  panelVisible = true,
  onMinimizePanel,
  onMaximizePanel,
  onClosePanel,
  onBack,
}: TerminalWorkspaceProps) {
  const tabs = useTerminalPanelStore((state) => state.tabs)
  const activeTabId = useTerminalPanelStore((state) => state.activeTabId)
  const createTab = useTerminalPanelStore((state) => state.createTab)
  const closeTab = useTerminalPanelStore((state) => state.closeTab)
  const closeAllTabs = useTerminalPanelStore((state) => state.closeAllTabs)
  const setActiveTab = useTerminalPanelStore((state) => state.setActiveTab)
  const renameTab = useTerminalPanelStore((state) => state.renameTab)
  const setTabSessionId = useTerminalPanelStore(
    (state) => state.setTabSessionId,
  )
  const setTabStatus = useTerminalPanelStore((state) => state.setTabStatus)
  const setTabConnectionState = useTerminalPanelStore(
    (state) => state.setTabConnectionState,
  )
  const setTabLastCwd = useTerminalPanelStore(
    (state) => state.setTabLastCwd,
  )
  const chatPanelVisible = useTerminalPanelStore(
    (state) => state.chatPanelVisible,
  )
  const chatPanelWidth = useTerminalPanelStore(
    (state) => state.chatPanelWidth,
  )
  const toggleChatPanel = useTerminalPanelStore(
    (state) => state.toggleChatPanel,
  )

  const [termHeight, setTermHeight] = useState<number | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [debugAnalysis, setDebugAnalysis] = useState<DebugAnalysis | null>(null)
  const [debugLoading, setDebugLoading] = useState(false)
  const [showDebugPanel, setShowDebugPanel] = useState(false)

  const containerMapRef = useRef(new Map<string, HTMLDivElement>())
  const terminalMapRef = useRef(new Map<string, Terminal>())
  const fitMapRef = useRef(new Map<string, FitAddon>())
  const rendererMapRef = useRef(new Map<string, ITerminalAddon>())
  const resizeObserverMapRef = useRef(new Map<string, ResizeObserver>())
  const resizeTimerMapRef = useRef(new Map<string, number>())
  const readerMapRef = useRef(
    new Map<string, ReadableStreamDefaultReader<Uint8Array>>(),
  )
  const connectedRef = useRef(new Set<string>())
  // Set to true by closeTabResources / unmount paths so the SSE driver can
  // distinguish an intentional abort from a transport-error mid-stream.
  const abortedTabsRef = useRef(new Set<string>())

  const activeTab = useMemo(
    function activeTabMemo() {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
      return tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? null
    },
    [activeTabId, tabs],
  )

  const sendInput = useCallback(function sendInput(
    tabId: string,
    data: string,
  ) {
    // Look up session ID from store at call time (not stale closure)
    const currentTab = useTerminalPanelStore
      .getState()
      .tabs.find((t) => t.id === tabId)
    if (!currentTab?.sessionId) return
    // Fire-and-forget — never await, never block input
    fetch('/api/terminal-input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: currentTab.sessionId, data }),
    }).catch(function ignore() {
      return undefined
    })
  }, [])

  const resizeSession = useCallback(async function resizeSession(
    tabId: string,
    terminal: Terminal,
  ) {
    const currentTab = useTerminalPanelStore
      .getState()
      .tabs.find((t) => t.id === tabId)
    if (!currentTab?.sessionId) return
    await fetch('/api/terminal-resize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: currentTab.sessionId,
        cols: terminal.cols,
        rows: terminal.rows,
      }),
    }).catch(function ignore() {
      return undefined
    })
  }, [])

  const captureRecentTerminalOutput = useCallback(
    function captureRecentTerminalOutput(tabId: string): string {
      const terminal = terminalMapRef.current.get(tabId)
      if (!terminal) return ''

      const buffer = terminal.buffer.active
      const startLine = Math.max(0, buffer.length - 100)
      const recentLines: Array<string> = []

      for (let index = startLine; index < buffer.length; index += 1) {
        const line = buffer.getLine(index)
        if (!line) continue
        recentLines.push(line.translateToString(true))
      }

      return recentLines.join('\n').trim()
    },
    [],
  )

  const handleAnalyzeDebug = useCallback(
    async function handleAnalyzeDebug() {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
      if (!activeTab) return

      setShowDebugPanel(true)
      setDebugLoading(true)
      setDebugAnalysis(null)

      try {
        const terminalOutput = captureRecentTerminalOutput(activeTab.id)
        const response = await fetch('/api/debug-analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ terminalOutput }),
        })

        const payload = (await response.json().catch(function fallback() {
          return null
        })) as unknown

        const analysis = toDebugAnalysis(payload)
        if (!analysis) {
          throw new Error('Invalid analysis response payload')
        }

        setDebugAnalysis(analysis)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setDebugAnalysis({
          summary: 'Debug analysis failed.',
          rootCause: message,
          suggestedCommands: [],
        })
      } finally {
        setDebugLoading(false)
      }
    },
    [activeTab, captureRecentTerminalOutput],
  )

  const handleRunDebugCommand = useCallback(
    function handleRunDebugCommand(command: string) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
      if (!activeTab) return
      void sendInput(activeTab.id, `${command}\r`)
    },
    [activeTab, sendInput],
  )

  const handleCloseDebugPanel = useCallback(function handleCloseDebugPanel() {
    setShowDebugPanel(false)
  }, [])

  const focusActiveTerminal = useCallback(
    function focusActiveTerminal() {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
      if (!activeTab) return
      const terminal = terminalMapRef.current.get(activeTab.id)
      terminal?.focus()
    },
    [activeTab],
  )

  const closeTabResources = useCallback(async function closeTabResources(
    tabId: string,
    sessionId: string | null,
  ) {
    abortedTabsRef.current.add(tabId)
    const reader = readerMapRef.current.get(tabId)
    readerMapRef.current.delete(tabId)
    if (reader) {
      await reader.cancel().catch(function ignore() {
        return undefined
      })
    }
    const observer = resizeObserverMapRef.current.get(tabId)
    observer?.disconnect()
    resizeObserverMapRef.current.delete(tabId)
    const pendingResize = resizeTimerMapRef.current.get(tabId)
    if (pendingResize) window.clearTimeout(pendingResize)
    resizeTimerMapRef.current.delete(tabId)
    const renderer = rendererMapRef.current.get(tabId)
    // Dispose renderer before terminal so WebGL tears down cleanly.
    try {
      renderer?.dispose()
    } catch {
      /* ignore renderer teardown errors */
    }
    rendererMapRef.current.delete(tabId)
    const terminal = terminalMapRef.current.get(tabId)
    terminal?.dispose()
    terminalMapRef.current.delete(tabId)
    fitMapRef.current.delete(tabId)
    containerMapRef.current.delete(tabId)
    connectedRef.current.delete(tabId)

    if (sessionId) {
      await fetch('/api/terminal-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      }).catch(function ignore() {
        return undefined
      })
    }
  }, [])

  const handleCloseTab = useCallback(
    function handleCloseTab(tab: TerminalTab) {
      void closeTabResources(tab.id, tab.sessionId)
      closeTab(tab.id)
    },
    [closeTab, closeTabResources],
  )

  const handleClosePanel = useCallback(
    function handleClosePanel() {
      const currentTabs = useTerminalPanelStore.getState().tabs
      for (const tab of currentTabs) {
        void closeTabResources(tab.id, tab.sessionId)
      }
      closeAllTabs()
      setShowDebugPanel(false)
      if (onClosePanel) onClosePanel()
    },
    [closeAllTabs, closeTabResources, onClosePanel],
  )

  const connectTab = useCallback(
    async function connectTab(tab: TerminalTab) {
      if (connectedRef.current.has(tab.id)) return
      const terminal = terminalMapRef.current.get(tab.id)
      if (!terminal) return

      connectedRef.current.add(tab.id)
      abortedTabsRef.current.delete(tab.id)
      setTabStatus(tab.id, 'active')
      setTabConnectionState(tab.id, 'connecting')

      // Capture the non-null terminal so TS narrowing persists across nested
      // closures and awaits below.
      const activeTerminal = terminal

      // Back-pressure-aware writer shared by every reconnect attempt for this
      // tab. Queue accumulates across attempts; xterm gets the next chunk only
      // after it signals the previous one parsed. Prevents UI freeze on big
      // TUI redraws and never slices mid-ANSI escape.
      //
      // Soft cap (~4MB) protects against runaway memory if xterm parsing
      // falls far behind a flooding source (e.g. accidental `cat /dev/urandom`).
      // On overflow we reset the screen and write only the most recent ~512KB —
      // most TUIs refresh fully on the next paint anyway.
      const WRITE_QUEUE_SOFT_CAP = 4 * 1024 * 1024
      const WRITE_QUEUE_TAIL_SIZE = 512 * 1024
      let writeQueue = ''
      let writing = false
      let writerClosed = false
      function pumpWrites() {
        if (writing || writerClosed || !writeQueue) return
        const chunk = writeQueue
        writeQueue = ''
        writing = true
        activeTerminal.write(chunk, function onWritten() {
          writing = false
          if (writerClosed) return
          if (writeQueue) pumpWrites()
        })
      }
      function queueWrite(data: string) {
        writeQueue += data
        if (writeQueue.length > WRITE_QUEUE_SOFT_CAP) {
          // \x1bc full reset; surrounding text gets garbage-collected with
          // the next paint. This may slice mid-ANSI but xterm tolerates
          // unknown escapes silently — cosmetic only.
          writeQueue =
            '\x1bc[terminal: output truncated]\r\n' +
            writeQueue.slice(writeQueue.length - WRITE_QUEUE_TAIL_SIZE)
        }
        pumpWrites()
      }

      type AttemptOutcome =
        | { kind: 'completed' } // received `exit` event — process ended
        | { kind: 'aborted' } // close path cancelled the reader
        | { kind: 'transport-error' } // fetch failed or read errored mid-stream

      async function attemptStream(
        counter: { value: number },
      ): Promise<AttemptOutcome> {
        // Reattach to the prior PTY if we have one persisted. Server falls
        // back to creating a new session if the id is unknown (e.g. server
        // restarted hard enough to also lose the tmux server).
        const currentTab = useTerminalPanelStore
          .getState()
          .tabs.find((t) => t.id === tab.id)
        const priorSessionId = currentTab?.sessionId ?? tab.sessionId ?? undefined
        const cwdForRequest =
          currentTab?.lastCwd ?? tab.lastCwd ?? DEFAULT_TERMINAL_CWD

        const response = await fetch('/api/terminal-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: priorSessionId,
            cwd: cwdForRequest,
            // Let the server pick the shell from $SHELL
            cols: activeTerminal.cols,
            rows: activeTerminal.rows,
          }),
        }).catch(function handleError() {
          return null
        })

        if (abortedTabsRef.current.has(tab.id)) return { kind: 'aborted' }
        if (!response || !response.ok || !response.body) {
          return { kind: 'transport-error' }
        }

        const reader = response.body.getReader()
        readerMapRef.current.set(tab.id, reader)
        const decoder = new TextDecoder()
        let buffer = ''
        let gotExit = false
        let sawData = false

        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
        while (true) {
          const readState = await reader.read().catch(function onReadError() {
            return { done: true, value: undefined, errored: true } as const
          })
          if (abortedTabsRef.current.has(tab.id)) return { kind: 'aborted' }
          const value = readState.value
          if (readState.done) {
            // Differentiate clean EOF (server closed stream after exit) vs.
            // mid-stream error: the catch above tags errored; otherwise the
            // server sent a clean close.
            if ('errored' in readState && readState.errored) {
              return { kind: 'transport-error' }
            }
            break
          }
          if (!value) continue

          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split('\n\n')
          buffer = blocks.pop() ?? ''

          for (let _bi = 0; _bi < blocks.length; _bi++) {
            // Yield every 10 blocks to let input events through
            if (_bi > 0 && _bi % 10 === 0)
              await new Promise((r) => setTimeout(r, 0))
            const block = blocks[_bi]
            if (!block.trim()) continue
            const lines = block.split('\n')
            let eventName = ''
            let eventData = ''
            for (const line of lines) {
              if (line.startsWith('event: ')) {
                eventName = line.slice(7).trim()
                continue
              }
              if (line.startsWith('data: ')) {
                eventData += line.slice(6)
                continue
              }
              if (line.startsWith('data:')) {
                eventData += line.slice(5)
              }
            }
            if (!eventName || eventName === 'ping') continue

            if (eventName === 'session' && eventData) {
              const payload = JSON.parse(eventData) as TerminalSessionResponse
              if (payload.sessionId) {
                setTabSessionId(tab.id, payload.sessionId)
                const nextTitle = tab.cwd === '~' ? tab.title : tab.cwd
                renameTab(tab.id, nextTitle)
                if (cwdForRequest && cwdForRequest !== '~') {
                  setTabLastCwd(tab.id, cwdForRequest)
                }
              }
              continue
            }

            if (eventName === 'data' && eventData) {
              const payload = JSON.parse(eventData) as { data?: string }
              if (typeof payload.data === 'string') {
                if (!sawData) {
                  sawData = true
                  // Healthy stream — reset the retry budget so a fresh
                  // drop later in the session gets the full backoff window.
                  counter.value = 0
                  setTabConnectionState(tab.id, 'connected')
                }
                queueWrite(payload.data)
              }
              continue
            }

            if (eventName === 'exit' && eventData) {
              const payload = JSON.parse(eventData) as {
                exitCode?: number
                signal?: number
              }
              activeTerminal.writeln(
                `\r\n[process exited${payload.exitCode != null ? ` code=${payload.exitCode}` : ''}]\r\n`,
              )
              gotExit = true
              continue
            }

            if (eventName === 'error' && eventData) {
              activeTerminal.writeln('\r\n[terminal] connection error\r\n')
            }
          }
        }

        if (gotExit) return { kind: 'completed' }
        // Reader closed without an exit event and without an error — most
        // likely the workspace server detached us mid-stream (vite restart
        // / server crash). Treat as transport so reconnect kicks in; tmux
        // session should still be alive.
        return { kind: 'transport-error' }
      }

      const RECONNECT_DELAYS_MS = [250, 500, 1000, 2000, 4000]
      // Hoist into a counter object so attemptStream can reset it on a
      // successful 'connected' transition — otherwise repeated drops over
      // a session cumulatively exhaust the budget and the user has to
      // click "reconnect" even though each individual drop recovered fast.
      const attemptCounter = { value: 0 }
      try {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- driver loop
        while (true) {
          const result = await attemptStream(attemptCounter)
          if (result.kind === 'completed' || result.kind === 'aborted') {
            setTabConnectionState(tab.id, 'disconnected')
            return
          }
          // transport-error
          if (attemptCounter.value >= RECONNECT_DELAYS_MS.length) {
            activeTerminal.writeln(
              '\r\n[terminal] reconnect attempts exhausted — click "reconnect" to retry\r\n',
            )
            setTabConnectionState(tab.id, 'disconnected')
            return
          }
          setTabConnectionState(tab.id, 'reconnecting')
          await new Promise((r) =>
            setTimeout(r, RECONNECT_DELAYS_MS[attemptCounter.value]),
          )
          if (abortedTabsRef.current.has(tab.id)) {
            setTabConnectionState(tab.id, 'disconnected')
            return
          }
          attemptCounter.value++
        }
      } finally {
        // Drain any remaining queued writes, then stop the writer.
        if (writeQueue && !writing) pumpWrites()
        writerClosed = true
        setTabStatus(tab.id, 'idle')
        connectedRef.current.delete(tab.id)
      }
    },
    [
      renameTab,
      setTabConnectionState,
      setTabLastCwd,
      setTabSessionId,
      setTabStatus,
    ],
  )

  const ensureTerminalForTab = useCallback(
    function ensureTerminalForTab(tab: TerminalTab) {
      if (terminalMapRef.current.has(tab.id)) return
      const container = containerMapRef.current.get(tab.id)
      if (!container) return

      // Guard: xterm must be loaded first
      if (!xtermLoaded) {
        void ensureXterm().then(() => {
          // Re-trigger after load
          if (
            !terminalMapRef.current.has(tab.id) &&
            containerMapRef.current.has(tab.id)
          ) {
            ensureTerminalForTab(tab)
          }
        })
        return
      }

      const isMobile = window.matchMedia('(max-width: 767px)').matches
      const storeSnapshot = useTerminalPanelStore.getState()
      const terminal = new TerminalCtor({
        cursorBlink: true,
        cursorStyle: storeSnapshot.cursorStyle,
        fontSize: isMobile ? 11 : storeSnapshot.fontSize,
        fontFamily: 'JetBrains Mono, Menlo, Monaco, Consolas, monospace',
        scrollback: TERMINAL_SCROLLBACK,
        // xterm v5 has no internal bell — onBell below handles it.
        // Turn off smooth scroll animations — they stack with rapid writes
        // and can produce visual trails on heavy output.
        smoothScrollDuration: 0,
        // macOption → Meta makes option-keys work as expected in vim/emacs/etc.
        macOptionIsMeta: true,
        theme: {
          background: TERMINAL_BG,
          foreground: '#e6e6e6',
          cursor: '#14b8a6',
          selectionBackground: '#2b2b2b',
        },
      })
      const fitAddon = new FitAddonCtor()
      const webLinks = new WebLinksAddonCtor()
      terminal.loadAddon(fitAddon)
      terminal.loadAddon(webLinks)
      terminal.open(container)

      // Attach GPU renderer: WebGL → Canvas → DOM (built-in fallback).
      // The DOM renderer is what produces the overlapping-line artifacts under
      // heavy ANSI output, so we really want to avoid it.
      let renderer: ITerminalAddon | null = null
      function activateCanvasFallback() {
        if (!CanvasAddonCtor) return
        try {
          const canvas = new CanvasAddonCtor()
          terminal.loadAddon(canvas)
          renderer = canvas
          rendererMapRef.current.set(tab.id, canvas)
        } catch {
          /* fall back to DOM renderer */
        }
      }
      if (WebglAddonCtor) {
        try {
          const webgl = new WebglAddonCtor()
          // If the GPU context is lost (tab backgrounded, driver hiccup, …)
          // transparently swap to Canvas so the terminal keeps rendering.
          webgl.onContextLoss(function onContextLoss() {
            try {
              webgl.dispose()
            } catch {
              /* ignore */
            }
            if (rendererMapRef.current.get(tab.id) === webgl) {
              rendererMapRef.current.delete(tab.id)
            }
            activateCanvasFallback()
          })
          terminal.loadAddon(webgl)
          renderer = webgl
          rendererMapRef.current.set(tab.id, webgl)
        } catch {
          activateCanvasFallback()
        }
      } else {
        activateCanvasFallback()
      }
      // silence unused-var lint — keep the binding for future renderer swaps
      void renderer

      // Defer initial fit until the next frame so the container has its
      // final laid-out size (avoids a 0-col/0-row measurement that xterm
      // then permanently rounds down from).
      requestAnimationFrame(function initialFit() {
        try {
          fitAddon.fit()
        } catch {
          /* ignore */
        }
        void resizeSession(tab.id, terminal)
      })

      terminal.onData(function onData(data) {
        void sendInput(tab.id, data)
      })

      // Bell — flash the terminal container and optionally beep. Audio is
      // synthesised on-the-fly to avoid bundling an asset; lazy-create the
      // AudioContext per-bell because Safari/iOS suspend long-lived contexts.
      terminal.onBell(function onBell() {
        try {
          container.classList.add('terminal-bell-flash')
          window.setTimeout(function clearBellFlash() {
            container.classList.remove('terminal-bell-flash')
          }, 90)
        } catch {
          /* container detached — ignore */
        }
        if (!useTerminalPanelStore.getState().audioBell) return
        try {
          const Ctx =
            window.AudioContext ??
            (window as Window & { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext
          if (!Ctx) return
          const ctx = new Ctx()
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.frequency.value = 880
          gain.gain.value = 0.06
          osc.connect(gain).connect(ctx.destination)
          osc.start()
          osc.stop(ctx.currentTime + 0.08)
          window.setTimeout(function closeAudioCtx() {
            void ctx.close()
          }, 250)
        } catch {
          /* audio failed (autoplay policy, etc) — ignore */
        }
      })

      // Per-container ResizeObserver catches layout shifts that don't fire
      // window resize (sidebar toggles, panel drags, flex reflows, font load).
      // Debounced so drag-resize doesn't fit-storm.
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(function onContainerResize() {
          const existing = resizeTimerMapRef.current.get(tab.id)
          if (existing) window.clearTimeout(existing)
          const timer = window.setTimeout(function runFit() {
            resizeTimerMapRef.current.delete(tab.id)
            const fitNow = fitMapRef.current.get(tab.id)
            const termNow = terminalMapRef.current.get(tab.id)
            if (!fitNow || !termNow) return
            try {
              fitNow.fit()
            } catch {
              /* ignore */
            }
            void resizeSession(tab.id, termNow)
          }, RESIZE_DEBOUNCE_MS)
          resizeTimerMapRef.current.set(tab.id, timer)
        })
        observer.observe(container)
        resizeObserverMapRef.current.set(tab.id, observer)
      }

      terminalMapRef.current.set(tab.id, terminal)
      fitMapRef.current.set(tab.id, fitAddon)
      void connectTab(tab)
    },
    [connectTab, resizeSession, sendInput],
  )

  const handleCreateTab = useCallback(
    function handleCreateTab() {
      const newTabId = createTab(DEFAULT_TERMINAL_CWD)
      window.setTimeout(function focusNewTab() {
        const tab = useTerminalPanelStore
          .getState()
          .tabs.find((item) => item.id === newTabId)
        if (!tab) return
        ensureTerminalForTab(tab)
        focusActiveTerminal()
      }, 0)
    },
    [createTab, ensureTerminalForTab, focusActiveTerminal],
  )

  useEffect(
    function closeContextMenuOnClick() {
      if (!contextMenu) return
      function handlePointerDown() {
        setContextMenu(null)
      }
      function handleEscape(event: KeyboardEvent) {
        if (event.key === 'Escape') {
          setContextMenu(null)
        }
      }
      window.addEventListener('pointerdown', handlePointerDown)
      window.addEventListener('keydown', handleEscape)
      return function cleanup() {
        window.removeEventListener('pointerdown', handlePointerDown)
        window.removeEventListener('keydown', handleEscape)
      }
    },
    [contextMenu],
  )

  useEffect(
    function ensureTabsInitialized() {
      if (tabs.length === 0) {
        createTab(DEFAULT_TERMINAL_CWD)
        return
      }
      if (!activeTabId) {
        setActiveTab(tabs[0].id)
      }
    },
    [activeTabId, createTab, setActiveTab, tabs],
  )

  // Lazy-mount: only the active tab gets an xterm + SSE connection on first
  // render. Inactive tabs' tmux sessions stay alive on the server (independent
  // of the workspace process tree); when the user clicks one, this effect
  // fires for the new active tab and the bridge reattaches via sessionId.
  // Eager-mounting all tabs concurrently was the dominant cause of "the page
  // freezes for a few seconds on load" — every tab triggered a 256KB
  // server-side replay simultaneously.
  useEffect(
    function initializeActiveTab() {
      if (!activeTab) return
      ensureTerminalForTab(activeTab)
    },
    [activeTab, ensureTerminalForTab],
  )

  // Apply cursor-style + font-size preferences to every live terminal as
  // the user toggles them in the settings popover. Re-fit after font-size
  // changes since glyph metrics shift and column count is derived from them.
  useEffect(
    function applyCursorStyle() {
      return useTerminalPanelStore.subscribe(function onChange(state, prev) {
        if (state.cursorStyle === prev.cursorStyle) return
        for (const term of terminalMapRef.current.values()) {
          term.options.cursorStyle = state.cursorStyle
        }
      })
    },
    [],
  )

  useEffect(
    function applyFontSize() {
      return useTerminalPanelStore.subscribe(function onChange(state, prev) {
        if (state.fontSize === prev.fontSize) return
        for (const [tabId, term] of terminalMapRef.current) {
          term.options.fontSize = state.fontSize
          const fitNow = fitMapRef.current.get(tabId)
          try {
            fitNow?.fit()
          } catch {
            /* ignore */
          }
          void resizeSession(tabId, term)
        }
      })
    },
    [resizeSession],
  )

  // Cmd+K — clear the active xterm. The shortcut listener dispatches the
  // event globally so it works no matter which DOM node has focus inside
  // the terminal panel.
  useEffect(
    function listenForClearShortcut() {
      function onClear() {
        const currentActiveId = useTerminalPanelStore.getState().activeTabId
        const term = terminalMapRef.current.get(currentActiveId)
        try {
          term?.clear()
        } catch {
          /* ignore */
        }
      }
      window.addEventListener(TERMINAL_CLEAR_EVENT, onClear)
      return function cleanup() {
        window.removeEventListener(TERMINAL_CLEAR_EVENT, onClear)
      }
    },
    [],
  )

  useEffect(
    function focusAndFitOnVisible() {
      if (!panelVisible) return
      // Refit all terminals when becoming visible (e.g. navigating back to terminal route)
      window.setTimeout(() => {
        for (const fitAddon of fitMapRef.current.values()) {
          try {
            fitAddon.fit()
          } catch {
            /* ignore */
          }
        }
        const snapshot = useTerminalPanelStore.getState().tabs
        for (const tab of snapshot) {
          const term = terminalMapRef.current.get(tab.id)
          if (term) void resizeSession(tab.id, term)
        }
        focusActiveTerminal()
      }, 100)
    },
    [focusActiveTerminal, panelVisible, resizeSession],
  )

  useEffect(
    function fitOnResize() {
      let debounceTimer: number | null = null

      function refitAll() {
        for (const fitAddon of fitMapRef.current.values()) {
          try {
            fitAddon.fit()
          } catch {
            /* */
          }
        }
        const snapshot = useTerminalPanelStore.getState().tabs
        for (const tab of snapshot) {
          const terminal = terminalMapRef.current.get(tab.id)
          if (!terminal) continue
          void resizeSession(tab.id, terminal)
        }
      }

      function scheduleRefit() {
        if (debounceTimer) window.clearTimeout(debounceTimer)
        debounceTimer = window.setTimeout(function runRefit() {
          debounceTimer = null
          refitAll()
        }, RESIZE_DEBOUNCE_MS)
      }

      function handleResize() {
        // Update height from visualViewport (keyboard-aware on mobile)
        const vv = window.visualViewport
        if (vv) setTermHeight(vv.height)
        scheduleRefit()
      }

      const initial = window.setTimeout(handleResize, 50)
      window.addEventListener('resize', handleResize)
      window.visualViewport?.addEventListener('resize', handleResize)
      window.visualViewport?.addEventListener('scroll', handleResize)

      return function cleanup() {
        window.clearTimeout(initial)
        if (debounceTimer) window.clearTimeout(debounceTimer)
        window.removeEventListener('resize', handleResize)
        window.visualViewport?.removeEventListener('resize', handleResize)
        window.visualViewport?.removeEventListener('scroll', handleResize)
      }
    },
    [resizeSession],
  )

  useEffect(function disposeOnUnmount() {
    return function cleanup() {
      // Tell every in-flight runWithReconnect driver to bail out at the
      // next abort check (post-fetch, post-read, or post-backoff sleep).
      // Without this, drivers parked in a backoff timeout keep cycling
      // after the component is gone — they'd happily start a fresh fetch
      // against the workspace server with no listener attached.
      for (const tabId of connectedRef.current) {
        abortedTabsRef.current.add(tabId)
      }
      for (const reader of readerMapRef.current.values()) {
        void reader.cancel().catch(function ignore() {
          return undefined
        })
      }
      readerMapRef.current.clear()
      for (const observer of resizeObserverMapRef.current.values()) {
        observer.disconnect()
      }
      resizeObserverMapRef.current.clear()
      for (const timer of resizeTimerMapRef.current.values()) {
        window.clearTimeout(timer)
      }
      resizeTimerMapRef.current.clear()
      for (const renderer of rendererMapRef.current.values()) {
        try {
          renderer.dispose()
        } catch {
          /* ignore */
        }
      }
      rendererMapRef.current.clear()
      for (const terminal of terminalMapRef.current.values()) {
        terminal.dispose()
      }
      terminalMapRef.current.clear()
      fitMapRef.current.clear()
      containerMapRef.current.clear()
      connectedRef.current.clear()
    }
  }, [])

  const isFullscreenMode = mode === 'fullscreen'
  const totalTabs = tabs.length
  const liveTabs = tabs.filter(function isLive(t) {
    return t.connectionState === 'connected'
  }).length

  return (
    <div
      className={cn(
        'relative flex min-h-0 flex-col',
        isFullscreenMode ? 'bg-primary-50 p-3' : 'bg-primary-50',
      )}
      style={
        termHeight
          ? { height: termHeight, maxHeight: termHeight }
          : { height: '100%' }
      }
    >
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden',
          isFullscreenMode &&
            'rounded-xl border border-zinc-800/70 bg-zinc-950 shadow-2xl ring-1 ring-black/5',
        )}
      >
      {isFullscreenMode ? (
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-900/80 px-3 text-[11px] tracking-wide text-zinc-400">
          <div className="flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-teal-400/90 shadow-[0_0_6px] shadow-teal-400/60" />
            <span className="font-medium uppercase text-zinc-300">
              Terminal
            </span>
            <span className="text-zinc-600">·</span>
            <span className="tabular-nums">
              {liveTabs}/{totalTabs} live
            </span>
          </div>
          <div className="flex items-center gap-3 text-[10px] uppercase tracking-wider text-zinc-500">
            <span>tmux-backed · refresh-safe</span>
          </div>
        </div>
      ) : null}
      <div
        className={cn(
          'flex items-center px-1.5',
          isFullscreenMode
            ? 'h-10 border-b border-zinc-800/70 bg-zinc-900/60'
            : 'h-8 border-b border-primary-300 bg-primary-100',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center overflow-x-auto">
          {tabs.map(function renderTab(tab) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
            const isActive = tab.id === activeTab?.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={function onClick() {
                  setActiveTab(tab.id)
                  window.setTimeout(function focusCurrent() {
                    terminalMapRef.current.get(tab.id)?.focus()
                  }, 0)
                }}
                onContextMenu={function onContextMenu(event) {
                  event.preventDefault()
                  setContextMenu({
                    tabId: tab.id,
                    x: event.clientX,
                    y: event.clientY,
                  })
                }}
                className={cn(
                  'group relative flex max-w-[220px] items-center gap-2 rounded-lg px-3 text-xs transition-all duration-150',
                  isFullscreenMode ? 'h-8 mx-0.5' : 'h-8',
                  isFullscreenMode
                    ? isActive
                      ? 'bg-zinc-800/90 text-zinc-50 shadow-sm shadow-black/30'
                      : 'text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200'
                    : isActive
                      ? 'bg-primary-50 text-primary-900'
                      : 'text-primary-700 hover:bg-primary-200/70',
                )}
              >
                <span
                  aria-label={`connection: ${tab.connectionState}`}
                  title={tab.connectionState}
                  className={cn(
                    'size-2 rounded-full',
                    tab.connectionState === 'connected'
                      ? 'bg-emerald-400'
                      : tab.connectionState === 'reconnecting'
                        ? 'animate-pulse bg-amber-400'
                        : tab.connectionState === 'connecting'
                          ? 'animate-pulse bg-sky-400'
                          : 'bg-rose-500',
                  )}
                />
                <HugeiconsIcon
                  icon={ComputerTerminal01Icon}
                  size={20}
                  strokeWidth={1.5}
                  className="shrink-0"
                />
                <span className="truncate text-left tabular-nums">
                  {tab.title}
                </span>
                {tab.connectionState === 'disconnected' ? (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={function onReconnect(event) {
                      event.stopPropagation()
                      void connectTab(tab)
                    }}
                    onKeyDown={function onReconnectKeyboard(event) {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        void connectTab(tab)
                      }
                    }}
                    className="rounded px-1 text-[11px] text-rose-400 underline decoration-dotted hover:text-rose-300"
                  >
                    reconnect
                  </span>
                ) : null}
                {tabs.length > 1 ? (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={function onClose(event) {
                      event.stopPropagation()
                      handleCloseTab(tab)
                    }}
                    onKeyDown={function onCloseByKeyboard(event) {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        handleCloseTab(tab)
                      }
                    }}
                    className={cn(
                      'hidden rounded p-0.5 group-hover:inline-flex',
                      isFullscreenMode
                        ? 'text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100'
                        : 'text-primary-600 hover:bg-primary-300 hover:text-primary-900',
                    )}
                  >
                    <HugeiconsIcon
                      icon={Cancel01Icon}
                      size={20}
                      strokeWidth={1.5}
                    />
                  </span>
                ) : null}
                {isActive && !isFullscreenMode ? (
                  <span className="pointer-events-none absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-teal-500 transition-opacity" />
                ) : null}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-0.5">
          {isFullscreenMode ? (
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={toggleChatPanel}
              aria-label="Toggle AI companion"
              title={chatPanelVisible ? 'Hide companion' : 'Show companion'}
              className={cn(
                chatPanelVisible
                  ? 'bg-teal-500/15 text-teal-300 hover:bg-teal-500/25'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50',
              )}
            >
              <HugeiconsIcon
                icon={BubbleChatIcon}
                size={20}
                strokeWidth={1.5}
              />
            </Button>
          ) : null}
          <TerminalSettingsPopover darkChrome={isFullscreenMode} />
          {/* Debug — AI analyzes terminal output to suggest fixes */}
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleAnalyzeDebug}
            disabled={debugLoading}
            aria-label="AI Debug analysis"
            title="AI Debug — analyze terminal output"
            className={cn(
              isFullscreenMode &&
                'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50',
            )}
          >
            🔍
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleCreateTab}
            aria-label="New terminal tab"
            title="New tab"
            className={cn(
              isFullscreenMode &&
                'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50',
            )}
          >
            <HugeiconsIcon icon={Add01Icon} size={20} strokeWidth={1.5} />
          </Button>
          {mode === 'panel' ? (
            <>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={onMinimizePanel}
                aria-label="Minimize"
              >
                <HugeiconsIcon
                  icon={SidebarLeft01Icon}
                  size={20}
                  strokeWidth={1.5}
                />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={onMaximizePanel}
                aria-label="Maximize"
              >
                <HugeiconsIcon
                  icon={ArrowRight01Icon}
                  size={20}
                  strokeWidth={1.5}
                />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={handleClosePanel}
                aria-label="Close"
              >
                <HugeiconsIcon
                  icon={Cancel01Icon}
                  size={20}
                  strokeWidth={1.5}
                />
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div
          className="relative min-w-0 flex-1 overflow-hidden bg-primary-50"
          style={{ backgroundColor: TERMINAL_BG }}
        >
          {tabs.map(function renderTerminal(tab) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime safety
            const isActive = tab.id === activeTab?.id
            return (
              <div
                key={tab.id}
                className={cn(
                  'absolute inset-0',
                  isActive ? 'block' : 'hidden',
                )}
              >
                <div
                  ref={function assignContainer(node) {
                    if (node) {
                      containerMapRef.current.set(tab.id, node)
                      // Mount xterm only when this tab is the active one.
                      // Inactive tabs are pre-rendered but stay un-attached
                      // until the user switches to them. The activeTab
                      // useEffect above also covers the switch path.
                      if (isActive) ensureTerminalForTab(tab)
                      return
                    }
                    containerMapRef.current.delete(tab.id)
                  }}
                  onClick={function tapToFocus() {
                    terminalMapRef.current.get(tab.id)?.focus()
                  }}
                  className="h-full w-full bg-primary-50 font-mono text-primary-900"
                  style={{ backgroundColor: TERMINAL_BG }}
                />
              </div>
            )
          })}
        </div>
        {isFullscreenMode && chatPanelVisible ? (
          <div
            className="shrink-0 border-l border-zinc-800/70"
            style={{ width: chatPanelWidth }}
          >
            <TerminalChatCompanion
              getTerminalContext={function getCtx() {
                if (!activeTab) return ''
                return captureRecentTerminalOutput(activeTab.id)
              }}
              onRunCommand={handleRunDebugCommand}
            />
          </div>
        ) : null}
      </div>
      </div>

      {/* Mobile input bar moved to WorkspaceShell as a sibling to prevent re-render freeze */}

      {showDebugPanel ? (
        <DebugPanel
          analysis={debugAnalysis}
          isLoading={debugLoading}
          onRunCommand={handleRunDebugCommand}
          onClose={handleCloseDebugPanel}
        />
      ) : null}

      {contextMenu ? (
        <div
          className="fixed z-50 min-w-36 rounded-md border border-primary-300 bg-primary-100 p-1 shadow-lg"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          onClick={function stop(event) {
            event.stopPropagation()
          }}
        >
          <button
            type="button"
            className="flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-primary-900 hover:bg-primary-200"
            onClick={function renameTabFromMenu() {
              const menuTab = tabs.find((tab) => tab.id === contextMenu.tabId)
              setContextMenu(null)
              if (!menuTab) return
              const nextName = window.prompt(
                'Rename terminal tab',
                menuTab.title,
              )
              if (!nextName) return
              renameTab(menuTab.id, nextName)
            }}
          >
            Rename
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-primary-900 hover:bg-primary-200"
            onClick={function closeTabFromMenu() {
              const menuTab = tabs.find((tab) => tab.id === contextMenu.tabId)
              setContextMenu(null)
              if (!menuTab) return
              handleCloseTab(menuTab)
            }}
          >
            Close
          </button>
        </div>
      ) : null}
    </div>
  )
}
