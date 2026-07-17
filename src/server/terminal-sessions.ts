/**
 * Terminal sessions backed by tmux for persistence.
 *
 * Each session has a UUID (`session.id`) that maps 1:1 to a named tmux
 * session `hermes-tab-<id>` running on the workspace's named tmux server
 * `hermes`. The tmux server is independent of the workspace process tree,
 * so PTYs survive workspace restarts.
 *
 * The in-memory Map of TerminalSession bridges (one pty-helper child per
 * session) is pinned to globalThis so vite SSR module reloads don't wipe
 * it. Even if it were wiped, reattach falls back to spawning a fresh
 * pty-helper which `tmux new-session -A`'s onto the existing session.
 */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import EventEmitter from 'node:events'
import type { ChildProcess } from 'node:child_process'
import {
  TMUX_SERVER_LABEL,
  killSession as tmuxKillSession,
  resolveWorkspaceConfPath,
  tmuxSessionForTab,
} from './tmux-helper'
import {
  extractOsc52Payloads,
  writeHostClipboard,
} from './host-clipboard'

export type TerminalSessionEvent = {
  event: string
  payload: unknown
}

export type TerminalAttachHandler = (evt: TerminalSessionEvent) => void

export type TerminalSession = {
  id: string
  createdAt: number
  sendInput: (data: string) => void
  resize: (cols: number, rows: number) => void
  close: () => void
  attach: (handler: TerminalAttachHandler) => () => void
  isClosed: () => boolean
}

const REPLAY_CAP_BYTES = 256 * 1024

const __dirname_resolved =
  typeof __dirname !== 'undefined'
    ? __dirname
    : dirname(fileURLToPath(import.meta.url))
const PTY_HELPER = resolve(__dirname_resolved, 'pty-helper.py')

// --- globalThis pinning ----------------------------------------------------
//
// Vite's SSR pipeline reloads server modules on file change. Module-level
// state would die with the reload. Pin the Map to globalThis so all module
// versions share the same store and existing TerminalSession objects keep
// working across reloads.
type Globals = typeof globalThis & {
  __hermes_terminal_sessions__?: Map<string, TerminalSession>
}
const g = globalThis as Globals
if (!g.__hermes_terminal_sessions__) {
  g.__hermes_terminal_sessions__ = new Map()
}
const sessions: Map<string, TerminalSession> = g.__hermes_terminal_sessions__

// --- internal session creation --------------------------------------------

