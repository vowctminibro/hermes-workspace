# Hermes Workspace Terminal Hardening

**Date:** 2026-04-28
**Status:** Approved (Vow, "ทำไปเลยให้เสร็จ")
**Goal:** Make the workspace terminal usable as Vow's *primary* terminal — survives browser refresh, survives Hermes Workspace server restart, fixes outstanding bugs. Does NOT need to survive Mac reboot (no terminal does).

## Context

The current implementation is already production-quality on the rendering side: real PTY (`pty.openpty()` + `setsid` + `TIOCSCTTY`), xterm.js v5.3 with WebGL→Canvas→DOM fallback, sessionId-based reattach, 256KB ring buffer replay, multi-tab.

The pain in practice: refreshing the workspace page kills the session. The frontend persists `sessionId` to localStorage and asks the server to reattach, but the server-side `sessions` Map gets wiped because:

1. **Vite dev HMR reloads SSR modules** → in-memory map is replaced.
2. **The PTY child process is a child of the Node server** → server restart (or HMR-induced module replacement that GCs the proc reference) kills the PTY.
3. **30-min idle timeout is hard-coded** → long-running sessions (e.g., overnight `tail -f`) get reaped.

## Scope

### In scope
- Persistence: PTY survives browser refresh, vite HMR, and full workspace server restart
- Quality fixes: bell, cursor styles, Cmd-key bindings (clear, new tab, close tab), clipboard polish, reconnect UX
- Auto-install of tmux dependency

### Out of scope (deferred)
- WebSocket transport (latency optimization; current SSE+POST is acceptable on localhost)
- Inline images (Sixel/iTerm protocol)
- OSC 133 prompt jump (Cmd+↑/↓)
- Split panes
- Mac reboot persistence
- Mobile-specific features beyond what already exists

## Architecture

### Persistence: tmux as the bottom layer

Each workspace tab's PTY runs `tmux new-session -A -s hermes-tab-<sessionId>` instead of the shell directly. The workspace server is no longer the parent of the shell — it's the parent of a `tmux attach` proxy.

**Naming:** the workspace `sessionId` (UUID minted on session create) is the single source of truth. Tmux session name is derived: `hermes-tab-${sessionId}`. Frontend persists only `sessionId`; tmux name is reconstructed deterministically. This eliminates a second field to track and prevents drift.

