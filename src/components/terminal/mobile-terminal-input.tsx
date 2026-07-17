/**
 * MobileTerminalInput — thumb-first terminal keyboard dock.
 *
 * Goals (Vow 2026-07-17):
 *  - 44px touch targets
 *  - docks above soft keyboard (visualViewport)
 *  - quick keys: Esc / Tab / Ctrl / arrows / ^C / ^Z / ↑ history
 *  - command history (localStorage)
 *  - paste + font size controls
 *  - hides tab-bar collision via --term-input-h CSS var
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  ArrowUp02Icon,
  Copy01Icon,
  Remove01Icon,
  Add01Icon,
} from '@hugeicons/core-free-icons'
import { useTerminalPanelStore } from '@/stores/terminal-panel-store'
import { useWorkspaceStore } from '@/stores/workspace-store'
import { hapticTap } from '@/lib/haptics'
import { cn } from '@/lib/utils'

const HISTORY_KEY = 'hermes.term.cmdHistory.v1'
const MAX_HISTORY = 40

async function sendToActiveTab(data: string) {
  const { tabs, activeTabId } = useTerminalPanelStore.getState()
  const tab = tabs.find((t) => t.id === activeTabId) ?? tabs[0]
  if (!tab?.sessionId) return false
  try {
    await fetch('/api/terminal-input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: tab.sessionId, data }),
    })
    return true
  } catch {
    return false
  }
}

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_HISTORY)
      : []
  } catch {
    return []
  }
}

function saveHistory(items: string[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY)))
  } catch {
    /* quota */
  }
}

type QuickKey = {
  id: string
  label: string
  send?: string
  action?: 'ctrl-toggle' | 'hist-up' | 'hist-down' | 'font-up' | 'font-down'
  danger?: boolean
}

const QUICK_KEYS: QuickKey[] = [
  { id: 'esc', label: 'Esc', send: '\x1b' },
  { id: 'tab', label: 'Tab', send: '\t' },
  { id: 'ctrl', label: 'Ctrl', action: 'ctrl-toggle' },
  { id: 'c', label: '^C', send: '\x03', danger: true },
  { id: 'z', label: '^Z', send: '\x1a' },
  { id: 'd', label: '^D', send: '\x04' },
  { id: 'l', label: '^L', send: '\x0c' },
  { id: 'up', label: '↑', send: '\x1b[A' },
  { id: 'down', label: '↓', send: '\x1b[B' },
  { id: 'left', label: '←', send: '\x1b[D' },
  { id: 'right', label: '→', send: '\x1b[C' },
  { id: 'home', label: 'Home', send: '\x1b[H' },
  { id: 'end', label: 'End', send: '\x1b[F' },
  { id: 'hist-up', label: 'Hist↑', action: 'hist-up' },
  { id: 'font-down', label: 'A−', action: 'font-down' },
  { id: 'font-up', label: 'A+', action: 'font-up' },
]

