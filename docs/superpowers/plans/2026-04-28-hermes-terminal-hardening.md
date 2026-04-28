# Hermes Terminal Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the workspace terminal usable as a primary terminal — survives browser refresh, vite HMR, and full Hermes Workspace server restart. Adds bell handling, cursor styles, Cmd-key bindings, and reconnect UX.

**Architecture:** Each tab's PTY runs `tmux new-session -A -s hermes-tab-<sessionId>` instead of the shell directly. tmux server (named `hermes`) lives outside the workspace process tree, so PTYs survive server death. Reattach is idempotent: same `tmux new-session -A -s <name>` invocation either creates or attaches. Server-side sessions Map is pinned to `globalThis` to survive vite SSR module reloads.

**Tech Stack:** Node.js (TanStack Start file routes, vitest), Python 3 (pty-helper), tmux 3.x (via Homebrew), xterm.js v5.3, zustand persist middleware.

**Spec:** `docs/superpowers/specs/2026-04-28-hermes-terminal-hardening-design.md`

---

## File Structure

| File | Status | Responsibility |
|------|--------|----------------|
| `scripts/tmux.workspace.conf` | NEW | Workspace-only tmux config (mouse, scrollback, no keys). |
| `scripts/install-tmux.sh` | NEW | One-shot tmux installer; idempotent. |
| `src/server/tmux-helper.ts` | NEW | tmux discovery, has-session, kill-session, install-via-brew. |
| `src/server/tmux-helper.test.ts` | NEW | Unit tests for tmux-helper. |
| `src/server/pty-helper.py` | MODIFY | Exec tmux instead of shell directly. |
| `src/server/terminal-sessions.ts` | MODIFY | globalThis-pinned Map, tmux session naming, remove idle timeout, tmux-aware reattach. |
| `src/server/terminal-sessions.test.ts` | NEW | Unit tests for session lifecycle (uses real tmux). |
| `src/components/terminal/terminal-workspace.tsx` | MODIFY | Reconnect-with-backoff, status indicator, bell, cursor style. |
| `src/components/terminal-shortcut-listener.tsx` | MODIFY | Add Cmd+T / Cmd+W / Cmd+K (panel-focus aware). |
| `src/stores/terminal-panel-store.ts` | MODIFY | Add `cursorStyle`, `audioBell`, per-tab `lastCwd`. |
| `src/server/workspace-bootstrap.ts` | NEW | Run-once startup: ensure tmux exists. |
| `vite.config.ts` | MODIFY | Wire bootstrap into dev server start. |

---

## Task 0: Install tmux and write workspace config

**Files:**
- Create: `scripts/install-tmux.sh`
- Create: `scripts/tmux.workspace.conf`

- [ ] **Step 0.1: Write installer script**

```bash
cat > scripts/install-tmux.sh <<'EOF'
#!/usr/bin/env bash
# Idempotent tmux installer. Used by workspace bootstrap.
set -euo pipefail

if command -v tmux >/dev/null 2>&1; then
  echo "tmux already installed: $(tmux -V)"
  exit 0
fi

if ! command -v brew >/dev/null 2>&1; then
  echo "ERROR: Homebrew not found. Install from https://brew.sh first." >&2
  exit 1
fi

echo "Installing tmux via Homebrew..."
brew install tmux
tmux -V
EOF
chmod +x scripts/install-tmux.sh
```

- [ ] **Step 0.2: Run installer manually now**

Run: `bash scripts/install-tmux.sh`
Expected output: `tmux already installed: tmux <version>` OR successful install ending with `tmux <version>`.

- [ ] **Step 0.3: Write workspace tmux config**

```tmux
# scripts/tmux.workspace.conf
# Hermes Workspace tmux config — isolated from user's ~/.tmux.conf.
# Loaded with `tmux -L hermes -f scripts/tmux.workspace.conf`.

set -g mouse on
set -g history-limit 50000
set -g status off
set -g default-terminal "xterm-256color"
set -ga terminal-overrides ",*256col*:Tc"
set -g escape-time 0
set -g focus-events on
set -g destroy-unattached off
set -g remain-on-exit off

# Strip every default key binding — the workspace UI handles all UX.
unbind -a -T prefix
unbind -a -T copy-mode
unbind -a -T copy-mode-vi
unbind -a -T root
```

- [ ] **Step 0.4: Verify config loads cleanly**

Run: `tmux -L hermes-test -f scripts/tmux.workspace.conf new-session -d -s smoke 'echo hi; sleep 1' && sleep 2 && tmux -L hermes-test kill-server`
Expected: command exits cleanly, no parse errors.

- [ ] **Step 0.5: Commit**

```bash
git add scripts/install-tmux.sh scripts/tmux.workspace.conf
git commit -m "feat(terminal): add tmux installer and workspace config"
```

---

## Task 1: tmux-helper module (TS)

**Files:**
- Create: `src/server/tmux-helper.ts`
- Create: `src/server/tmux-helper.test.ts`

- [ ] **Step 1.1: Write failing test**