```
┌─────────────────────────────────────────────────────────────────┐
│  workspace server (vite or prod)                                │
│  ┌───────────────────────────────────────┐                      │
│  │  pty-helper.py (per tab)              │                      │
│  │    ↓ execvp                           │                      │
│  │  tmux new-session -A -s hermes-tab-X  │  ← attaches/creates  │
│  └───────────────────────────────────────┘                      │
└─────────────────────────────────────────────────────────────────┘
                          ↓ Unix-domain control socket
┌─────────────────────────────────────────────────────────────────┐
│  tmux server (independent process tree, lives until logout)     │
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐  │
│  │ session: hermes │  │ session: hermes │  │ session: hermes │  │
│  │ -tab-A          │  │ -tab-B          │  │ -tab-C          │  │
│  │ shell: zsh -i   │  │ shell: zsh -i   │  │ shell: vim ...  │  │
│  └─────────────────┘  └─────────────────┘  └─────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

**Why this works:**
- tmux server is started by the *user*, not the workspace server. When the workspace dies, tmux keeps running.
- `tmux new-session -A -s <name>` is idempotent: attach if exists, else create. Reattach is the same command.
- tmux handles its own scrollback (configurable, much more than 256KB), copy mode, multi-client, etc. — all features we'd otherwise have to build.
- A tab close in the UI = `tmux kill-session -t <name>` (explicit user action only).
- Vow can `ssh` into the Mac and `tmux attach -t hermes-tab-X` to grab the same session — bonus.

**tmux configuration:** workspace-specific config bundled at `hermes-workspace/scripts/tmux.workspace.conf` (committed to the repo, read directly from the install path — no copy-to-runtime needed). Mouse on, scrollback 50000, status-line off, no key bindings (transparent backend). Loaded with `tmux -f <path>` so it doesn't disturb Vow's personal `.tmux.conf` if any. Path resolved relative to `pty-helper.py`'s `__file__` so it works in both dev and production builds.

**tmux dependency:** detect at startup. If missing, run `brew install tmux` automatically (Vow has brew at `/opt/homebrew/bin/brew`). Block UI with a one-time install banner.

### Persistence: globalThis-pinned session map

`sessions` Map moves from module-level to `globalThis.__hermes_terminal_sessions__`. Survives Vite SSR module replacement during HMR. In production builds the same code is a no-op (single global anyway).

Combined with tmux:
- HMR replaces module → globalThis Map intact → existing TerminalSession objects still work
- Even if the Map *is* wiped, reattach finds the running tmux session and rebuilds the bridge (idle timeout exists for cleanup but tmux session lives)

### Idle and lifecycle

Current 30-min idle timeout is removed. Replacements:
- **Browser detached → tmux session detached, kept alive indefinitely.** This matches user mental model ("I closed the tab, but I'll come back later").
- **Tab explicitly closed in UI** → `tmux kill-session -t hermes-tab-<uuid>`.
- **Shell exits naturally** (Ctrl-D, `exit`) → tmux session ends, frontend gets `exit` event and removes the tab.
- **Workspace server restart** → tmux server unaffected; reconnect on next page load via persisted sessionId mapping.

Add a "session age" hint in the UI so abandoned sessions aren't invisible. Garbage collect tmux sessions only when the user clicks "close" — never automatically.

### Reconnect UX

- **Mid-stream SSE drop:** auto-reconnect with exponential backoff (250ms → 4s, max 5 attempts). Show a small "reconnecting…" indicator in the tab header. On success, show "reconnected" briefly. On failure, fall back to manual reconnect button.
- **sessionId unknown after server restart:** server first tries `tmux has-session -t <name>`. If the tmux session exists (it survived), reattach it via a new pty-helper. If not (tmux server died too), mint a brand-new session. Either way, bridge is restored.
- **Tab cwd persistence:** persist last `cwd` per tab so reopens after total wipe still land in the right directory.

### Quality fixes (in scope)

| Item | Implementation |
|------|----------------|
| Bell (`\007`) | Visual: 80ms bg flash on terminal viewport. Audio: optional, off by default, toggleable in panel header. |
| Cursor style | Default block. User option in panel header: block / bar / underline. Persists in zustand store. |
| `Cmd+K` | Clear screen (xterm `clear()` + send `clear\n` so shell knows). |
| `Cmd+T` | New tab. Intercept browser default. |
| `Cmd+W` | Close active tab. Intercept browser default — but ONLY when terminal panel is focused. |
| Clipboard | xterm.js `copyOnSelect: true` (already on); add `Cmd+C` (copy if selection else send Ctrl-C) and `Cmd+V` (paste, with bracketed-paste mode auto-detection). |
| Reconnect indicator | Small dot in tab header: green=connected, yellow=reconnecting, red=disconnected. |
| Tmux session sidebar (optional, behind flag) | List active `hermes-tab-*` sessions with last-activity timestamp. Useful after a server restart to see what's still alive. |

## Component changes

### `src/server/pty-helper.py`
Wrap the shell launch in tmux. New invocation:

```python
TMUX_BIN = os.environ.get('HERMES_TMUX_BIN', '/opt/homebrew/bin/tmux')
TMUX_SOCK = os.environ.get('HERMES_TMUX_SOCK', '/tmp/hermes-tmux.sock')
TMUX_CONF = os.environ.get(
    'HERMES_TMUX_CONF',
    os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'scripts', 'tmux.workspace.conf'),
)
session_name = os.environ['HERMES_TMUX_SESSION']  # passed in by terminal-sessions.ts

