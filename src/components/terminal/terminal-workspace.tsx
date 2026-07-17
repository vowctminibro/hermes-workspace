import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp02Icon,
  BubbleChatIcon,
  Cancel01Icon,
  ComputerTerminal01Icon,
  Copy01Icon,
  Settings01Icon, SidebarLeft01Icon 
} from '@hugeicons/core-free-icons'
import { Popover } from '@base-ui/react/popover'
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
import { isElementVisible } from '@/components/terminal/terminal-visibility'
import { TerminalChatCompanion } from '@/components/terminal/terminal-chat-companion'
import { TERMINAL_CLEAR_EVENT } from '@/components/terminal-shortcut-listener'
import { DebugPanel } from '@/components/terminal/debug-panel'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { writeTextToClipboard } from '@/lib/clipboard'
import {
  MAX_TERMINAL_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  useTerminalPanelStore,
} from '@/stores/terminal-panel-store'

/** DECSET/DECRST modes used for mouse tracking (xterm). */
const MOUSE_TRACKING_MODES = new Set([
  '1000',
  '1001',
  '1002',
  '1003',
  '1005',
  '1006',
  '1015',
  '1016',
])

/**
 * Strip DEC mouse-tracking sequences so xterm owns drag-select (Grok copy).
 * Handles both single (`?1000h`) and multi-param (`?1000;1002;1006h`) forms.
 * Only strips *enables* (h) — leave disables (l) alone so legitimate off
 * sequences still reach xterm.
 */