```ts
// src/server/tmux-helper.test.ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  resolveTmuxBinary,
  hasSession,
  killSession,
  resolveWorkspaceConfPath,
} from './tmux-helper'
import { execSync } from 'node:child_process'

const TEST_SESSION = `hermes-test-${Date.now()}`
const tmux = resolveTmuxBinary()

describe('tmux-helper', () => {
  afterAll(() => {
    try {
      execSync(`${tmux} -L hermes kill-session -t ${TEST_SESSION}`, {
        stdio: 'ignore',
      })
    } catch {
      /* */
    }
  })

  it('resolves tmux binary path', () => {
    expect(tmux).toMatch(/tmux$/)
  })

  it('reports false for unknown session', async () => {
    expect(await hasSession(`hermes-unknown-${Date.now()}`)).toBe(false)
  })

  it('detects an existing session and kills it', async () => {
    execSync(
      `${tmux} -L hermes -f ${resolveWorkspaceConfPath()} new-session -d -s ${TEST_SESSION} 'sleep 60'`,
    )
    expect(await hasSession(TEST_SESSION)).toBe(true)
    await killSession(TEST_SESSION)
    expect(await hasSession(TEST_SESSION)).toBe(false)
  })

  it('resolves workspace conf path that exists', () => {
    const p = resolveWorkspaceConfPath()
    expect(p).toMatch(/scripts\/tmux\.workspace\.conf$/)
    expect(require('node:fs').existsSync(p)).toBe(true)
  })
})
```

- [ ] **Step 1.2: Run test, verify it fails**

Run: `cd /Users/mini/hermes-workspace && pnpm vitest run src/server/tmux-helper.test.ts`
Expected: FAIL — "Cannot find module './tmux-helper'".

- [ ] **Step 1.3: Implement tmux-helper**

```ts
// src/server/tmux-helper.ts
/**
 * Helpers for the workspace's isolated tmux server (named "hermes").
 *
 * The workspace launches PTYs via `tmux new-session -A -s <name>` so that
 * shell processes survive browser refreshes and workspace server restarts.
 * The tmux server itself is parented to user login, not the workspace.
 */
import { spawn, execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const TMUX_SERVER_LABEL = 'hermes'

const __dirname_resolved =
  typeof __dirname !== 'undefined'
    ? __dirname
    : dirname(fileURLToPath(import.meta.url))

const CANDIDATE_TMUX_PATHS = [
  process.env.HERMES_TMUX_BIN,
  '/opt/homebrew/bin/tmux',
  '/usr/local/bin/tmux',
  '/usr/bin/tmux',
].filter(Boolean) as Array<string>

export function resolveTmuxBinary(): string {
  for (const candidate of CANDIDATE_TMUX_PATHS) {
    if (existsSync(candidate)) return candidate
  }
  // Last resort: rely on PATH lookup at exec time.
  try {
    const path = execSync('command -v tmux', { encoding: 'utf8' }).trim()
    if (path) return path
  } catch {
    /* */
  }
  throw new Error('tmux not found; run scripts/install-tmux.sh')
}

export function resolveWorkspaceConfPath(): string {
  // src/server -> ../../scripts/tmux.workspace.conf
  return resolve(
    __dirname_resolved,
    '..',
    '..',
    'scripts',
    'tmux.workspace.conf',
  )
}

/**
 * `tmux has-session -t <name>` exits 0 if the session exists, non-zero
 * otherwise. Wrap that in a Promise so callers can await it.
 */
export function hasSession(sessionName: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!isSafeSessionName(sessionName)) {
      resolve(false)
      return
    }
    let tmux: string
    try {
      tmux = resolveTmuxBinary()
    } catch {
      resolve(false)
      return
    }
    const proc = spawn(
      tmux,
      ['-L', TMUX_SERVER_LABEL, 'has-session', '-t', sessionName],
      { stdio: 'ignore' },
    )
    proc.on('error', () => resolve(false))
    proc.on('exit', (code) => resolve(code === 0))
  })
}

export function killSession(sessionName: string): Promise<void> {
  return new Promise((resolve) => {
    if (!isSafeSessionName(sessionName)) {
      resolve()
      return
    }
    let tmux: string
    try {
      tmux = resolveTmuxBinary()
    } catch {
      resolve()
      return
    }
    const proc = spawn(
      tmux,
      ['-L', TMUX_SERVER_LABEL, 'kill-session', '-t', sessionName],
      { stdio: 'ignore' },
    )
    proc.on('error', () => resolve())
    proc.on('exit', () => resolve())
  })
}

/**
 * Session names go straight to `tmux -t <name>`. Restrict to the alphabet
 * tmux itself is comfortable with so a malformed name can't break out into
 * additional flags or a command.
 */
export function isSafeSessionName(name: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(name)
}

export function tmuxSessionForTab(workspaceSessionId: string): string {
  // workspaceSessionId is a UUID; UUIDs are alnum + dashes, fits isSafeSessionName.
  return `hermes-tab-${workspaceSessionId}`
}
```

- [ ] **Step 1.4: Run test, verify pass**

Run: `cd /Users/mini/hermes-workspace && pnpm vitest run src/server/tmux-helper.test.ts`
Expected: PASS — all 4 cases green.

- [ ] **Step 1.5: Commit**

```bash
git add src/server/tmux-helper.ts src/server/tmux-helper.test.ts
git commit -m "feat(terminal): add tmux-helper module"
```

---

## Task 2: pty-helper.py launches tmux