argv = [
    TMUX_BIN,
    '-L', 'hermes',           # named tmux server
    '-f', TMUX_CONF,
    'new-session', '-A',      # attach if exists, else create
    '-s', session_name,
    '-x', str(cols), '-y', str(rows),
    shell, '-i',
]
os.execvp(argv[0], argv)
```

Resize behavior changes: tmux window auto-resizes via SIGWINCH on the PTY just like before — no tmux-specific code needed.

### `src/server/terminal-sessions.ts`
- Pin `sessions` Map to `globalThis.__hermes_terminal_sessions__`
- Generate per-tab tmux session name `hermes-tab-${randomUUID()}` (separate from internal sessionId — kept for backward compat)
- Pass `HERMES_TMUX_SESSION` env to pty-helper
- Add `closeTerminalSession()`: kill tmux session via `tmux -L hermes kill-session -t <name>` (best effort, ignore errors)
- Remove the IDLE_TIMEOUT_MS scheduler — replaced with explicit close
- On startup, ensure tmux installed: spawn `which tmux`; if missing, run `brew install tmux` and wait

### `src/components/terminal/terminal-workspace.tsx`
- Add reconnect-with-backoff loop around the SSE reader
- Show reconnect status in tab header
- Wire Cmd+K, Cmd+T, Cmd+W keybindings (already partially done — verify `terminal-shortcut-listener.tsx`)
- Bell handling via xterm.js `onBell` callback

### `src/stores/terminal-panel-store.ts`
- Add `cursorStyle: 'block' | 'bar' | 'underline'` (persisted)
- Add `audioBell: boolean` (persisted, default off)
- Add per-tab `lastCwd: string` (persisted)

### `~/.hermes/tmux.workspace.conf` (new file)
```tmux
set -g mouse on
set -g history-limit 50000
set -g status off
set -g default-terminal "xterm-256color"
set -ga terminal-overrides ",*256col*:Tc"   # truecolor
set -g escape-time 0                          # snappy escape sequences
set -g focus-events on
# don't trap any keys — we're a transparent backend
unbind -a -T prefix
unbind -a -T copy-mode
unbind -a -T copy-mode-vi
```

## Data flow (refresh case)

1. User refreshes browser
2. Browser closes EventSource → SSE on workspace server detaches subscriber from session
3. tmux session `hermes-tab-<uuid>` keeps running with shell intact
4. Browser reloads, zustand rehydrates from localStorage with `sessionId` and tmux session name
5. Frontend POSTs `/api/terminal-stream` with `sessionId`
6. Server checks globalThis Map for `sessionId`:
   - **Hit:** reattach SSE subscriber to existing TerminalSession (bridge intact)
   - **Miss:** check `tmux has-session -t <name>`. If yes, spawn new pty-helper that reattaches to the existing tmux session, register in Map. If no, mint new session.
7. Server replays ring buffer, then live data
8. xterm.js renders — user sees their session intact

## Data flow (server restart case)

1. Workspace server killed (restart, crash, dev rebuild)
2. pty-helper child processes get SIGTERM → tmux client detaches (NOT killed) → tmux session continues
3. Workspace server starts back up, fresh Map (even with globalThis pinning, process is new)
4. Browser still has localStorage with `sessionId` + tmux session name
5. Frontend POSTs `/api/terminal-stream`. Server: Map miss → `tmux has-session` hits → reattach via new pty-helper → restored

## Error handling

| Scenario | Behavior |
|----------|----------|
| tmux missing on startup | Auto-install via brew. If brew also missing, surface a clear UI error: "Install tmux: `brew install tmux`". Block terminal use. |
| tmux server died (rare; user `pkill tmux`) | Session reattach fails with "no such session" → surface "session lost — start fresh?" prompt with one-click recovery. Persist a "graveyard" entry showing last-seen state. |
| Shell crashed inside tmux | tmux session ends → SSE `exit` event → tab marked dead, user closes manually. |
| `brew install tmux` fails | Show stderr in UI, fall back to legacy non-tmux mode for the session (current behavior, with the bug). Log the failure for triage. |
| Concurrent tmux clients (e.g., user `tmux attach` from terminal too) | tmux supports multi-client natively. Both see the same view. No special handling. |

## Testing

### Manual test plan (run after implementation)
1. Open workspace, open terminal panel, run `vim foo.txt`, type "hello world"
2. Refresh page — vim should still be at the same buffer position with "hello world"
3. Open 3 tabs with different commands; refresh — all 3 reattach
4. In a tab, run `python3 -c "import time; [print(i) or time.sleep(1) for i in range(60)]"`. While running, refresh. Output should continue to stream after reconnect (no gap longer than ~500ms).
5. Kill workspace server (`pkill -f hermes-workspace.*vite`). Restart. Reload browser. Sessions should reattach.
6. With sessions running, run `tmux ls -L hermes` from a real terminal — see the session list, confirm naming convention.
7. Press `Cmd+T` → new tab opens. `Cmd+W` → tab closes. `Cmd+K` → screen clears.
8. Type a long-running output (`yes | head -1000000`). UI should not freeze (existing back-pressure logic).
9. Run `printf '\a'` — visual flash should appear.
10. Select text with mouse → already in clipboard (copyOnSelect). `Cmd+V` pastes correctly into shell with bracketed-paste markers preserved (test with `cat` to see `^[[200~...^[[201~`).

### Automated tests
- Unit test for `terminal-sessions.ts`: globalThis pinning behavior (re-import the module, confirm Map preserved)
- Unit test for tmux command construction (no shell injection in `session_name`)
- Integration test (if existing test infra supports it): spawn a pty-helper, write input, read output, kill process, spawn again with same session name, confirm output preserved

## Risks and mitigations

| Risk | Mitigation |
|------|------------|
| tmux process accumulation if user opens lots of tabs and never closes | Tab close button explicitly kills the tmux session. Add a "garbage collect orphaned tmux sessions" admin action (lists tmux sessions not tracked by frontend store, lets user reap). |
| Vow's existing `.tmux.conf` interferes | Use `-L hermes` (named server) and `-f` (workspace-specific config). Workspace tmux is fully isolated. |
| ssh-agent / env vars get cached at session start | Document. If user changes env, recommend opening a new tab. Standard tmux behavior. |
| First-run brew install adds latency | Run install in the background on workspace startup (not on first terminal open). Surface "installing tmux…" in UI. Idempotent — does nothing on subsequent boots. |
| Storage growth from 50k-line tmux scrollback × N tabs | tmux holds scrollback in memory, not disk. With 50k lines × 200 bytes/line × 10 tabs ≈ 100 MB. Acceptable. Tunable via `history-limit`. |

## Files affected

| File | Change |
|------|--------|
| `src/server/pty-helper.py` | Wrap shell launch in tmux new-session. Add tmux discovery. |
| `src/server/terminal-sessions.ts` | globalThis pinning, tmux session name generation, kill-session on close, remove idle timeout, add startup tmux check. |
| `src/components/terminal/terminal-workspace.tsx` | Reconnect-with-backoff, reconnect indicator, bell handler, cursor style binding. |
| `src/components/terminal-shortcut-listener.tsx` | Verify/extend Cmd+T, Cmd+W, Cmd+K bindings. |
| `src/stores/terminal-panel-store.ts` | Add cursor style, audio bell, lastCwd fields. |
| `src/routes/api/terminal-stream.ts` | Pass tmux session name through to session creation. |
| `scripts/tmux.workspace.conf` (new) | Workspace-specific tmux config, read directly from install path. |
| `src/server/tmux-helper.ts` (new) | Centralize tmux discovery, has-session check, kill-session, install-via-brew. |

## Out of scope, but mentioned for completeness

These would each be follow-up specs after this lands:

- **WebSocket transport** — replace SSE+POST with single WS for lower latency. Worth doing if Vow finds typing latency annoying after this lands.
- **Inline images** — `xterm-image` addon + iTerm2/Sixel protocol support. Useful for `imgcat`, matplotlib in interactive python.
- **OSC 133 + prompt jump** — requires zsh hook setup; signature iTerm2 feature.
- **Split panes** — biggest UI work; tmux already supports it natively, just need UI surface.
- **Native shell shortcuts in browser** — Cmd+arrow word jump, Cmd+Backspace line clear. Some are xterm.js defaults, others need custom keybinds.
