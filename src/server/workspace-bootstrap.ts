/**
 * Run-once workspace startup checks.
 *
 * Currently: ensure tmux is on PATH so the terminal panel can launch
 * persistent sessions. If brew is available we'll install it; otherwise
 * we surface a clear warning and let terminal features run degraded.
 */
import { execSync, spawnSync } from 'node:child_process'

let bootstrapped = false

export function ensureWorkspaceBootstrap(): void {
  if (bootstrapped) return
  bootstrapped = true

  const which = spawnSync('which', ['tmux'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  })
  if (which.status === 0 && which.stdout.trim()) {
    return
  }

  const hasBrew = spawnSync('which', ['brew'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  })
  if (hasBrew.status !== 0 || !hasBrew.stdout.trim()) {
    console.warn(
      '[hermes-workspace] tmux not found and Homebrew is not installed. ' +
        'Install tmux manually (https://github.com/tmux/tmux/wiki/Installing) ' +
        'or terminal sessions will not persist across reload.',
    )
    return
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