**Files:**
- Modify: `src/server/pty-helper.py:22-53`

- [ ] **Step 2.1: Edit pty-helper.py**

Replace the `main()` shell-resolve and execvp section with tmux invocation. The full new content:

```python
#!/usr/bin/env python3
"""
PTY helper for Hermes Workspace terminal.

Spawns a tmux client in a real PTY so the shell process is owned by the
tmux server (independent of the workspace process tree). When the workspace
server dies, tmux keeps running and we can reattach.

  stdin  : data to write to the PTY (keystrokes)
  stdout : data read from the PTY (screen output)
  fd 3   : optional control channel. One command per line:
             RESIZE <cols> <rows>
             QUIT

Usage: python3 pty-helper.py [shell] [cwd] [cols] [rows]

Required env:
  HERMES_TMUX_SESSION  e.g. hermes-tab-<uuid>

Optional env:
  HERMES_TMUX_BIN      path to tmux binary
  HERMES_TMUX_CONF     path to workspace tmux config
  HERMES_TMUX_LABEL    server label (default: hermes)
"""
import sys, os, pty, select, signal, struct, fcntl, termios


def set_winsize(fd, rows, cols):
    s = struct.pack('HHHH', rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, s)


def resolve_tmux_bin():
    candidates = [
        os.environ.get('HERMES_TMUX_BIN'),
        '/opt/homebrew/bin/tmux',
        '/usr/local/bin/tmux',
        '/usr/bin/tmux',
    ]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    raise FileNotFoundError('tmux not found; run scripts/install-tmux.sh')


def resolve_tmux_conf():
    explicit = os.environ.get('HERMES_TMUX_CONF')
    if explicit and os.path.exists(explicit):
        return explicit
    here = os.path.dirname(os.path.abspath(__file__))
    candidate = os.path.normpath(
        os.path.join(here, '..', '..', 'scripts', 'tmux.workspace.conf')
    )
    if os.path.exists(candidate):
        return candidate
    raise FileNotFoundError(f'workspace tmux conf not found at {candidate}')


def main():
    default_shell = '/bin/zsh' if sys.platform == 'darwin' else '/bin/bash'
    shell = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('SHELL', default_shell)
    cwd = sys.argv[2] if len(sys.argv) > 2 else os.environ.get('HOME', '/tmp')
    cols = int(sys.argv[3]) if len(sys.argv) > 3 else 80
    rows = int(sys.argv[4]) if len(sys.argv) > 4 else 24

    if cwd.startswith('~'):
        cwd = os.path.expanduser(cwd)

    session_name = os.environ.get('HERMES_TMUX_SESSION')
    if not session_name:
        sys.stderr.write('FATAL: HERMES_TMUX_SESSION not set\n')
        sys.exit(2)

    tmux_bin = resolve_tmux_bin()
    tmux_conf = resolve_tmux_conf()
    tmux_label = os.environ.get('HERMES_TMUX_LABEL', 'hermes')

    # Create PTY
    master_fd, slave_fd = pty.openpty()
    set_winsize(master_fd, rows, cols)

    pid = os.fork()
    if pid == 0:
        # Child: become session leader, set controlling terminal
        os.setsid()
        os.close(master_fd)

        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)

        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)

        os.chdir(cwd)
        os.environ['TERM'] = 'xterm-256color'
        os.environ['COLORTERM'] = 'truecolor'

        # Attach-or-create the named tmux session, running shell -i inside.
        # `-A` makes new-session idempotent. `-x/-y` size the new window;
        # ignored on attach.
        argv = [
            tmux_bin,
            '-L', tmux_label,
            '-f', tmux_conf,
            'new-session',
            '-A',
            '-s', session_name,
            '-x', str(cols),
            '-y', str(rows),
            shell, '-i',
        ]
        os.execvp(argv[0], argv)
    else:
        # Parent: bridge stdin <-> master_fd <-> stdout, plus optional control fd 3.
        os.close(slave_fd)

        import io
        stdin_fd = sys.stdin.fileno()
        stdout_fd = sys.stdout.fileno()

        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, write_through=True)

        # Probe for fd 3 — parent process may or may not provide one.
        ctrl_fd = 3
        try:
            os.fstat(ctrl_fd)
        except OSError:
            ctrl_fd = None
        ctrl_buf = b''

        def apply_ctrl_line(line):
            parts = line.strip().split()
            if not parts:
                return
            if parts[0] == 'RESIZE' and len(parts) == 3:
                try:
                    new_cols = int(parts[1])
                    new_rows = int(parts[2])
                    set_winsize(master_fd, new_rows, new_cols)
                    os.kill(pid, signal.SIGWINCH)
                except Exception:
                    pass
            elif parts[0] == 'QUIT':
                try:
                    os.kill(pid, signal.SIGTERM)
                except Exception:
                    pass

        try:
            while True:
                watch = [master_fd, stdin_fd]
                if ctrl_fd is not None:
                    watch.append(ctrl_fd)
                rlist, _, _ = select.select(watch, [], [], 1.0)

                if master_fd in rlist:
                    try:
                        data = os.read(master_fd, 65536)
                    except OSError:
                        break
                    if not data:
                        break
                    os.write(stdout_fd, data)

                if stdin_fd in rlist:
                    try:
                        data = os.read(stdin_fd, 65536)
                    except OSError:
                        break
                    if not data:
                        break
                    os.write(master_fd, data)

                if ctrl_fd is not None and ctrl_fd in rlist:
                    try:
                        chunk = os.read(ctrl_fd, 4096)
                    except OSError:
                        ctrl_fd = None
                        chunk = b''
                    if chunk == b'' and ctrl_fd is not None:
                        ctrl_fd = None
                    else:
                        ctrl_buf += chunk
                        while b'\n' in ctrl_buf:
                            line, ctrl_buf = ctrl_buf.split(b'\n', 1)
                            apply_ctrl_line(line.decode(errors='ignore'))
        except (IOError, OSError):
            pass
        finally:
            os.close(master_fd)
            try:
                os.kill(pid, signal.SIGTERM)
                os.waitpid(pid, 0)
            except Exception:
                pass


if __name__ == '__main__':
    main()
```