export function MobileTerminalInput() {
  const inputRef = useRef<HTMLInputElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const [ctrlLatch, setCtrlLatch] = useState(false)
  const [history, setHistory] = useState<string[]>(() =>
    typeof window !== 'undefined' ? loadHistory() : [],
  )
  const [histIdx, setHistIdx] = useState<number | null>(null)
  const [bottomOffset, setBottomOffset] = useState(0)
  const fontSize = useTerminalPanelStore((s) => s.fontSize)
  const setFontSize = useTerminalPanelStore((s) => s.setFontSize)
  const setMobileKeyboardOpen = useWorkspaceStore((s) => s.setMobileKeyboardOpen)
  const setMobileKeyboardInset = useWorkspaceStore((s) => s.setMobileKeyboardInset)

  // Measure dock height → CSS var so terminal body can pad correctly
  useEffect(() => {
    const el = dockRef.current
    if (!el) return
    const root = document.documentElement
    const apply = () => {
      const h = Math.ceil(el.getBoundingClientRect().height)
      root.style.setProperty('--term-input-h', `${h}px`)
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => {
      ro.disconnect()
      root.style.setProperty('--term-input-h', '0px')
    }
  }, [])

  // Dock above soft keyboard using visualViewport + mark kb-open for tab bar
  useEffect(() => {
    const vv = window.visualViewport
    const root = document.documentElement
    const update = () => {
      if (!vv) {
        setBottomOffset(0)
        return
      }
      // Distance from layout bottom to visual bottom = keyboard height
      const inset = Math.max(
        0,
        window.innerHeight - (vv.height + vv.offsetTop),
      )
      setBottomOffset(inset)
      setMobileKeyboardInset(inset)
      const open = inset > 24
      setMobileKeyboardOpen(open)
      root.classList.toggle('kb-open', open)
      // When keyboard open, collapse tabbar padding so terminal fills space
      if (open) root.style.setProperty('--tabbar-h', '0px')
    }
    update()
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    return () => {
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      setMobileKeyboardOpen(false)
      setMobileKeyboardInset(0)
      root.classList.remove('kb-open')
    }
  }, [setMobileKeyboardInset, setMobileKeyboardOpen])

  const pushHistory = useCallback((cmd: string) => {
    const trimmed = cmd.trim()
    if (!trimmed) return
    setHistory((prev) => {
      const next = [trimmed, ...prev.filter((x) => x !== trimmed)].slice(
        0,
        MAX_HISTORY,
      )
      saveHistory(next)
      return next
    })
    setHistIdx(null)
  }, [])

  const send = useCallback(() => {
    const val = inputRef.current?.value ?? ''
    if (!val) {
      // bare Enter still useful
      void sendToActiveTab('\r')
      hapticTap()
      return
    }
    void sendToActiveTab(val + '\r')
    pushHistory(val)
    if (inputRef.current) inputRef.current.value = ''
    setCtrlLatch(false)
    hapticTap()
  }, [pushHistory])

  const paste = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text && inputRef.current) {
        inputRef.current.value += text
        inputRef.current.focus()
        hapticTap()
      }
    } catch {
      inputRef.current?.focus()
    }
  }, [])

  const onQuick = useCallback(
    (key: QuickKey) => {
      hapticTap()
      if (key.action === 'ctrl-toggle') {
        setCtrlLatch((v) => !v)
        return
      }
      if (key.action === 'hist-up') {
        setHistIdx((idx) => {
          const next = idx === null ? 0 : Math.min(idx + 1, history.length - 1)
          const cmd = history[next]
          if (cmd != null && inputRef.current) inputRef.current.value = cmd
          return next
        })
        return
      }
      if (key.action === 'hist-down') {
        setHistIdx((idx) => {
          if (idx === null || idx <= 0) {
            if (inputRef.current) inputRef.current.value = ''
            return null
          }
          const next = idx - 1
          const cmd = history[next]
          if (cmd != null && inputRef.current) inputRef.current.value = cmd
          return next
        })
        return
      }
      if (key.action === 'font-up') {
        setFontSize(Math.min(22, fontSize + 1))
        return
      }
      if (key.action === 'font-down') {
        setFontSize(Math.max(10, fontSize - 1))
        return
      }
      if (key.send) {
        void sendToActiveTab(key.send)
      }
    },
    [fontSize, history, setFontSize],
  )

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        send()
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        void sendToActiveTab('\t')
        return
      }
      if (e.key === 'ArrowUp' && (e.metaKey || e.ctrlKey || histIdx !== null)) {
        e.preventDefault()
        onQuick({ id: 'hist-up', label: '', action: 'hist-up' })
        return
      }
      if (e.key === 'ArrowDown' && histIdx !== null) {
        e.preventDefault()
        onQuick({ id: 'hist-down', label: '', action: 'hist-down' })
        return
      }
      // Ctrl-latch: next letter becomes Ctrl+letter
      if (ctrlLatch && e.key.length === 1 && /[a-zA-Z]/.test(e.key)) {
        e.preventDefault()
        const code = e.key.toLowerCase().charCodeAt(0) - 96 // a=1
        if (code >= 1 && code <= 26) {
          void sendToActiveTab(String.fromCharCode(code))
        }
        setCtrlLatch(false)
      }
    },
    [ctrlLatch, histIdx, onQuick, send],
  )

  return (
    <div
      ref={dockRef}
      className="shrink-0 z-[70] md:hidden"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: bottomOffset,
        background: 'rgba(18,18,18,0.97)',
        borderTop: '1px solid #333',
        paddingBottom: bottomOffset > 8 ? 4 : 'max(env(safe-area-inset-bottom, 0px), 4px)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
    >
      {/* Quick keys — horizontal scroll, 44px tall */}
      <div
        className="flex items-center gap-1.5 overflow-x-auto px-2 pt-2 pb-1.5 no-scrollbar"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {QUICK_KEYS.map((key) => {
          const active = key.action === 'ctrl-toggle' && ctrlLatch
          return (
            <button
              key={key.id}
              type="button"
              onClick={() => onQuick(key)}
              className={cn(
                'shrink-0 h-11 min-w-[44px] px-2.5 rounded-xl text-[12px] font-semibold',
                'active:scale-95 transition-transform touch-manipulation',
                active
                  ? 'bg-teal-600 text-white'
                  : key.danger
                    ? 'bg-[#3a1a1a] text-red-400'
                    : 'bg-[#2a2a2a] text-[#ddd]',
              )}
              aria-label={key.label}
              aria-pressed={key.action === 'ctrl-toggle' ? active : undefined}
            >
              {key.label}
            </button>
          )
        })}
      </div>

      {/* Main input row */}
      <div className="flex items-center gap-1.5 px-2 pb-2">
        <button
          type="button"
          onClick={() => void paste()}
          className="flex items-center justify-center size-11 rounded-xl shrink-0 active:opacity-60 touch-manipulation"
          style={{ background: '#2a2a2a', color: '#aaa' }}
          aria-label="Paste"
        >
          <HugeiconsIcon icon={Copy01Icon} size={18} strokeWidth={1.6} />
        </button>

        <input
          ref={inputRef}
          type="text"
          inputMode="text"
          enterKeyHint="send"
          defaultValue=""
          onKeyDown={onKeyDown}
          onFocus={() => {
            // nudge viewport after keyboard opens
            window.setTimeout(() => {
              inputRef.current?.scrollIntoView({ block: 'nearest' })
            }, 50)
          }}
          placeholder={ctrlLatch ? 'Ctrl+… next key' : 'Type command…'}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 text-[15px] outline-none px-3 h-11 rounded-xl touch-manipulation"
          style={{
            background: '#2a2a2a',
            color: '#e6e6e6',
            border: ctrlLatch ? '1px solid #14b8a6' : '1px solid #444',
            fontFamily: 'JetBrains Mono, Menlo, monospace',
          }}
        />

        <button
          type="button"
          onClick={() => {
            void sendToActiveTab('\x03')
            hapticTap()
          }}
          className="flex items-center justify-center px-2.5 h-11 rounded-xl shrink-0 text-[12px] font-bold active:opacity-60 touch-manipulation"
          style={{ background: '#3a1a1a', color: '#f87171' }}
          aria-label="Ctrl+C"
        >
          ^C
        </button>

        <button
          type="button"
          onClick={send}
          className="flex items-center justify-center size-11 rounded-xl shrink-0 active:opacity-80 touch-manipulation"
          style={{ background: '#ea580c', color: '#fff' }}
          aria-label="Send"
        >
          <HugeiconsIcon icon={ArrowUp02Icon} size={18} strokeWidth={1.8} />
        </button>
      </div>

      {/* Hint row */}
      <div className="px-3 pb-1 text-[10px] text-zinc-500 flex items-center justify-between">
        <span>font {fontSize}px · hist {history.length}</span>
        <span className="flex items-center gap-2">
          <span className="inline-flex items-center gap-0.5">
            <HugeiconsIcon icon={ArrowUp01Icon} size={10} />
            <HugeiconsIcon icon={ArrowDown01Icon} size={10} />
            hist
          </span>
          <span className="inline-flex items-center gap-0.5">
            <HugeiconsIcon icon={ArrowLeft01Icon} size={10} />
            <HugeiconsIcon icon={ArrowRight01Icon} size={10} />
            cursor
          </span>
          <span className="inline-flex items-center gap-0.5">
            <HugeiconsIcon icon={Remove01Icon} size={10} />
            <HugeiconsIcon icon={Add01Icon} size={10} />
            size
          </span>
        </span>
      </div>
    </div>
  )
}
