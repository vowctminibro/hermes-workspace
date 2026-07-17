/**
 * Pairs mobile ops screen — designed for thumb use inside Hermes Workspace.
 * Big taps, short labels, external Notion / X links open in same tab.
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowRight01Icon,
  LinkSquare02Icon,
  ReloadIcon,
} from '@hugeicons/core-free-icons'
import { MobilePageHeader } from '@/components/mobile-page-header'
import { MOBILE_TAB_BAR_OFFSET } from '@/components/mobile-tab-bar'
import { cn } from '@/lib/utils'
import type { PairsOpsSnapshot } from '@/server/pairs-ops'

function fmtNext(iso: string | null): string {
  if (!iso) return '—'
  try {
    const d = new Date(iso)
    return d.toLocaleString('en-GB', {
      timeZone: 'Asia/Bangkok',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  } catch {
    return iso.slice(0, 16)
  }
}

function LinkRow({
  emoji,
  label,
  href,
  external,
  onClick,
}: {
  emoji: string
  label: string
  href?: string
  external?: boolean
  onClick?: () => void
}) {
  const className = cn(
    'flex items-center gap-3 rounded-2xl border px-4 py-3.5',
    'active:scale-[0.99] transition-transform touch-manipulation',
    'min-h-[52px]',
  )
  const style = {
    background: 'var(--theme-card, var(--color-surface, #111))',
    borderColor: 'var(--theme-border, var(--color-border, #333))',
  } as const

  const inner = (
    <>
      <span className="text-xl shrink-0 w-8 text-center">{emoji}</span>
      <span className="flex-1 text-[15px] font-medium text-ink truncate">
        {label}
      </span>
      <HugeiconsIcon
        icon={external ? LinkSquare02Icon : ArrowRight01Icon}
        size={18}
        className="opacity-50 shrink-0"
      />
    </>
  )

  if (href) {
    return (
      <a
        href={href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noopener noreferrer' : undefined}
        className={className}
        style={style}
      >
        {inner}
      </a>
    )
  }
  return (
    <button type="button" onClick={onClick} className={className} style={style}>
      {inner}
    </button>
  )
}

export function PairsMobileScreen() {
  const navigate = useNavigate()
  const [data, setData] = useState<PairsOpsSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/pairs-ops', { credentials: 'same-origin' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setData((await res.json()) as PairsOpsSnapshot)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 30_000)
    return () => clearInterval(t)
  }, [load])

  const fol = data?.followers
  const folLabel =
    fol?.to != null
      ? `${fol.from ?? '?'} → ${fol.to}${fol.delta != null ? ` (Δ${fol.delta >= 0 ? '+' : ''}${fol.delta})` : ''}`
      : '—'

  return (
    <div
      className="flex flex-col h-full min-h-0"
      style={{
        paddingBottom: `calc(${MOBILE_TAB_BAR_OFFSET} + env(safe-area-inset-bottom, 0px))`,
      }}
    >
      <MobilePageHeader
        title="Pairs"
        right={
          <button
            type="button"
            aria-label="Refresh"
            onClick={() => void load()}
            className="flex items-center justify-center w-11 h-11 rounded-xl active:bg-white/10"
          >
            <HugeiconsIcon
              icon={ReloadIcon}
              size={18}
              className={cn(loading && 'animate-spin')}
            />
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto overscroll-contain px-4 pt-3 space-y-4">
        {/* KPI strip */}
        <div
          className="rounded-2xl border p-4"
          style={{
            background:
              'linear-gradient(135deg, color-mix(in srgb, var(--theme-accent, #8b5cf6) 18%, transparent), var(--theme-card, #111))',
            borderColor: 'var(--theme-border, #333)',
          }}
        >
          <div className="text-[11px] font-semibold uppercase tracking-widest text-muted mb-2">
            @pairsfi
          </div>
          <div className="text-2xl font-bold tabular-nums text-ink">
            👥 {folLabel}
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-[13px] text-muted">
            <span className="rounded-full px-2.5 py-1 border border-[var(--theme-border)]">
              mode {data?.publishMode ?? '…'}
            </span>
            <span className="rounded-full px-2.5 py-1 border border-[var(--theme-border)]">
              📝 {data?.postsToday ?? '—'} today
            </span>
            <span className="rounded-full px-2.5 py-1 border border-[var(--theme-border)]">
              💬 {data?.repliesToday ?? '—'} replies
            </span>
            <span className="rounded-full px-2.5 py-1 border border-[var(--theme-border)]">
              CDP{' '}
              {data?.health?.cdp9223 === true
                ? '✅'
                : data?.health?.cdp9223 === false
                  ? '❌'
                  : '—'}
            </span>
          </div>
          {data?.liveOpenPairs?.length ? (
            <div className="mt-2 text-[13px] text-ink">
              book: {data.liveOpenPairs.join(', ')}
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            load failed: {error}
          </div>
        ) : null}

        {/* Primary actions — mobile first */}
        <section className="space-y-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted px-1">
            เปิดด่วน
          </h2>
          <LinkRow
            emoji="💬"
            label="แชท Hermes"
            onClick={() => navigate({ to: '/chat' })}
          />
          <LinkRow
            emoji="🐦"
            label="@pairsfi บน X"
            href={data?.links.xProfile}
            external
          />
          {data?.links.notionMobileHome ? (
            <LinkRow
              emoji="📱"
              label="Notion Mobile Home"
              href={data.links.notionMobileHome}
              external
            />
          ) : null}
          {data?.links.notionSnapshot ? (
            <LinkRow
              emoji="📊"
              label="Notion Snapshot"
              href={data.links.notionSnapshot}
              external
            />
          ) : null}
          {data?.links.notionWeekly ? (
            <LinkRow
              emoji="📅"
              label="Notion Weekly"
              href={data.links.notionWeekly}
              external
            />
          ) : null}
          {data?.links.notionWeek0 ? (
            <LinkRow
              emoji="🗂"
              label="Week 0 archive"
              href={data.links.notionWeek0}
              external
            />
          ) : null}
        </section>

        {/* Growth */}
        {data?.recentGrowth?.length ? (
          <section className="space-y-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted px-1">
              Growth 5 วัน
            </h2>
            <div
              className="rounded-2xl border divide-y"
              style={{
                borderColor: 'var(--theme-border, #333)',
                background: 'var(--theme-card, #111)',
              }}
            >
              {data.recentGrowth.map((r) => (
                <div
                  key={r.date}
                  className="flex items-center justify-between px-4 py-3 text-[14px]"
                  style={{ borderColor: 'var(--theme-border, #333)' }}
                >
                  <span className="text-muted">{r.date.slice(5)}</span>
                  <span className="font-semibold tabular-nums text-ink">
                    {r.followers}
                    {r.delta != null ? (
                      <span className="ml-2 text-muted font-normal">
                        Δ{r.delta >= 0 ? '+' : ''}
                        {r.delta}
                      </span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Next cron */}
        {data?.nextJobs?.length ? (
          <section className="space-y-2 pb-6">
            <h2 className="text-[11px] font-semibold uppercase tracking-widest text-muted px-1">
              งานถัดไป
            </h2>
            <div
              className="rounded-2xl border divide-y"
              style={{
                borderColor: 'var(--theme-border, #333)',
                background: 'var(--theme-card, #111)',
              }}
            >
              {data.nextJobs.map((j) => (
                <div
                  key={j.name}
                  className="px-4 py-3"
                  style={{ borderColor: 'var(--theme-border, #333)' }}
                >
                  <div className="text-[14px] font-medium text-ink truncate">
                    {j.name.replace(/^pairsfi-/, '')}
                  </div>
                  <div className="text-[12px] text-muted mt-0.5">
                    {fmtNext(j.next)}
                    {j.lastStatus ? ` · last ${j.lastStatus}` : ''}
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => navigate({ to: '/jobs' })}
              className="w-full text-center text-[13px] text-muted py-2"
            >
              ดู Jobs ทั้งหมด →
            </button>
          </section>
        ) : null}
      </div>
    </div>
  )
}