- [ ] **Step 2.2: Smoke-test pty-helper directly**

```bash
HERMES_TMUX_SESSION=hermes-smoke-$$ python3 src/server/pty-helper.py /bin/zsh "$HOME" 80 24 < /dev/null > /tmp/pty-helper.out 2>&1 &
PID=$!
sleep 1
tmux -L hermes ls
kill $PID 2>/dev/null
tmux -L hermes kill-session -t hermes-smoke-$$ 2>/dev/null
echo "=== stdout ==="
head -10 /tmp/pty-helper.out
```

Expected: `tmux ls` lists `hermes-smoke-<pid>`, stdout has tmux-rendered prompt content.

- [ ] **Step 2.3: Commit**

```bash
git add src/server/pty-helper.py
git commit -m "feat(terminal): launch shell via tmux for persistence"
```

---

## Task 3: terminal-sessions.ts uses tmux + globalThis pinning + remove idle timeout

**Files:**
- Modify: `src/server/terminal-sessions.ts` (full rewrite of state and lifecycle)
- Create: `src/server/terminal-sessions.test.ts`

- [ ] **Step 3.1: Write failing test**

```ts
// src/server/terminal-sessions.test.ts
import { describe, it, expect, afterEach } from 'vitest'
import {
  getOrCreateTerminalSession,
  closeTerminalSession,
  __resetSessionsForTest,
} from './terminal-sessions'
import { hasSession, tmuxSessionForTab } from './tmux-helper'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('terminal-sessions with tmux backend', () => {
  afterEach(async () => {
    await __resetSessionsForTest()
  })

  it('creates a tmux session and reports it via id', async () => {
    const { session, reused } = getOrCreateTerminalSession({
      cols: 80,
      rows: 24,
    })
    expect(reused).toBe(false)
    expect(session.id).toMatch(/[0-9a-f-]{36}/)

    // Give pty-helper time to exec tmux.
    await sleep(800)
    expect(await hasSession(tmuxSessionForTab(session.id))).toBe(true)

    closeTerminalSession(session.id)
    await sleep(500)
    expect(await hasSession(tmuxSessionForTab(session.id))).toBe(false)
  })

  it('reattaches to an existing tmux session even after Map wipe', async () => {
    const first = getOrCreateTerminalSession({ cols: 80, rows: 24 })
    await sleep(800)
    const tmuxName = tmuxSessionForTab(first.session.id)
    expect(await hasSession(tmuxName)).toBe(true)

    // Simulate vite HMR: clear the in-memory Map but leave tmux alive.
    await __resetSessionsForTest({ keepTmux: true })

    expect(await hasSession(tmuxName)).toBe(true)
    const second = getOrCreateTerminalSession({
      sessionId: first.session.id,
      cols: 80,
      rows: 24,
    })
    expect(second.reused).toBe(true)
    expect(second.session.id).toBe(first.session.id)

    closeTerminalSession(second.session.id)
    await sleep(500)
    expect(await hasSession(tmuxName)).toBe(false)
  })

  it('persists sessions Map across module reload via globalThis', async () => {
    const a = getOrCreateTerminalSession({ cols: 80, rows: 24 })
    const stash = (globalThis as Record<string, unknown>)
      .__hermes_terminal_sessions__
    expect(stash).toBeDefined()
    expect((stash as Map<string, unknown>).has(a.session.id)).toBe(true)
    closeTerminalSession(a.session.id)
    await sleep(500)
  })
})
```

- [ ] **Step 3.2: Run test, verify it fails**

Run: `cd /Users/mini/hermes-workspace && pnpm vitest run src/server/terminal-sessions.test.ts`
Expected: FAIL — exports don't yet exist (`__resetSessionsForTest`, etc.).

- [ ] **Step 3.3: Rewrite terminal-sessions.ts**

