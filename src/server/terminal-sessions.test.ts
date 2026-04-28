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

  it('creates a tmux session and reaps it on close', async () => {
    const { session, reused } = getOrCreateTerminalSession({
      cols: 80,
      rows: 24,
    })
    expect(reused).toBe(false)
    expect(session.id).toMatch(/[0-9a-f-]{36}/)

    await sleep(1000)
    expect(await hasSession(tmuxSessionForTab(session.id))).toBe(true)

    closeTerminalSession(session.id)
    await sleep(800)
    expect(await hasSession(tmuxSessionForTab(session.id))).toBe(false)
  })

  it('reattaches to an existing tmux session after Map wipe', async () => {
    const first = getOrCreateTerminalSession({ cols: 80, rows: 24 })
    await sleep(1000)
    const tmuxName = tmuxSessionForTab(first.session.id)
    expect(await hasSession(tmuxName)).toBe(true)

    // Simulate vite HMR: wipe Map but leave tmux alive.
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
    await sleep(800)
    expect(await hasSession(tmuxName)).toBe(false)
  })

  it('pins the sessions Map to globalThis', async () => {
    const a = getOrCreateTerminalSession({ cols: 80, rows: 24 })
    const stash = (globalThis as Record<string, unknown>)
      .__hermes_terminal_sessions__
    expect(stash).toBeDefined()
    expect(stash).toBeInstanceOf(Map)
    expect((stash as Map<string, unknown>).has(a.session.id)).toBe(true)
    closeTerminalSession(a.session.id)
    await sleep(500)
  })
})
