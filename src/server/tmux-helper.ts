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
  try {
    const path = execSync('command -v tmux', {
      encoding: 'utf8',
      shell: '/bin/bash',
    }).trim()
    if (path && existsSync(path)) return path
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
  return new Promise((res) => {
    if (!isSafeSessionName(sessionName)) {
      res(false)
      return
    }
    let tmux: string
    try {
      tmux = resolveTmuxBinary()
    } catch {
      res(false)
      return
    }
    const proc = spawn(
      tmux,
      ['-L', TMUX_SERVER_LABEL, 'has-session', '-t', sessionName],
      { stdio: 'ignore' },
    )
    proc.on('error', () => res(false))
    proc.on('exit', (code) => res(code === 0))
  })
}

export function killSession(sessionName: string): Promise<void> {
  return new Promise((res) => {
    if (!isSafeSessionName(sessionName)) {
      res()
      return
    }
    let tmux: string
    try {
      tmux = resolveTmuxBinary()
    } catch {
      res()
      return
    }
    const proc = spawn(
      tmux,
      ['-L', TMUX_SERVER_LABEL, 'kill-session', '-t', sessionName],
      { stdio: 'ignore' },
    )
    proc.on('error', () => res())
    proc.on('exit', () => res())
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
  return `hermes-tab-${workspaceSessionId}`
}