```ts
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
 * it. Even if it were wiped, reattach falls back to `tmux has-session`
 * and recreates the bridge.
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
  hasSession as tmuxHasSession,
  killSession as tmuxKillSession,
  resolveWorkspaceConfPath,
  tmuxSessionForTab,
} from './tmux-helper'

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

  proc.stdout?.on('data', (data: Buffer) => {
    const text = data.toString()
    appendReplay(text)
    emit({ event: 'data', payload: { data: text } })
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
      // close; only path that should kill the session.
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
        // Note: NO idle-close. PTY/tmux session keeps running. Only an
        // explicit close() (via UI tab-close) reaps the tmux session.
      }
    },

    isClosed() {
      return closed
    },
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
    // Map miss but tmux session may still be alive (e.g., after server
    // restart). Probe synchronously via a fresh bridge — pty-helper's
    // tmux new-session -A will reattach if it exists.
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

export async function __resetSessionsForTest(opts?: {
  keepTmux?: boolean
}): Promise<void> {
  const keep = !!opts?.keepTmux
  for (const [id, s] of sessions) {
    if (keep) {
      // Detach but don't kill the tmux session.
      try {
        ;(s as TerminalSession & { _proc?: ChildProcess })._proc?.kill(
          'SIGTERM',
        )
      } catch {
        /* */
      }
    } else {
      s.close()
    }
    sessions.delete(id)
  }
  // Tiny delay so child reapers run.
  await new Promise((r) => setTimeout(r, 100))
}
```

- [ ] **Step 3.4: Run unit test, verify pass**

Run: `cd /Users/mini/hermes-workspace && pnpm vitest run src/server/terminal-sessions.test.ts --reporter verbose`
Expected: PASS — all 3 cases.

- [ ] **Step 3.5: Run full test suite to confirm no regressions**

Run: `cd /Users/mini/hermes-workspace && pnpm test`
Expected: all green.

- [ ] **Step 3.6: Commit**

```bash
git add src/server/terminal-sessions.ts src/server/terminal-sessions.test.ts
git commit -m "feat(terminal): tmux-backed sessions with globalThis pinning"
```

---

## Task 4: Manual smoke — refresh persistence

**Files:** none (manual)

- [ ] **Step 4.1: Restart workspace dev server**

Run (in a real terminal): `cd /Users/mini/hermes-workspace && pnpm dev`

Wait until vite logs `Local: http://localhost:3000/`.

- [ ] **Step 4.2: Open workspace, open terminal panel**