function stripMouseTrackingEnables(data: string): string {
  if (!data.includes('\x1b[?')) return data
  return data.replace(
    /\x1b\[\?([0-9;]+)([hl])/g,
    function stripMouseModes(full, params: string, flag: string) {
      if (flag !== 'h') return full
      const parts = params.split(';')
      const kept = parts.filter(function keepNonMouse(p) {
        return !MOUSE_TRACKING_MODES.has(p)
      })
      // No mouse modes in this sequence — leave intact.
      if (kept.length === parts.length) return full
      // Entire sequence was mouse enables — drop it.
      if (kept.length === 0) return ''
      // Mixed: re-emit non-mouse enables only.
      return `\x1b[?${kept.join(';')}h`
    },
  )
}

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

/**
 * Attach the GPU renderer to a terminal: WebGL → Canvas → DOM (built-in fallback).
 * The DOM renderer produces overlapping-line artifacts under heavy ANSI output, so
 * we avoid it. Any renderer already registered for `tabId` is disposed first, so
 * this is safe to call again on a live terminal to swap the renderer.
 */
function attachTerminalRenderer(
  terminal: Terminal,
  tabId: string,
  rendererMap: Map<string, ITerminalAddon>,
): void {
  const existing = rendererMap.get(tabId)
  if (existing) {
    try {
      existing.dispose()
    } catch {
      /* already disposed — ignore */
    }
    rendererMap.delete(tabId)
  }

  function activateCanvasFallback() {
    if (!CanvasAddonCtor) return
    try {
      const canvas = new CanvasAddonCtor()
      terminal.loadAddon(canvas)
      rendererMap.set(tabId, canvas)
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
        if (rendererMap.get(tabId) === webgl) {
          rendererMap.delete(tabId)
        }
        activateCanvasFallback()
      })
      terminal.loadAddon(webgl)
      rendererMap.set(tabId, webgl)
    } catch {
      activateCanvasFallback()
    }
  } else {
    activateCanvasFallback()
  }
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
// Cap scrollback — 5k lines is heavy for WebGL redraws on M-series 16GB hosts.
const TERMINAL_SCROLLBACK = 3500
// Debounce window for resize-driven fit() calls — avoids fit-storms during drags.
const RESIZE_DEBOUNCE_MS = 50
// Yield between write pumps so the browser can paint (smooth Grok TUI redraws).
const WRITE_CHUNK_MAX = 48 * 1024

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
  // Transient "16px" zoom readout shown while pinch-zooming the font (iTerm-style).
  const [zoomHudSize, setZoomHudSize] = useState<number | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  // Custom right-click menu state for the terminal canvas.
  const [terminalContextMenu, setTerminalContextMenu] = useState<{
    tabId: string
    x: number
    y: number
  } | null>(null)
  const [debugAnalysis, setDebugAnalysis] = useState<DebugAnalysis | null>(null)
  const [debugLoading, setDebugLoading] = useState(false)
  const [showDebugPanel, setShowDebugPanel] = useState(false)
  // Transient ✓ feedback on the toolbar Copy button.
  const [copyFlash, setCopyFlash] = useState(false)
  // Select mode: strip mouse tracking so Option-free drag-select works in Grok.
  // Default ON — copy is more important than TUI mouse clicks for Vow.
  const [selectMode, setSelectMode] = useState(true)
  const selectModeRef = useRef(true)
  // Always-visible copy proof: real <textarea> so Cmd+C works even when
  // browser/Grok clipboard APIs lie about success.
  const [copyBuffer, setCopyBuffer] = useState<string | null>(null)
  const copyBoxRef = useRef<HTMLTextAreaElement | null>(null)
  // Loud status banner — every copy/paste click reports what happened so
  // we can see silent failures instead of guessing.
  const [actionStatus, setActionStatus] = useState<{
    kind: 'success' | 'info' | 'error'
    message: string
  } | null>(null)
  // Paste-into-input fallback. macOS Sonoma+ blocks navigator.clipboard.readText
  // for the web; xterm's paste event needs keyboard focus that React's
  // re-render can steal. So we pop up a real focused <input> the user can
  // ⌘V into — guaranteed to capture the paste event with clipboardData.
  const [pasteInput, setPasteInput] = useState<{
    tabId: string
    value: string
  } | null>(null)
  const actionStatusTimerRef = useRef<number | null>(null)
  function showActionStatus(
    kind: 'success' | 'info' | 'error',
    message: string,
  ) {
    if (actionStatusTimerRef.current !== null) {
      window.clearTimeout(actionStatusTimerRef.current)
    }
    setActionStatus({ kind, message })
    actionStatusTimerRef.current = window.setTimeout(function clearStatus() {
      actionStatusTimerRef.current = null
      setActionStatus(null)
    }, 4000)
  }

  /** Grab every line currently in the active buffer (scrollback + screen). */
  function readTerminalBuffer(terminal: Terminal): string {
    const buf = terminal.buffer.active
    const lines: Array<string> = []
    for (let i = 0; i < buf.length; i += 1) {
      const line = buf.getLine(i)
      if (line) lines.push(line.translateToString(true))
    }
    return lines.join('\n').replace(/\n+$/, '')
  }

  /**
   * Single copy path used by toolbar / right-click / OSC52 / selection.
   * Always opens the proof panel so the user can Cmd+C from a real textarea.
   */
  async function commitCopy(raw: string, source: string): Promise<void> {
    const text = (raw ?? '').replace(/\u0000/g, '')
    if (!text.trim()) {
      showActionStatus(
        'info',
        `Nothing to copy (${source}) — turn Sel ON, drag text, Copy again`,
      )
      return
    }
    // Show first so user always sees what we think was copied
    setCopyBuffer(text)
    try {
      await writeTextToClipboard(text)
      showActionStatus(
        'success',
        `✓ ${text.length} chars → Mac clipboard (${source}). ถ้ายังวางไม่ได้: ในกล่องด้านล่าง กด Cmd+A แล้ว Cmd+C`,
      )
      setCopyFlash(true)
      window.setTimeout(function clearFlash() {
        setCopyFlash(false)
      }, 2000)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      showActionStatus(
        'error',
        `API copy failed (${detail}). ใช้กล่องด้านล่าง: Cmd+A แล้ว Cmd+C`,
      )
    }
    // Focus/select the proof box after paint
    window.setTimeout(function focusBox() {
      const el = copyBoxRef.current
      if (!el) return
      el.focus()
      el.select()
      try {
        el.setSelectionRange(0, el.value.length)
      } catch {
        /* */
      }
    }, 50)
  }
  // Stable ref so xterm handlers created once always call latest commitCopy
  const commitCopyRef = useRef(commitCopy)
  commitCopyRef.current = commitCopy

  // Select mode: strip mouse-tracking *enables* from PTY output only (see
  // stream path). Never inject CSI into the PTY on a timer — that printed
  // "1000l…" / "0;276;0c" garbage into Grok/zsh prompts.
  useEffect(
    function cleanupStatusTimer() {
      return function cleanup() {
        if (actionStatusTimerRef.current !== null) {
          window.clearTimeout(actionStatusTimerRef.current)
        }
      }
    },
    [],
  )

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
  const sendInputRef = useRef(sendInput)
  sendInputRef.current = sendInput

  /**
   * Scroll a fullscreen TUI (Grok/Claude/vim) by injecting keys into the PTY.
   * xterm alt-buffer has no scrollback — wheel+scrollLines is a no-op there.
   * PageUp/PageDown are consumed by Grok even with the prompt focused.
   */
  const injectTuiScroll = useCallback(function injectTuiScroll(
    tabId: string,
    goingDown: boolean,
  ) {
    // PageDown = CSI 6 ~  /  PageUp = CSI 5 ~
    sendInputRef.current(tabId, goingDown ? '\x1b[6~' : '\x1b[5~')
  }, [])
  const injectTuiScrollRef = useRef(injectTuiScroll)
  injectTuiScrollRef.current = injectTuiScroll

  /** Bind/rebind trackpad scroll → PTY PageUp/Down for fullscreen TUIs. */
  const bindTerminalWheel = useCallback(function bindTerminalWheel(
    container: HTMLDivElement,
    terminal: Terminal,
    tabId: string,
  ) {
    const WHEEL_HANDLER_VERSION = '5'
    if (container.dataset.wheelHandlerVersion === WHEEL_HANDLER_VERSION) {
      return
    }
    const prev = (
      container as HTMLDivElement & {
        __onTerminalWheel?: (e: WheelEvent) => void
      }
    ).__onTerminalWheel
    if (prev) {
      container.removeEventListener('wheel', prev, {
        capture: true,
      } as EventListenerOptions)
    }
    // Drop legacy flag from older builds so we don't leave dual handlers.
    delete container.dataset.pinchZoomPatched
    container.dataset.wheelHandlerVersion = WHEEL_HANDLER_VERSION

    let pinchAccum = 0
    let pinchRaf = 0
    let scrollAccum = 0
    const PINCH_STEP_PX = 40
    // Trackpad: ~one PageUp/Down per this many pixels of deltaY (smoother than
    // raw 1-event→1-page which felt jumpy on flings).
    const SCROLL_PAGE_PX = 56
    const SCROLL_MAX_PAGES_PER_EVENT = 3
    function flushPinch() {
      pinchRaf = 0
      const steps = Math.trunc(pinchAccum / PINCH_STEP_PX)
      if (steps === 0) return
      pinchAccum -= steps * PINCH_STEP_PX
      const store = useTerminalPanelStore.getState()
      store.setFontSize(store.fontSize - steps)
    }
    function onTerminalWheel(event: WheelEvent) {
      if (event.ctrlKey) {
        event.preventDefault()
        event.stopImmediatePropagation()
        pinchAccum += event.deltaY
        if (!pinchRaf) pinchRaf = requestAnimationFrame(flushPinch)
        return
      }

      const buf = terminal.buffer.active
      const onAlt = buf.type === 'alternate'
      const looksFullscreen = onAlt || buf.length <= terminal.rows + 2
      const goingDown = event.deltaY > 0
      const lineDelta =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * Math.max(1, terminal.rows - 1)
            : event.deltaY / 24
      const lines = Math.max(
        1,
        Math.min(32, Math.round(Math.abs(lineDelta)) || 1),
      )

      if (event.altKey && looksFullscreen) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const seq = goingDown ? '\x1b[B' : '\x1b[A'
        for (let i = 0; i < lines; i++) {
          sendInputRef.current(tabId, seq)
        }
        return
      }

      if (!looksFullscreen) return

      event.preventDefault()
      event.stopImmediatePropagation()
      // Pixel accumulate → page steps (direction flip resets accum).
      const px =
        event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
          ? event.deltaY
          : event.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? event.deltaY * 16
            : event.deltaY * 48
      if (scrollAccum !== 0 && Math.sign(scrollAccum) !== Math.sign(px)) {
        scrollAccum = 0
      }
      scrollAccum += px
      let pages = 0
      while (
        Math.abs(scrollAccum) >= SCROLL_PAGE_PX &&
        pages < SCROLL_MAX_PAGES_PER_EVENT
      ) {
        const down = scrollAccum > 0
        scrollAccum -= down ? SCROLL_PAGE_PX : -SCROLL_PAGE_PX
        injectTuiScrollRef.current(tabId, down)
        pages += 1
      }
    }
    ;(
      container as HTMLDivElement & {
        __onTerminalWheel?: (e: WheelEvent) => void
      }
    ).__onTerminalWheel = onTerminalWheel
    container.addEventListener('wheel', onTerminalWheel, {
      capture: true,
      passive: false,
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
      let pumpRaf = 0
      function pumpWrites() {
        if (writing || writerClosed || !writeQueue) return
        // Chunk large bursts so one write() doesn't block the main thread for
        // an entire TUI full-screen redraw (smoother on Mac Mini 16GB).
        let chunk: string
        if (writeQueue.length <= WRITE_CHUNK_MAX) {
          chunk = writeQueue
          writeQueue = ''
        } else {
          // Prefer split on newline near the cap to reduce mid-ANSI damage.
          let splitAt = WRITE_CHUNK_MAX
          const windowStart = Math.max(0, WRITE_CHUNK_MAX - 256)
          const nl = writeQueue.lastIndexOf('\n', WRITE_CHUNK_MAX)
          if (nl >= windowStart) splitAt = nl + 1
          chunk = writeQueue.slice(0, splitAt)
          writeQueue = writeQueue.slice(splitAt)
        }
        writing = true
        activeTerminal.write(chunk, function onWritten() {
          writing = false
          if (writerClosed) return
          if (!writeQueue) return
          // Yield a frame between pumps so xterm/WebGL can paint.
          if (pumpRaf) return
          pumpRaf = requestAnimationFrame(function resumePump() {
            pumpRaf = 0
            pumpWrites()
          })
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
                let chunk = payload.data
                // Select mode: strip mouse-tracking enables from the stream
                // only — never write CSI back into the PTY (that is what
                // produced "1000l…" / "0;276;0c" in the prompt).
                if (selectModeRef.current) {
                  chunk = stripMouseTrackingEnables(chunk)
                }
                queueWrite(chunk)
              }
              continue
            }

            // Grok pressed y / OSC 52 — open proof panel + dual-write
            if (eventName === 'clipboard' && eventData) {
              const payload = JSON.parse(eventData) as { text?: string }
              if (typeof payload.text === 'string' && payload.text.length > 0) {
                void commitCopyRef.current(payload.text, 'grok-y/osc52')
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
      if (terminalMapRef.current.has(tab.id)) {
        // Terminal already live — still rebind wheel (HMR / version bumps).
        const existingContainer = containerMapRef.current.get(tab.id)
        const existingTerm = terminalMapRef.current.get(tab.id)
        if (existingContainer && existingTerm) {
          bindTerminalWheel(existingContainer, existingTerm, tab.id)
        }
        return
      }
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
        // Mobile: prefer store size (user A+/A−) with a readable floor of 13
        fontSize: isMobile
          ? Math.max(13, storeSnapshot.fontSize)
          : storeSnapshot.fontSize,
        fontFamily: 'JetBrains Mono, Menlo, Monaco, Consolas, monospace',
        scrollback: TERMINAL_SCROLLBACK,
        // xterm v5 has no internal bell — onBell below handles it.
        // Turn off smooth scroll animations — they stack with rapid writes
        // and can produce visual trails on heavy output.
        smoothScrollDuration: 0,
        // macOption → Meta makes option-keys work as expected in vim/emacs/etc.
        macOptionIsMeta: true,
        // TUI apps (claude, vim, htop) enable mouse tracking, which normally
        // eats drag events so text can never be selected. Option+drag forces a
        // plain selection through anyway — without this, copying from inside
        // those apps is impossible on macOS.
        macOptionClickForcesSelection: true,
        theme: {
          background: TERMINAL_BG,
          foreground: '#e6e6e6',
          cursor: '#14b8a6',
          // Teal at ~33% alpha — the old #2b2b2b was near-invisible on the
          // #0d0d0d background, so selections looked like they didn't happen.
          selectionBackground: '#14b8a655',
        },
      })
      const fitAddon = new FitAddonCtor()
      const webLinks = new WebLinksAddonCtor()
      terminal.loadAddon(fitAddon)
      terminal.loadAddon(webLinks)
      terminal.open(container)

      // OSC 52 → browser clipboard.
      // Grok/Claude TUI "Copied" toast often writes via OSC 52 (or only that
      // path when nested under tmux). Without this, the toast fires but the
      // browser/macOS pasteboard stays empty — exactly the "ขึ้น Copied แต่
      // ข้อความไม่มี" bug on Hermes Workspace.
      try {
        // xterm v5 parser: data is "Pc;Pd" (e.g. "c;<base64>")
        terminal.parser.registerOscHandler(52, function onOsc52(data: string) {
          const semi = data.indexOf(';')
          if (semi < 0) return false
          const payload = data.slice(semi + 1)
          if (!payload || payload === '?') return true
          try {
            const binary = atob(payload)
            const bytes = new Uint8Array(binary.length)
            for (let i = 0; i < binary.length; i += 1) {
              bytes[i] = binary.charCodeAt(i)
            }
            const decoded = new TextDecoder('utf-8').decode(bytes)
            if (decoded.length > 0) {
              void commitCopyRef.current(decoded, 'osc52-xterm')
            }
          } catch {
            /* bad base64 */
          }
          return true
        })
      } catch {
        /* parser API missing on older xterm */
      }

      // Copy: Cmd+C (mac) / Ctrl+Shift+C with an active selection copies it
      // explicitly. xterm's built-in copy relies on the hidden textarea having
      // focus + a native copy event, which is flaky under canvas/webgl
      // renderers and on non-HTTPS origins — writeTextToClipboard has an
      // execCommand fallback for those. Only intercepts when a selection
      // exists, so plain Ctrl+C still sends SIGINT to the shell.
      terminal.attachCustomKeyEventHandler(function handleSpecialKeys(event) {
        if (event.type !== 'keydown') return true
        // Force PageUp/PageDown into the PTY (Grok conversation scroll).
        // xterm may otherwise eat them for local scrollback even on alt buffer.
        if (event.key === 'PageUp' || event.key === 'PageDown') {
          if (!event.metaKey && !event.ctrlKey && !event.altKey) {
            injectTuiScrollRef.current(tab.id, event.key === 'PageDown')
            return false
          }
        }
        if (event.key.toLowerCase() !== 'c') return true
        const isCopyCombo =
          (event.metaKey && !event.ctrlKey && !event.altKey) ||
          (event.ctrlKey && event.shiftKey)
        if (isCopyCombo && terminal.hasSelection()) {
          const selected = terminal.getSelection()
          if (selected.trim()) {
            void commitCopyRef.current(selected, 'cmd-c')
          }
          return false
        }
        return true
      })

      // Custom right-click menu (iTerm-style). Always shown — native browser
      // context menu has greyed-out Copy because xterm renders selection
      // into a canvas the menu can't see.
      container.addEventListener('contextmenu', function onTerminalContextMenu(event) {
        event.preventDefault()
        setTerminalContextMenu({
          tabId: tab.id,
          x: event.clientX,
          y: event.clientY,
        })
      })

      // Copy-on-select (iTerm-style): the instant a drag-selection settles,
      // the text is already on the clipboard — no Cmd+C needed. Debounced so
      // a drag in progress doesn't spam clipboard writes.
      // NOTE: inside Grok/TUI apps you must Option+drag (macOptionClickForcesSelection)
      // otherwise mouse tracking eats the drag and selection is empty.
      let selectionCopyTimer = 0
      terminal.onSelectionChange(function copyOnSelect() {
        window.clearTimeout(selectionCopyTimer)
        if (!terminal.hasSelection()) return
        selectionCopyTimer = window.setTimeout(function flushSelectionCopy() {
          const text = terminal.getSelection()
          if (!text.trim()) return
          // Auto-copy on select — also opens proof panel
          void commitCopyRef.current(text, 'drag-select')
        }, 300)
      })

      attachTerminalRenderer(terminal, tab.id, rendererMapRef.current)

      bindTerminalWheel(container, terminal, tab.id)

      // Defer initial fit until the next frame so the container has its
      // final laid-out size (avoids a 0-col/0-row measurement that xterm
      // then permanently rounds down from).
      requestAnimationFrame(function initialFit() {
        if (!isElementVisible(container)) return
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
            // Skip while hidden — the observer also fires when the tab is hidden
            // on switch (size collapses to 0), and fitting then corrupts the
            // buffer. The fit-on-switch effect refits once it is visible again.
            if (!isElementVisible(container)) return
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
    [bindTerminalWheel, connectTab, resizeSession, sendInput],
  )

  // Rebind wheel on every tab list change / mount so live Grok sessions pick up
  // PageUp/PageDown inject (old scrollLines handler was a no-op on alt screen).
  useEffect(
    function rebindWheelOnTabs() {
      for (const tab of tabs) {
        const container = containerMapRef.current.get(tab.id)
        const terminal = terminalMapRef.current.get(tab.id)
        if (container && terminal) {
          delete container.dataset.wheelHandlerVersion
          bindTerminalWheel(container, terminal, tab.id)
        }
      }
    },
    [tabs, bindTerminalWheel],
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
    function closeTerminalContextMenuOnClick() {
      if (!terminalContextMenu) return
      function handlePointerDown() {
        setTerminalContextMenu(null)
      }
      function handleEscape(event: KeyboardEvent) {
        if (event.key === 'Escape') {
          setTerminalContextMenu(null)
        }
      }
      window.addEventListener('pointerdown', handlePointerDown)
      window.addEventListener('keydown', handleEscape)
      return function cleanup() {
        window.removeEventListener('pointerdown', handlePointerDown)
        window.removeEventListener('keydown', handleEscape)
      }
    },
    [terminalContextMenu],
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
      // Switching back to an already-mounted tab: it may have missed window
      // resizes / font changes while hidden (we skip fitting hidden tabs to
      // avoid buffer corruption). Refit once, now that it is visible, so its
      // contents are correctly sized and ordered.
      const tabId = activeTab.id
      const raf = requestAnimationFrame(function fitOnSwitch() {
        const container = containerMapRef.current.get(tabId)
        if (!isElementVisible(container)) return
        const fitAddon = fitMapRef.current.get(tabId)
        const term = terminalMapRef.current.get(tabId)
        if (!fitAddon || !term) return
        try {
          fitAddon.fit()
        } catch {
          /* ignore */
        }
        void resizeSession(tabId, term)
      })
      return function cleanup() {
        cancelAnimationFrame(raf)
      }
    },
    [activeTab, ensureTerminalForTab, resizeSession],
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
      let resizeTimer: number | null = null
      let hudTimer: number | null = null
      const unsubscribe = useTerminalPanelStore.subscribe(
        function onChange(state, prev) {
          if (state.fontSize === prev.fontSize) return
          // Apply the font + refit immediately for instant visual feedback…
          for (const [tabId, term] of terminalMapRef.current) {
            term.options.fontSize = state.fontSize
            // Only fit the visible tab; hidden tabs would corrupt their buffer.
            // They pick up the new size via the fit-on-switch effect.
            if (!isElementVisible(containerMapRef.current.get(tabId))) continue
            const fitNow = fitMapRef.current.get(tabId)
            try {
              fitNow?.fit()
            } catch {
              /* ignore */
            }
          }
          // …but debounce the pty/network resize. A pinch fires many rapid font
          // steps; without this each one hits /api/terminal-resize and thrashes
          // the tmux pty, which is what made zooming stutter. Send one resize
          // once the size settles.
          if (resizeTimer) window.clearTimeout(resizeTimer)
          resizeTimer = window.setTimeout(function commitResize() {
            resizeTimer = null
            for (const [tabId, term] of terminalMapRef.current) {
              if (!isElementVisible(containerMapRef.current.get(tabId))) continue
              void resizeSession(tabId, term)
            }
          }, 120)
          // Premium touch: flash the current size, then fade it out once the
          // user stops zooming.
          setZoomHudSize(state.fontSize)
          if (hudTimer) window.clearTimeout(hudTimer)
          hudTimer = window.setTimeout(function hideHud() {
            hudTimer = null
            setZoomHudSize(null)
          }, 900)
        },
      )
      return function cleanup() {
        if (resizeTimer) window.clearTimeout(resizeTimer)
        if (hudTimer) window.clearTimeout(hudTimer)
        unsubscribe()
      }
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
        for (const [tabId, fitAddon] of fitMapRef.current.entries()) {
          if (!isElementVisible(containerMapRef.current.get(tabId))) continue
          try {
            fitAddon.fit()
          } catch {
            /* ignore */
          }
          const term = terminalMapRef.current.get(tabId)
          if (term) void resizeSession(tabId, term)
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
        for (const [tabId, fitAddon] of fitMapRef.current.entries()) {
          if (!isElementVisible(containerMapRef.current.get(tabId))) continue
          try {
            fitAddon.fit()
          } catch {
            /* */
          }
          const terminal = terminalMapRef.current.get(tabId)
          if (terminal) void resizeSession(tabId, terminal)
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

  const isMobileViewport =
    typeof window !== 'undefined' &&
    window.matchMedia('(max-width: 767px)').matches

  return (
    <div
      className={cn(
        'relative flex min-h-0 flex-col',
        // Mobile fullscreen: no outer padding — every pixel counts
        isFullscreenMode
          ? isMobileViewport
            ? 'bg-zinc-950'
            : 'bg-primary-50 p-3'
          : 'bg-primary-50',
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
            (isMobileViewport
              ? 'bg-zinc-950'
              : 'rounded-xl border border-zinc-800/70 bg-zinc-950 shadow-2xl ring-1 ring-black/5'),
        )}
      >
      {/* Desktop-only status strip — skip on mobile (header already says Terminal) */}
      {isFullscreenMode && !isMobileViewport ? (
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
                  'group relative flex max-w-[220px] items-center gap-2 rounded-lg px-3 text-xs transition-all duration-150 touch-manipulation',
                  // Mobile: taller tab chips for fingers
                  isFullscreenMode ? 'h-8 mx-0.5 max-md:h-10 max-md:px-3.5' : 'h-8',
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
                      // Desktop: show on hover; mobile: always visible (no hover)
                      'rounded p-0.5 max-md:inline-flex hidden group-hover:inline-flex',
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
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={function scrollGrokUp() {
              if (!activeTab) return
              injectTuiScroll(activeTab.id, false)
            }}
            aria-label="Scroll Grok up"
            title="เลื่อนแชท Grok ขึ้น (PageUp)"
            className={
              isFullscreenMode
                ? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50'
                : 'text-zinc-500 hover:bg-zinc-100'
            }
          >
            ↑
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={function scrollGrokDown() {
              if (!activeTab) return
              injectTuiScroll(activeTab.id, true)
            }}
            aria-label="Scroll Grok down"
            title="เลื่อนแชท Grok ลง (PageDown)"
            className={
              isFullscreenMode
                ? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50'
                : 'text-zinc-500 hover:bg-zinc-100'
            }
          >
            ↓
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={function toggleSelectMode() {
              const next = !selectModeRef.current
              selectModeRef.current = next
              setSelectMode(next)
              // Do NOT write MOUSE_TRACKING_OFF into the PTY here — it shows
              // up as "1000l…" garbage in Grok/zsh. Select mode strips
              // enables from the stream so xterm never arms mouse tracking.
              if (next) {
                showActionStatus(
                  'info',
                  'Select mode ON — drag to select; wheel → PageUp/Down into Grok',
                )
              } else {
                showActionStatus(
                  'info',
                  'Select mode OFF — wheel/clicks go to Grok mouse; Option+drag to select',
                )
              }
            }}
            aria-label={selectMode ? 'Select mode on' : 'Select mode off'}
            title={
              selectMode
                ? 'Select mode ON — drag to highlight; wheel sends PageUp/Down to Grok'
                : 'Select mode OFF — wheel/clicks for Grok mouse'
            }
            className={cn(
              selectMode
                ? 'bg-teal-500/20 text-teal-300 hover:bg-teal-500/30'
                : isFullscreenMode
                  ? 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50'
                  : 'text-zinc-500 hover:bg-zinc-100',
            )}
          >
            {selectMode ? 'Sel' : '🖱️'}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={function handleCopyScreen() {
              const terminal = terminalMapRef.current.get(activeTab.id)
              if (!terminal) {
                showActionStatus('error', 'Terminal not ready')
                return
              }
              // Selection wins; else whole buffer (not just viewport)
              let text = ''
              if (terminal.hasSelection()) {
                text = terminal.getSelection()
              } else {
                text = readTerminalBuffer(terminal)
              }
              void commitCopy(text, terminal.hasSelection() ? 'selection' : 'screen')
            }}
            aria-label="Copy selection or screen"
            title="Copy — เปิดกล่องข้อความให้ Cmd+C ได้ชัวร์"
            className={cn(
              copyFlash && 'bg-teal-500/15 text-teal-400 hover:bg-teal-500/25',
              !copyFlash &&
                isFullscreenMode &&
                'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-50',
            )}
          >
            {copyFlash ? (
              '✓'
            ) : (
              <HugeiconsIcon icon={Copy01Icon} size={20} strokeWidth={1.5} />
            )}
          </Button>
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
          <AnimatePresence>
            {zoomHudSize !== null ? (
              <motion.div
                key="terminal-zoom-hud"
                initial={{ opacity: 0, scale: 0.82 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ type: 'spring', stiffness: 380, damping: 26 }}
                className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2"
              >
                <div className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-black/55 px-5 py-3 shadow-2xl backdrop-blur-md">
                  <span className="font-mono text-lg leading-none text-teal-400">
                    Aa
                  </span>
                  <span className="text-2xl font-semibold leading-none tabular-nums text-white">
                    {zoomHudSize}
                  </span>
                  <span className="text-sm font-medium leading-none text-white/55">
                    px
                  </span>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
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

      {actionStatus ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-6 left-1/2 z-[60] max-w-[min(92vw,36rem)] -translate-x-1/2 rounded-lg px-4 py-2 text-center text-sm font-semibold shadow-2xl backdrop-blur-sm"
          style={{
            background:
              actionStatus.kind === 'success'
                ? 'rgba(20, 184, 166, 0.95)'
                : actionStatus.kind === 'error'
                  ? 'rgba(220, 38, 38, 0.95)'
                  : 'rgba(59, 130, 246, 0.95)',
            color: 'white',
          }}
        >
          {actionStatus.message}
        </div>
      ) : null}

      {/* Nuclear copy proof — real textarea so Cmd+C always works */}
      {copyBuffer !== null ? (
        <div className="fixed inset-x-3 bottom-16 z-[70] mx-auto flex max-h-[42vh] max-w-3xl flex-col gap-2 rounded-xl border-2 border-teal-400/60 bg-zinc-950 p-3 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-teal-200">
              ข้อความที่ก๊อบ ({copyBuffer.length} ตัว) — เลือกทั้งกล่องแล้วกด Cmd+C
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded-md bg-teal-500 px-3 py-1.5 text-sm font-bold text-white hover:bg-teal-400"
                onClick={function reCopy() {
                  const el = copyBoxRef.current
                  if (el) {
                    el.focus()
                    el.select()
                  }
                  void commitCopy(copyBuffer, 'proof-panel')
                }}
              >
                คัดลอกอีกครั้ง
              </button>
              <button
                type="button"
                className="rounded-md bg-zinc-700 px-3 py-1.5 text-sm text-zinc-100 hover:bg-zinc-600"
                onClick={function close() {
                  setCopyBuffer(null)
                }}
              >
                ปิด
              </button>
            </div>
          </div>
          <textarea
            ref={copyBoxRef}
            readOnly
            value={copyBuffer}
            className="min-h-[8rem] w-full flex-1 resize-y rounded-md border border-zinc-600 bg-zinc-900 p-2 font-mono text-sm text-zinc-50 outline-none focus:border-teal-400"
            onFocus={function selectAll(event) {
              event.currentTarget.select()
            }}
            onClick={function selectAllClick(event) {
              event.currentTarget.select()
            }}
          />
          <div className="text-xs text-zinc-400">
            ถ้ายังวางในแอปอื่นไม่ได้: คลิกในกล่อง → Cmd+A → Cmd+C (วิธีนี้ผ่านเบราว์เซอร์ตรง ไม่พึ่ง Grok)
          </div>
        </div>
      ) : null}

      {pasteInput ? (
        <div className="fixed bottom-20 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-primary-300 bg-primary-100 px-3 py-2 shadow-2xl">
          <span className="text-xs font-medium text-primary-700">Paste:</span>
          <input
            type="text"
            autoFocus
            value={pasteInput.value}
            onChange={function onPasteInputChange(event) {
              const text = event.target.value
              if (!text) {
                setPasteInput({ tabId: pasteInput.tabId, value: '' })
                return
              }
              // First paste just landed — flush to PTY, close the input.
              sendInput(pasteInput.tabId, text)
              showActionStatus('success', `✓ Pasted ${text.length} chars`)
              setPasteInput(null)
            }}
            onKeyDown={function onPasteInputKey(event) {
              if (event.key === 'Escape') {
                setPasteInput(null)
                showActionStatus('info', 'Paste cancelled')
              }
            }}
            onBlur={function onPasteInputBlur() {
              // User clicked elsewhere without pasting — close quietly.
              if (pasteInput?.value === '') {
                setPasteInput(null)
              }
            }}
            placeholder="⌘V here…"
            className="w-80 rounded-md border border-primary-300 bg-primary-50 px-2 py-1 text-sm text-primary-900 outline-none focus:border-teal-500"
          />
          <button
            type="button"
            className="rounded px-2 py-1 text-xs text-primary-700 hover:bg-primary-200"
            onClick={function cancelPaste() {
              setPasteInput(null)
            }}
          >
            ✕
          </button>
        </div>
      ) : null}

      {terminalContextMenu ? (
        <div
          className="fixed z-[55] min-w-40 rounded-md border border-primary-300 bg-primary-100 p-1 shadow-lg"
          style={{ top: terminalContextMenu.y, left: terminalContextMenu.x }}
          onClick={function stop(event) {
            event.stopPropagation()
          }}
          onPointerDown={function stopPointer(event) {
            // Prevent the window-level close handler from immediately
            // dismissing the menu on the same pointerdown that opened it.
            event.stopPropagation()
          }}
        >
          <button
            type="button"
            className="flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-primary-900 hover:bg-primary-200"
            onClick={async function copyFromMenu() {
              const menuTabId = terminalContextMenu.tabId
              const menuTerminal = terminalMapRef.current.get(menuTabId)
              setTerminalContextMenu(null)
              if (!menuTerminal) {
                showActionStatus('error', 'Terminal not ready')
                return
              }
              let text = ''
              if (menuTerminal.hasSelection()) {
                text = menuTerminal.getSelection()
              } else {
                const buf = menuTerminal.buffer.active
                const lines: Array<string> = []
                for (let i = 0; i < menuTerminal.rows; i += 1) {
                  const line = buf.getLine(buf.viewportY + i)
                  if (line) lines.push(line.translateToString(true))
                }
                text = lines.join('\n').replace(/\n+$/, '')
              }
              if (!text.trim()) {
                showActionStatus('info', 'Nothing to copy — drag-select text first')
                return
              }
              await commitCopy(text, 'right-click')
              menuTerminal.clearSelection()
            }}
          >
            Copy
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded px-2 py-1.5 text-left text-xs text-primary-900 hover:bg-primary-200"
            onClick={function pasteFromMenu() {
              const menuTabId = terminalContextMenu.tabId
              setTerminalContextMenu(null)
              const currentTab = useTerminalPanelStore
                .getState()
                .tabs.find((t) => t.id === menuTabId)
              if (!currentTab?.sessionId) {
                showActionStatus(
                  'error',
                  'Terminal not connected — wait for prompt',
                )
                return
              }
              // Pop up a focused <input> — guaranteed to receive the user's
              // ⌘V paste event with clipboardData attached. We send the text
              // to the PTY the moment it lands.
              setPasteInput({ tabId: menuTabId, value: '' })
              showActionStatus('info', '⌘V — paste now into the input box')
            }}
          >
            Paste
          </button>
        </div>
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
