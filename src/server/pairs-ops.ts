/**
 * Read-only @pairsfi ops snapshot for the mobile-first /pairs screen.
 * Sources: ~/.hermes/state/pairs/* (health, growth, publish_mode, notion_config)
 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const HERMES_HOME = process.env.HERMES_HOME || join(homedir(), '.hermes')
const PAIRS = join(HERMES_HOME, 'state', 'pairs')

function readJson<T>(path: string, fallback: T): T {
  try {
    if (!existsSync(path)) return fallback
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return fallback
  }
}

function readText(path: string, fallback = ''): string {
  try {
    if (!existsSync(path)) return fallback
    return readFileSync(path, 'utf8').trim()
  } catch {
    return fallback
  }
}

export type PairsOpsSnapshot = {
  generatedAt: string
  publishMode: string
  followers: { from: number | null; to: number | null; delta: number | null }
  liveOpenPairs: string[]
  health: {
    cdp9223?: boolean
    ts?: string
    actions?: Record<string, unknown>
  } | null
  recentGrowth: Array<{
    date: string
    followers: number
    delta: number | null
  }>
  postsToday: number
  repliesToday: number
  links: {
    notionMobileHome?: string
    notionStartHere?: string
    notionSnapshot?: string
    notionWeekly?: string
    notionWeek0?: string
    xProfile: string
  }
  nextJobs: Array<{ name: string; next: string | null; lastStatus: string | null }>
}

export function buildPairsOpsSnapshot(): PairsOpsSnapshot {
  const health = readJson<Record<string, unknown> | null>(
    join(PAIRS, 'health.json'),
    null,
  )
  const gl = readJson<{ rows?: Array<Record<string, unknown>> }>(
    join(PAIRS, 'growth_ledger.json'),
    {},
  )
  const pl = readJson<{ posts?: Array<Record<string, unknown>> }>(
    join(PAIRS, 'post_log.json'),
    {},
  )
  const rl = readJson<{ replies?: Array<Record<string, unknown>> }>(
    join(PAIRS, 'reply_log.json'),
    {},
  )
  const notion = readJson<{ urls?: Record<string, string>; pages?: Record<string, string> }>(
    join(PAIRS, 'notion_config.json'),
    {},
  )
  const publishMode = readText(join(PAIRS, 'publish_mode'), '?')
  const rows = gl.rows || []
  const f0 = rows.length ? Number(rows[0].followers) : null
  const f1 = rows.length ? Number(rows[rows.length - 1].followers) : null
  const delta =
    f0 != null && f1 != null && !Number.isNaN(f0) && !Number.isNaN(f1)
      ? f1 - f0
      : null

  const today = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Bangkok',
  }) // YYYY-MM-DD

  let postsToday = 0
  const seenPosts = new Set<string>()
  for (const e of pl.posts || []) {
    const ts = String(e.ts || '')
    const url = String(e.tweet_url || e.url || '')
    if (!ts.startsWith(today) || !url || seenPosts.has(url)) continue
    seenPosts.add(url)
    postsToday++
  }
  let repliesToday = 0
  const seenReplies = new Set<string>()
  for (const e of rl.replies || []) {
    const ts = String(e.ts || '')
    const url = String(e.tweet_url || '')
    if (!ts.startsWith(today) || !url.includes('pairsfi/status')) continue
    if (seenReplies.has(url)) continue
    seenReplies.add(url)
    repliesToday++
  }

  const recentGrowth = rows.slice(-5).map((r) => {
    const d = (r.delta_vs_prev || {}) as Record<string, unknown>
    return {
      date: String(r.date || ''),
      followers: Number(r.followers) || 0,
      delta:
        d.followers_delta == null ? null : Number(d.followers_delta),
    }
  })

  // upcoming pairs cron jobs
  const jobsPath = join(HERMES_HOME, 'cron', 'jobs.json')
  const jobsFile = readJson<{ jobs?: Array<Record<string, unknown>> }>(
    jobsPath,
    {},
  )
  const nextJobs = (jobsFile.jobs || [])
    .filter((j) => String(j.name || '').toLowerCase().includes('pair'))
    .filter((j) => j.enabled !== false)
    .map((j) => ({
      name: String(j.name || ''),
      next: j.next_run_at ? String(j.next_run_at) : null,
      lastStatus: j.last_status ? String(j.last_status) : null,
    }))
    .sort((a, b) => String(a.next || '').localeCompare(String(b.next || '')))
    .slice(0, 8)

  const urls = notion.urls || {}
  const liveOpen =
    (health?.live_open_pairs as string[] | undefined) ||
    []

  return {
    generatedAt: new Date().toISOString(),
    publishMode,
    followers: { from: f0, to: f1, delta },
    liveOpenPairs: liveOpen,
    health: health
      ? {
          cdp9223: Boolean(health.cdp_9223),
          ts: health.ts ? String(health.ts) : undefined,
          actions: (health.actions as Record<string, unknown>) || undefined,
        }
      : null,
    recentGrowth,
    postsToday,
    repliesToday,
    links: {
      notionMobileHome: urls.mobile_home,
      notionStartHere: urls.start_here,
      notionSnapshot: urls.snapshot,
      notionWeekly: urls.weekly_reports || urls.weekly_reviews,
      notionWeek0: urls.week0_archive,
      xProfile: 'https://x.com/pairsfi',
    },
    nextJobs,
  }
}