In browser: open `http://localhost:3000/`, open the terminal panel (Cmd+`).
Expected: a terminal appears with a zsh prompt.

- [ ] **Step 4.3: Run vim and edit a buffer**

In the workspace terminal: `vim /tmp/hermes-test.txt`. Press `i`, type `hello world`, press Esc.

- [ ] **Step 4.4: Refresh the browser**

Reload the page (Cmd+R).
Expected: terminal reattaches; vim is still open at `/tmp/hermes-test.txt` showing "hello world" with cursor in the same place.

- [ ] **Step 4.5: Verify tmux session present**

Run (in a real terminal): `tmux -L hermes ls`
Expected: one session `hermes-tab-<uuid>` listed.

- [ ] **Step 4.6: Quit vim cleanly, verify tab still works**

In workspace terminal: `:q!` Enter. Type `echo hello`, Enter.
Expected: `hello` echoes.

- [ ] **Step 4.7: Close tab, verify tmux session cleaned up**

Click the tab close button in the workspace UI.
Run: `tmux -L hermes ls 2>&1 | grep -c hermes-tab- || true`
Expected: zero matches.

If any step fails, do NOT advance. Investigate (check `pnpm dev` logs, verify tmux config path, run pty-helper.py manually).

- [ ] **Step 4.8: Note results in commit**

```bash
git commit --allow-empty -m "test(terminal): manual refresh-persistence smoke verified"
```

---

## Task 5: Reconnect-with-backoff in frontend

**Files:**
- Modify: `src/components/terminal/terminal-workspace.tsx` around line 380-525 (the SSE reader)
- Modify: `src/stores/terminal-panel-store.ts` (add `connectionState` per tab)

- [ ] **Step 5.1: Add connectionState to tab type**

In `src/stores/terminal-panel-store.ts`, find `TerminalTabStatus` and the tab object literal:

```ts
// Existing
export type TerminalTabStatus = 'idle' | 'active' | 'error'

// Add new
export type TerminalConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'

export type TerminalTab = {
  id: string
  title: string
  cwd: string
  sessionId: string | null
  status: TerminalTabStatus
  connectionState: TerminalConnectionState  // NEW
  lastCwd: string | null                    // NEW
}
```

Update `createDefaultTab` and any tab construction sites to include `connectionState: 'connecting'` and `lastCwd: null`. Add a setter:

```ts
setTabConnectionState: (tabId: string, state: TerminalConnectionState) => void
setTabLastCwd: (tabId: string, cwd: string) => void
```

Implement them with `set((state) => ({ tabs: state.tabs.map(...) }))` matching the pattern used by `setTabStatus`.

Update `partialize` to include `lastCwd` (do NOT persist `connectionState`; it's runtime only and should reset to `'connecting'` on rehydrate). In `onRehydrateStorage`, reset every tab's `connectionState` to `'connecting'`.

- [ ] **Step 5.2: Wrap the SSE reader in a backoff loop**

In `terminal-workspace.tsx`, find the `connectStream` (or equivalent — the function that calls `fetch('/api/terminal-stream')`). Refactor so that the body is in an inner `attemptStream()` that returns a discriminated outcome:

```ts
type AttemptOutcome =
  | { kind: 'completed' }              // SSE ended normally (e.g. exit)
  | { kind: 'aborted' }                // user closed tab / unmount
  | { kind: 'transport-error'; err: unknown } // network failure mid-stream

async function attemptStream(): Promise<AttemptOutcome> {
  // ... existing fetch + reader loop ...
  // - on `exit` event: return { kind: 'completed' }
  // - on AbortSignal: return { kind: 'aborted' }
  // - on reader error / network drop: return { kind: 'transport-error', err }
}
```

Then the outer driver:

```ts
async function runWithReconnect() {
  const delays = [250, 500, 1000, 2000, 4000]
  let attempt = 0
  setTabConnectionState(tab.id, 'connecting')
  while (true) {
    const result = await attemptStream()
    if (result.kind === 'completed' || result.kind === 'aborted') {
      setTabConnectionState(tab.id, result.kind === 'aborted' ? 'disconnected' : 'disconnected')
      return
    }
    if (attempt >= delays.length) {
      setTabConnectionState(tab.id, 'disconnected')
      return
    }
    setTabConnectionState(tab.id, 'reconnecting')
    await new Promise((r) => setTimeout(r, delays[attempt]))
    attempt++
  }
}
```

On every successful `data` chunk after a reconnect, reset attempt counter:

```ts
if (eventName === 'data' && eventData) {
  if (currentConnectionState !== 'connected') {
    setTabConnectionState(tab.id, 'connected')
    attempt = 0   // reset
  }
  // ...existing queueWrite
}
```

(Promote `attempt` to a closure variable shared with `attemptStream`.)

- [ ] **Step 5.3: Persist lastCwd whenever the shell prints `OSC 7` or on first session event**

The simpler MVP: capture cwd from the user's `cwd` request param on session start, save via `setTabLastCwd(tab.id, cwd)`. Skip OSC 7 parsing for now (out of scope).

In the session-start path:

```ts
if (eventName === 'session' && eventData) {
  // existing setTabSessionId
  if (cwd) setTabLastCwd(tab.id, cwd)
}
```

On reconnect, prefer `tab.lastCwd` over `DEFAULT_TERMINAL_CWD`:

```ts
const cwdForRequest = tab.lastCwd ?? tab.cwd ?? DEFAULT_TERMINAL_CWD
```

- [ ] **Step 5.4: Type-check the changes**

Run: `cd /Users/mini/hermes-workspace && pnpm tsc --noEmit`
Expected: no new type errors.

- [ ] **Step 5.5: Commit**

```bash
git add src/components/terminal/terminal-workspace.tsx src/stores/terminal-panel-store.ts
git commit -m "feat(terminal): reconnect-with-backoff and per-tab lastCwd"
```

---

## Task 6: Reconnect status indicator in tab header

**Files:**
- Modify: `src/components/terminal/terminal-workspace.tsx` (tab header rendering — search for `tab.title` near where tabs render)

- [ ] **Step 6.1: Add a small status dot to each tab header**

Find the tab header JSX. Beside the title, render:

```tsx
<span
  className={
    'inline-block h-2 w-2 rounded-full ' +
    (tab.connectionState === 'connected'
      ? 'bg-emerald-500'
      : tab.connectionState === 'reconnecting'
        ? 'bg-amber-500 animate-pulse'
        : tab.connectionState === 'connecting'
          ? 'bg-sky-500 animate-pulse'
          : 'bg-rose-500')
  }
  title={`${tab.connectionState}`}
  aria-label={`connection: ${tab.connectionState}`}
/>
```

- [ ] **Step 6.2: Add a "Reconnect" action visible when state === 'disconnected'**

Render a small text button next to the status dot when disconnected:

```tsx
{tab.connectionState === 'disconnected' && (
  <button
    type="button"
    className="text-xs underline text-rose-400 hover:text-rose-300"
    onClick={() => reconnectTab(tab.id)}
  >
    reconnect
  </button>
)}
```

`reconnectTab(tabId)` calls the same code path that runs on initial mount (extract into a callable).

- [ ] **Step 6.3: Manual visual check**

Run: `pnpm dev`, open browser, open terminal, then:
1. Stop the dev server (Ctrl-C). Dot should turn amber → red.
2. Restart dev server. Click "reconnect" → dot should go amber → green.
3. Confirm scrollback replays after reconnect.

- [ ] **Step 6.4: Commit**

```bash
git add src/components/terminal/terminal-workspace.tsx
git commit -m "feat(terminal): connection status indicator and manual reconnect"
```

---

## Task 7: Bell handler (visual + optional audio)

**Files:**
- Modify: `src/components/terminal/terminal-workspace.tsx`
- Modify: `src/stores/terminal-panel-store.ts` (add `audioBell: boolean`)

- [ ] **Step 7.1: Add audioBell to store**

In the store, add to state and persisted partialize:

```ts
audioBell: boolean
setAudioBell: (on: boolean) => void
```

Default: `false`. Add setter, include in `partialize`.

- [ ] **Step 7.2: Implement bell handler**

In `terminal-workspace.tsx`, near the xterm setup (`new TerminalCtor(...)`), after `terminal.loadAddon(...)`:

```ts
terminal.options.bellStyle = 'none' // we handle it
terminal.onBell(() => {
  // Visual flash
  const el = containerRef.current   // whatever the xterm parent is
  if (el) {
    el.classList.add('terminal-bell-flash')
    setTimeout(() => el.classList.remove('terminal-bell-flash'), 80)
  }
  // Audio
  if (useTerminalPanelStore.getState().audioBell) {
    playBellTone()
  }
})

function playBellTone() {
  try {
    const ctx = new (window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext!)()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = 880
    gain.gain.value = 0.08
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.08)
    setTimeout(() => ctx.close(), 200)
  } catch {
    /* */
  }
}
```

In `styles.css` (or `src/styles.css`), add:

```css
.terminal-bell-flash {
  animation: terminal-bell-flash 80ms ease-out;
}
@keyframes terminal-bell-flash {
  0% { background-color: rgba(255, 255, 255, 0); }
  50% { background-color: rgba(255, 255, 255, 0.18); }
  100% { background-color: rgba(255, 255, 255, 0); }
}
```

- [ ] **Step 7.3: Manual smoke**

In terminal: `printf '\a'`. Expected: brief flash on terminal background.

Toggle audio bell on (UI from Task 9). Repeat. Expected: short beep.

- [ ] **Step 7.4: Commit**

```bash
git add src/components/terminal/terminal-workspace.tsx src/stores/terminal-panel-store.ts src/styles.css
git commit -m "feat(terminal): bell handler with visual flash and optional audio"
```

---

## Task 8: Cursor style options

**Files:**
- Modify: `src/stores/terminal-panel-store.ts` (add `cursorStyle`)
- Modify: `src/components/terminal/terminal-workspace.tsx` (apply on terminal create + on change)

- [ ] **Step 8.1: Add to store**

```ts
cursorStyle: 'block' | 'bar' | 'underline'
setCursorStyle: (s: 'block' | 'bar' | 'underline') => void
```

Default `'block'`. Persist via `partialize`.

- [ ] **Step 8.2: Apply on terminal create**

In `new TerminalCtor({...})` options:

```ts
cursorStyle: useTerminalPanelStore.getState().cursorStyle,
cursorBlink: true,
```

- [ ] **Step 8.3: React to changes**

Add a useEffect that subscribes to `cursorStyle` from the store and updates each live xterm instance:

```ts
useEffect(() => {
  return useTerminalPanelStore.subscribe(
    (state) => state.cursorStyle,
    (style) => {
      for (const term of terminalMapRef.current.values()) {
        term.options.cursorStyle = style
      }
    },
  )
}, [])
```

- [ ] **Step 8.4: Commit**

```bash
git add src/components/terminal/terminal-workspace.tsx src/stores/terminal-panel-store.ts
git commit -m "feat(terminal): per-user cursor style preference"
```

---

## Task 9: Settings menu for terminal preferences

**Files:**
- Modify: `src/components/terminal/terminal-workspace.tsx` (add a small gear menu in the panel header)

- [ ] **Step 9.1: Add a popover with three controls**

In the terminal panel header (where the minimize/maximize/close buttons are), add a settings button that opens a small popover with:

- Cursor style (block / bar / underline) — radio group
- Audio bell — toggle
- Font size — number input (12-20)

Use the existing UI primitives in the workspace (`@base-ui/react`). Follow the pattern of `keyboard-shortcuts-modal.tsx` for layout.

- [ ] **Step 9.2: Wire to store**

Each control reads/writes via the corresponding store getter/setter from Tasks 7-8.

- [ ] **Step 9.3: Commit**

```bash
git add src/components/terminal/terminal-workspace.tsx
git commit -m "feat(terminal): settings popover for cursor/bell/font"
```

---

## Task 10: Cmd-key bindings (T/W/K)

**Files:**
- Modify: `src/components/terminal-shortcut-listener.tsx`
- Modify: `src/components/terminal/terminal-workspace.tsx` (panel-focus tracking)

- [ ] **Step 10.1: Track panel focus**

In `terminal-workspace.tsx`, on the panel root container, add `data-terminal-panel-focus` when the terminal has focus:

```tsx
<div
  data-terminal-panel-focus={terminalHasFocus ? 'true' : 'false'}
  onFocus={...} onBlur={...}
  ...