function createBridge(params: {
  sessionId: string
  cwd?: string
  cols?: number
  rows?: number
}): TerminalSession {
  const emitter = new EventEmitter()
  emitter.setMaxListeners(64)
  const sessionId = params.sessionId

  const home = process.env.HOME ?? homedir() ?? '/tmp'
  const defaultShell =
    process.platform === 'win32'
      ? 'powershell.exe'
      : process.platform === 'darwin'
        ? '/bin/zsh'
        : '/bin/bash'
  const shell = process.env.SHELL ?? defaultShell
  let cwd = params.cwd ?? home
  if (cwd.startsWith('~')) cwd = cwd.replace('~', home)

  const cols = params.cols ?? 80
  const rows = params.rows ?? 24

  let replay = ''
  const appendReplay = (chunk: string) => {
    replay += chunk
    if (replay.length > REPLAY_CAP_BYTES) {
      replay = replay.slice(replay.length - REPLAY_CAP_BYTES)
    }
  }

  let closed = false

  const tmuxName = tmuxSessionForTab(sessionId)
  const proc: ChildProcess = spawn(
    'python3',
    [PTY_HELPER, shell, cwd, String(cols), String(rows)],
    {
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        COLUMNS: String(cols),
        LINES: String(rows),
        HERMES_TMUX_SESSION: tmuxName,
        HERMES_TMUX_LABEL: TMUX_SERVER_LABEL,
        HERMES_TMUX_CONF: resolveWorkspaceConfPath(),
      } as Record<string, string>,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    },
  )
  const ctrlPipe = proc.stdio[3] as NodeJS.WritableStream | null
  ctrlPipe?.on('error', () => undefined)

  const emit = (evt: TerminalSessionEvent) => {
    emitter.emit('event', evt)
  }

  // Rolling window so OSC 52 split across PTY chunks still matches.
  let oscTail = ''
  proc.stdout?.on('data', (data: Buffer) => {
    const text = data.toString()
    appendReplay(text)
    emit({ event: 'data', payload: { data: text } })

    // Grok/Claude "Copied" often only emits OSC 52 (or OSC 52 after tmux).
    // Write the host pasteboard here so Cmd+V works outside the browser,
    // and notify the client so the browser clipboard is updated too.
    const window = (oscTail + text).slice(-64_000)
    oscTail = window.slice(-512)
    const payloads = extractOsc52Payloads(window)
    for (const clip of payloads) {
      void writeHostClipboard(clip)
        .then(() => {
          emit({ event: 'clipboard', payload: { text: clip, source: 'osc52' } })
        })
        .catch((err) => {
          if (import.meta.env.DEV) {
            console.error('[terminal] host clipboard write failed:', err)
          }
          // Still notify client — it may succeed via navigator.clipboard
          emit({ event: 'clipboard', payload: { text: clip, source: 'osc52' } })
        })
    }
  })

  proc.stderr?.on('data', (data: Buffer) => {
    const msg = data.toString()
    if (msg.trim() && import.meta.env.DEV) {
      console.error('[pty-helper stderr]', msg)
    }
  })

  proc.on('exit', (exitCode, signal) => {
    closed = true
    emit({ event: 'exit', payload: { exitCode, signal: signal ?? undefined } })
    sessions.delete(sessionId)
  })

  proc.on('error', (err) => {
    emit({ event: 'error', payload: { message: err.message } })
  })

  const session: TerminalSession = {
    id: sessionId,
    createdAt: Date.now(),

    sendInput(data: string) {
      if (proc.stdin?.writable) proc.stdin.write(data)
    },

    resize(newCols: number, newRows: number) {
      const c = Math.max(1, Math.floor(newCols))
      const r = Math.max(1, Math.floor(newRows))
      if (ctrlPipe && typeof ctrlPipe.write === 'function') {
        try {
          ctrlPipe.write(`RESIZE ${c} ${r}\n`)
        } catch {
          /* */
        }
      }
    },

    close() {
      closed = true
      // Detach the tmux client (pty-helper) AND kill the tmux session so
      // the shell process actually goes away. This is an explicit user
      // close — only path that should reap the tmux session.
      try {
        proc.kill('SIGTERM')
        setTimeout(() => {
          try {
            proc.kill('SIGKILL')
          } catch {
            /* */
          }
        }, 2000)
      } catch {
        /* */
      }
      tmuxKillSession(tmuxName).catch(() => {
        /* */
      })
      sessions.delete(sessionId)
    },

    attach(handler: TerminalAttachHandler) {
      if (replay.length > 0) {
        handler({ event: 'data', payload: { data: replay } })
      }
      emitter.on('event', handler)
      let detached = false
      return () => {
        if (detached) return
        detached = true
        emitter.off('event', handler)
        // No idle-close. tmux session keeps running. Only an explicit
        // close() (via UI tab-close) reaps the tmux session.
      }
    },

    isClosed() {
      return closed
    },
  }

  // Detach helper for test resets — accessible only via the symbol below.
  ;(session as TerminalSession & { __detach?: () => void }).__detach = () => {
    try {
      proc.kill('SIGTERM')
    } catch {
      /* */
    }
  }

  sessions.set(sessionId, session)
  return session
}

// --- public API ------------------------------------------------------------

export function getOrCreateTerminalSession(params: {
  sessionId?: string
  command?: Array<string>
  cwd?: string
  env?: Record<string, string>
  cols?: number
  rows?: number
}): { session: TerminalSession; reused: boolean } {
  if (params.sessionId) {
    const existing = sessions.get(params.sessionId)
    if (existing && !existing.isClosed()) {
      return { session: existing, reused: true }
    }
    // Map miss but tmux session may still be alive (after a server
    // restart or HMR that wiped the Map). Spawn a fresh bridge — pty-helper
    // runs `tmux new-session -A` so it reattaches if the session exists.
    const sessionId = params.sessionId
    const bridge = createBridge({ ...params, sessionId })
    return { session: bridge, reused: true }
  }
  const sessionId = randomUUID()
  return {
    session: createBridge({ ...params, sessionId }),
    reused: false,
  }
}

export function getTerminalSession(id: string): TerminalSession | null {
  const s = sessions.get(id)
  if (!s || s.isClosed()) return null
  return s
}

export function closeTerminalSession(id: string): void {
  const session = sessions.get(id)
  if (!session) {
    // Map miss — best effort: kill the tmux session if it's there.
    tmuxKillSession(tmuxSessionForTab(id)).catch(() => {})
    return
  }
  session.close()
}

// --- test-only helpers -----------------------------------------------------

/**
 * Wipe the sessions Map. With `keepTmux: true`, the tmux sessions are
 * left alive (simulating a vite HMR / server restart). Without, sessions
 * are fully closed.
 */
export async function __resetSessionsForTest(opts?: {
  keepTmux?: boolean
}): Promise<void> {
  const keep = !!opts?.keepTmux
  for (const [id, s] of sessions) {
    if (keep) {
      const detach = (s as TerminalSession & { __detach?: () => void })
        .__detach
      if (detach) detach()
    } else {
      s.close()
    }
    sessions.delete(id)
  }
  await new Promise((r) => setTimeout(r, 200))
}
