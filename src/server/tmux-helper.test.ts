import { describe, it, expect, afterAll } from 'vitest'
import { existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import {
  resolveTmuxBinary,
  hasSession,
  killSession,
  resolveWorkspaceConfPath,
  isSafeSessionName,
  tmuxSessionForTab,
} from './tmux-helper'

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

  it('resolves a tmux binary that exists', () => {
    expect(tmux).toMatch(/tmux$/)
    expect(existsSync(tmux)).toBe(true)
  })

  it('reports false for unknown session', async () => {
    expect(await hasSession(`hermes-unknown-${Date.now()}`)).toBe(false)
  })

  it('detects an existing session and kills it', async () => {
    execSync(
      `${tmux} -L hermes -f ${resolveWorkspaceConfPath()} new-session -d -s ${TEST_SESSION} 'sleep 30'`,
    )
    expect(await hasSession(TEST_SESSION)).toBe(true)
    await killSession(TEST_SESSION)
    expect(await hasSession(TEST_SESSION)).toBe(false)
  })

  it('resolves workspace conf path that exists', () => {
    const p = resolveWorkspaceConfPath()
    expect(p).toMatch(/scripts\/tmux\.workspace\.conf$/)
    expect(existsSync(p)).toBe(true)
  })

  it('rejects unsafe session names', () => {
    expect(isSafeSessionName('hermes-tab-abc123')).toBe(true)
    expect(isSafeSessionName('hermes-tab-' + 'x'.repeat(60))).toBe(false)
    expect(isSafeSessionName('hermes;rm -rf')).toBe(false)
    expect(isSafeSessionName('hermes tab')).toBe(false)
    expect(isSafeSessionName('')).toBe(false)
  })

  it('returns false for hasSession with unsafe name', async () => {
    expect(await hasSession('foo;evil')).toBe(false)
  })

  it('builds tmux session name from sessionId', () => {
    expect(tmuxSessionForTab('abc-123-def')).toBe('hermes-tab-abc-123-def')
  })
})