>
```

Easiest: track via `terminal.onFocus`/`onBlur` and store a `terminalHasFocus` boolean in a closure or a ref accessible via DOM dataset.

- [ ] **Step 10.2: Extend shortcut listener**

```tsx
import { useTerminalPanelStore } from '@/stores/terminal-panel-store'

export function TerminalShortcutListener() {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const addTab = useTerminalPanelStore((s) => s.addTab)
  const closeTab = useTerminalPanelStore((s) => s.closeTab)
  const activeTabId = useTerminalPanelStore((s) => s.activeTabId)

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const hasModifier = event.ctrlKey || event.metaKey
      if (!hasModifier) return

      const isBacktick = event.key === '`' || event.code === 'Backquote'
      if (isBacktick) {
        event.preventDefault()
        if (pathname !== '/terminal') navigate({ to: '/terminal' })
        return
      }

      // The remaining bindings only apply when the terminal panel is focused.
      const focusEl = document.querySelector(
        '[data-terminal-panel-focus="true"]',
      )
      if (!focusEl) return

      if (event.key === 't' || event.key === 'T') {
        event.preventDefault()
        addTab()
        return
      }
      if (event.key === 'w' || event.key === 'W') {
        event.preventDefault()
        if (activeTabId) closeTab(activeTabId)
        return
      }
      if (event.key === 'k' || event.key === 'K') {
        event.preventDefault()
        // Dispatch a custom event the terminal panel listens to.
        window.dispatchEvent(new CustomEvent('hermes:terminal-clear'))
        return
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate, pathname, addTab, closeTab, activeTabId])

  return null
}
```

In `terminal-workspace.tsx`, listen for `hermes:terminal-clear` and run `terminal.clear()` on the active xterm instance.

- [ ] **Step 10.3: Manual smoke**

In browser, with terminal panel focused:
- Cmd+T → new tab opens
- Cmd+W → active tab closes (and the tmux session, since this is an explicit close)
- Cmd+K → terminal screen clears

- [ ] **Step 10.4: Commit**

```bash
git add src/components/terminal-shortcut-listener.tsx src/components/terminal/terminal-workspace.tsx
git commit -m "feat(terminal): Cmd-T/W/K key bindings"
```

---

## Task 11: Workspace bootstrap — ensure tmux on startup

**Files:**
- Create: `src/server/workspace-bootstrap.ts`
- Modify: `vite.config.ts` (call bootstrap once on dev server start)

- [ ] **Step 11.1: Implement bootstrap**

```ts
// src/server/workspace-bootstrap.ts
import { execSync, spawnSync } from 'node:child_process'

let bootstrapped = false

export function ensureWorkspaceBootstrap(): void {
  if (bootstrapped) return
  bootstrapped = true

  const which = spawnSync('command', ['-v', 'tmux'], {
    shell: '/bin/bash',
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  })
  if (which.status === 0 && which.stdout.trim()) {
    return // already installed
  }

  console.warn('[hermes-workspace] tmux not found — installing via brew...')
  try {
    execSync('brew install tmux', { stdio: 'inherit' })
  } catch (err) {
    console.error(
      '[hermes-workspace] tmux auto-install failed. Terminal features will be degraded.',
      err,
    )
  }
}
```

- [ ] **Step 11.2: Call from vite plugin**

In `vite.config.ts`, add a tiny inline plugin:

```ts
import { ensureWorkspaceBootstrap } from './src/server/workspace-bootstrap'

// inside defineConfig({ plugins: [...
{
  name: 'hermes-workspace-bootstrap',
  configureServer() {
    ensureWorkspaceBootstrap()
  },
}
```

For the production server (`server-entry.js`), require/import the same:

```js
import('./dist/server/server.js').then(...)
```

If `workspace-bootstrap.ts` is bundled into the server build (which TanStack Start should do), nothing extra is needed. Otherwise, add a top-level call at the start of `server-entry.js`.

- [ ] **Step 11.3: Manual verify**

Uninstall tmux temporarily (`brew uninstall tmux`), restart dev server, observe install. Reinstall doesn't re-trigger.

(Skip if you'd rather not touch the install — just verify the no-op path runs cleanly.)

- [ ] **Step 11.4: Commit**

```bash
git add src/server/workspace-bootstrap.ts vite.config.ts
git commit -m "feat(terminal): auto-install tmux on workspace startup"
```

---

## Task 12: Final manual verification — full spec test plan

**Files:** none (manual)

Run through the manual test plan from the design spec section "Testing → Manual test plan". This is the gate before declaring done.

- [ ] **Step 12.1: vim refresh round-trip** (spec test 1-2)
- [ ] **Step 12.2: Three tabs refresh** (spec test 3)
- [ ] **Step 12.3: Long-running output across reconnect** (spec test 4)
- [ ] **Step 12.4: Workspace server kill + restart** (spec test 5)
- [ ] **Step 12.5: tmux ls listing** (spec test 6)
- [ ] **Step 12.6: Cmd-key bindings** (spec test 7)
- [ ] **Step 12.7: Long output without freeze** (spec test 8)
- [ ] **Step 12.8: Bell** (spec test 9)
- [ ] **Step 12.9: Clipboard with bracketed paste** (spec test 10)
- [ ] **Step 12.10: Tag the milestone**

```bash
git tag terminal-hardening-v1
git commit --allow-empty -m "test(terminal): all manual smoke tests pass for hardening v1"
```

---

## Self-Review Notes

- **Spec coverage:** persistence (Tasks 0-4), HMR/restart resilience (Task 3 globalThis), reconnect UX (Tasks 5-6), bell (Task 7), cursor (Task 8), settings UI (Task 9), keys (Task 10), bootstrap (Task 11). All in-scope spec items have tasks.
- **Out of scope items NOT in plan:** WebSocket transport, inline images, OSC 133 prompt jump, split panes, Mac reboot persistence — confirmed deferred.
- **TDD:** Tasks 1 and 3 follow strict TDD (write test → run fail → implement → run pass). UI tasks (5-10) are smoke-test driven; full RTL tests would balloon scope without proportional value.
- **Frequent commits:** every task ends with a commit. 12 tasks → ~12 commits.
- **DRY/YAGNI:** removed double tracking of tmux name (derived from sessionId). Skipped OSC 7 cwd watching for MVP — `lastCwd` snapshot at session start is enough for re-spawn.
