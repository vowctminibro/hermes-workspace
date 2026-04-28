/**
 * Hermes Hub — personal command center.
 *
 * Two data feeds:
 *   /api/system-overview  → auto-populated widgets (brain, body, active, quotas)
 *   /api/hub-config       → user-curated widgets (current focus, plus future
 *                           identity / tools / communities / goals)
 *
 * Both poll while the tab is visible. Widget components stay independent so
 * adding a new section in a later session is just registering one more card
 * in the grid.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowRight01Icon,
  BrainIcon,
  CheckmarkCircle02Icon,
  ClockIcon,
  CubeIcon,
  FlashIcon,
  LinkSquare02Icon,
  PencilEdit02Icon,
  ReloadIcon,
  Tick02Icon,
} from '@hugeicons/core-free-icons'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type ServiceStatus = {
  id: string
  label: string
  status: 'up' | 'down' | 'unknown'
  detail?: string
  port?: number
}

type ModelEntry = {
  id: string
  capability: string
  primary: { provider: string; model: string; reachable: boolean }
  fallback?: { provider: string; model: string; reachable: boolean }
  notes?: string
}

type SystemOverview = {
  generatedAt: string
  health: 'healthy' | 'degraded' | 'down'
  services: Array<ServiceStatus>
  models: Array<ModelEntry>
  active: {
    tmuxSessions: Array<{ name: string; created: string; attached: boolean }>
    cronUpcoming: Array<{ name: string; expression: string; nextHint?: string }>
  }
  quotas: {
    xiaomiWindowEndsOn: string
    xiaomiDaysLeft: number
    ram: { usedGb: number; reclaimableGb: number; totalGb: number }
    storage: { stateDbBytes: number | null; skillCount: number | null }
  }
}

type HubConfig = {
  current_focus?: { title?: string; description?: string; updated_at?: string }
  identity?: {
    display_name?: string
    bio?: string
    links?: Array<{ label?: string; url?: string }>
  }
  tools?: Array<{ name?: string; category?: string; note?: string }>
  communities?: Array<{ name?: string; role?: string; url?: string }>
  goals?: { this_week?: Array<string>; long_term?: Array<string> }
}

const REFRESH_INTERVAL_MS = 15_000

export function HubScreen() {
  const [overview, setOverview] = useState<SystemOverview | null>(null)
  const [config, setConfig] = useState<HubConfig | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null)

  const fetchAll = useCallback(async function fetchAll() {
    try {
      const [overviewRes, configRes] = await Promise.all([
        fetch('/api/system-overview', { credentials: 'same-origin' }),
        fetch('/api/hub-config', { credentials: 'same-origin' }),
      ])
      if (!overviewRes.ok) throw new Error(`overview ${overviewRes.status}`)
      if (!configRes.ok) throw new Error(`config ${configRes.status}`)
      setOverview((await overviewRes.json()) as SystemOverview)
      setConfig((await configRes.json()) as HubConfig)
      setLoadError(null)
      setLastRefresh(new Date())
    } catch (err) {
      setLoadError((err as Error).message)
    }
  }, [])

  useEffect(
    function pollWhileVisible() {
      void fetchAll()
      let timer: number | null = null
      function schedule() {
        if (document.visibilityState !== 'visible') return
        timer = window.setTimeout(async function tick() {
          await fetchAll()
          schedule()
        }, REFRESH_INTERVAL_MS)
      }
      function onVisibility() {
        if (document.visibilityState === 'visible') {
          void fetchAll()
          schedule()
        } else if (timer !== null) {
          window.clearTimeout(timer)
          timer = null
        }
      }
      schedule()
      document.addEventListener('visibilitychange', onVisibility)
      return function cleanup() {
        document.removeEventListener('visibilitychange', onVisibility)
        if (timer !== null) window.clearTimeout(timer)
      }
    },
    [fetchAll],
  )

  const updateField = useCallback(
    async function updateField(path: string, value: string | Array<string>) {
      const res = await fetch('/api/hub-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ path, value }),
      })
      if (!res.ok) {
        throw new Error(
          `update failed: ${res.status} ${await res.text().catch(() => '')}`,
        )
      }
      const next = (await res.json()) as HubConfig
      setConfig(next)
    },
    [],
  )

  return (
    <div
      className="min-h-full overflow-y-auto px-4 py-5 sm:px-8 sm:py-8"
      style={{ background: 'var(--theme-bg)' }}
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-[var(--theme-text)] sm:text-2xl">
              Hermes Hub
            </h1>
            <p className="text-xs text-[var(--theme-muted)] sm:text-sm">
              Everything you run, manage, and aim at — at a glance.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[var(--theme-muted)]">
            {lastRefresh ? (
              <span className="tabular-nums">
                Updated {lastRefresh.toLocaleTimeString()}
              </span>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              onClick={() => void fetchAll()}
              aria-label="Refresh"
            >
              <HugeiconsIcon icon={ReloadIcon} size={14} strokeWidth={1.5} />
              Refresh
            </Button>
          </div>
        </header>

        {loadError ? (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            Couldn’t load hub data: {loadError}
          </div>
        ) : null}

        <HeroStatusCard overview={overview} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <CurrentFocusCard
            focus={config?.current_focus}
            onUpdate={updateField}
          />
          <BrainCard models={overview?.models ?? null} />
          <BodyCard services={overview?.services ?? null} />
          <ActiveCard
            tmux={overview?.active.tmuxSessions ?? null}
            cron={overview?.active.cronUpcoming ?? null}
          />
          <QuotasCard quotas={overview?.quotas ?? null} />
          <IdentityPlaceholderCard identity={config?.identity} />
        </div>
      </div>
    </div>
  )
}

// ── helpers ─────────────────────────────────────────────────────────

function CardShell({
  icon,
  title,
  hint,
  actions,
  children,
}: {
  icon: React.ReactNode
  title: string
  hint?: string
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section
      className="rounded-xl border p-4 shadow-sm"
      style={{
        background: 'var(--theme-card)',
        borderColor: 'var(--theme-border)',
      }}
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[var(--theme-muted)]">{icon}</span>
          <h2 className="text-sm font-semibold text-[var(--theme-text)]">
            {title}
          </h2>
          {hint ? (
            <span className="truncate text-[11px] text-[var(--theme-muted)]">
              · {hint}
            </span>
          ) : null}
        </div>
        {actions}
      </header>
      {children}
    </section>
  )
}

function StatusDot({
  status,
}: {
  status: 'up' | 'down' | 'unknown' | 'reachable' | 'unreachable'
}) {
  const color =
    status === 'up' || status === 'reachable'
      ? 'bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/60'
      : status === 'down' || status === 'unreachable'
        ? 'bg-rose-500'
        : 'bg-amber-400'
  return <span className={cn('inline-block size-1.5 rounded-full', color)} />
}

// ── widgets ─────────────────────────────────────────────────────────

function HeroStatusCard({ overview }: { overview: SystemOverview | null }) {
  if (!overview) {
    return (
      <div
        className="rounded-xl border px-5 py-4 text-sm text-[var(--theme-muted)]"
        style={{
          background: 'var(--theme-card)',
          borderColor: 'var(--theme-border)',
        }}
      >
        Loading system status…
      </div>
    )
  }
  const text =
    overview.health === 'healthy'
      ? 'Hermes is healthy. Every service responding.'
      : overview.health === 'degraded'
        ? 'Hermes is degraded — one or more services are down.'
        : 'Hermes is mostly down. Check services below.'
  const tone =
    overview.health === 'healthy'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
      : overview.health === 'degraded'
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
        : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4 text-sm',
        tone,
      )}
    >
      <div className="flex items-center gap-3">
        <HugeiconsIcon
          icon={CheckmarkCircle02Icon}
          size={18}
          strokeWidth={1.5}
        />
        <span className="font-medium">{text}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {overview.services.map((s) => (
          <span
            key={s.id}
            className="inline-flex items-center gap-1 rounded-full bg-black/20 px-2 py-0.5"
            title={s.detail}
          >
            <StatusDot status={s.status} />
            {s.label.replace(/^Hermes /, '')}
          </span>
        ))}
      </div>
    </div>
  )
}

function CurrentFocusCard({
  focus,
  onUpdate,
}: {
  focus: HubConfig['current_focus']
  onUpdate: (path: string, value: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftDescription, setDraftDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const beginEdit = useCallback(
    function beginEdit() {
      setDraftTitle(focus?.title ?? '')
      setDraftDescription(focus?.description ?? '')
      setError(null)
      setEditing(true)
    },
    [focus],
  )

  const save = useCallback(
    async function save() {
      setSaving(true)
      setError(null)
      try {
        // Update title first, then description — both refresh the
        // updated_at server-side, fine for a single user.
        if (draftTitle !== (focus?.title ?? '')) {
          await onUpdate('current_focus.title', draftTitle)
        }
        if (draftDescription !== (focus?.description ?? '')) {
          await onUpdate('current_focus.description', draftDescription)
        }
        setEditing(false)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setSaving(false)
      }
    },
    [draftDescription, draftTitle, focus, onUpdate],
  )

  return (
    <CardShell
      icon={<HugeiconsIcon icon={FlashIcon} size={16} strokeWidth={1.5} />}
      title="Current focus"
      hint={focus?.updated_at ? `updated ${focus.updated_at}` : undefined}
      actions={
        editing ? null : (
          <button
            type="button"
            onClick={beginEdit}
            className="rounded p-1 text-[var(--theme-muted)] hover:bg-[var(--theme-card2)] hover:text-[var(--theme-text)]"
            aria-label="Edit current focus"
          >
            <HugeiconsIcon
              icon={PencilEdit02Icon}
              size={14}
              strokeWidth={1.5}
            />
          </button>
        )
      }
    >
      {editing ? (
        <div className="space-y-2">
          <input
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder="Short title"
            className="w-full rounded-md border border-[var(--theme-border)] bg-[var(--theme-bg)] px-2 py-1.5 text-sm text-[var(--theme-text)] focus:border-teal-500/60 focus:outline-none"
            disabled={saving}
          />
          <textarea
            value={draftDescription}
            onChange={(e) => setDraftDescription(e.target.value)}
            placeholder="What you're working on right now"
            rows={3}
            className="w-full resize-none rounded-md border border-[var(--theme-border)] bg-[var(--theme-bg)] px-2 py-1.5 text-sm text-[var(--theme-text)] focus:border-teal-500/60 focus:outline-none"
            disabled={saving}
          />
          {error ? (
            <div className="text-[11px] text-rose-400">{error}</div>
          ) : null}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="default"
              onClick={() => void save()}
              disabled={saving}
            >
              <HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={1.5} />
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : focus?.title || focus?.description ? (
        <div className="space-y-1.5">
          {focus?.title ? (
            <div className="text-sm font-medium text-[var(--theme-text)]">
              {focus.title}
            </div>
          ) : null}
          {focus?.description ? (
            <p className="text-xs leading-relaxed text-[var(--theme-muted)]">
              {focus.description}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="text-xs text-[var(--theme-muted)]">
          No focus set. Click the pencil to write what you’re working on.
        </div>
      )}
    </CardShell>
  )
}

function BrainCard({ models }: { models: Array<ModelEntry> | null }) {
  return (
    <CardShell
      icon={<HugeiconsIcon icon={BrainIcon} size={16} strokeWidth={1.5} />}
      title="Brain — models in use"
      hint="primary → fallback"
    >
      {models === null ? (
        <SkeletonRows />
      ) : (
        <ul className="space-y-2">
          {models.map((m) => (
            <li
              key={m.id}
              className="rounded-md border border-[var(--theme-border)] bg-[var(--theme-bg)] px-3 py-2"
            >
              <div className="flex items-center justify-between gap-2 text-[13px] text-[var(--theme-text)]">
                <span className="font-medium">{m.capability}</span>
                <ChainView primary={m.primary} fallback={m.fallback} />
              </div>
              {m.notes ? (
                <div className="mt-1 text-[11px] text-[var(--theme-muted)]">
                  {m.notes}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </CardShell>
  )
}

function ChainView({
  primary,
  fallback,
}: {
  primary: ModelEntry['primary']
  fallback?: ModelEntry['fallback']
}) {
  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      <ProviderPill
        provider={primary.provider}
        model={primary.model}
        ok={primary.reachable}
        emphasis="primary"
      />
      {fallback ? (
        <>
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={12}
            strokeWidth={1.5}
            className="text-[var(--theme-muted)]"
          />
          <ProviderPill
            provider={fallback.provider}
            model={fallback.model}
            ok={fallback.reachable}
            emphasis="fallback"
          />
        </>
      ) : null}
    </div>
  )
}

function ProviderPill({
  provider,
  model,
  ok,
  emphasis,
}: {
  provider: string
  model: string
  ok: boolean
  emphasis: 'primary' | 'fallback'
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 ring-1',
        emphasis === 'primary'
          ? 'bg-teal-500/10 text-teal-200 ring-teal-500/30'
          : 'bg-zinc-500/10 text-zinc-300 ring-zinc-500/30',
      )}
      title={`${provider} · ${model}`}
    >
      <StatusDot status={ok ? 'reachable' : 'unreachable'} />
      <span className="font-medium">{provider}</span>
      <span className="text-[10px] opacity-70">{model}</span>
    </span>
  )
}

function BodyCard({ services }: { services: Array<ServiceStatus> | null }) {
  return (
    <CardShell
      icon={<HugeiconsIcon icon={CubeIcon} size={16} strokeWidth={1.5} />}
      title="Body — running services"
    >
      {services === null ? (
        <SkeletonRows />
      ) : (
        <ul className="space-y-1.5 text-[13px]">
          {services.map((s) => (
            <li
              key={s.id}
              className="flex items-center justify-between gap-3 rounded-md border border-transparent px-2 py-1.5 hover:border-[var(--theme-border)]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <StatusDot status={s.status} />
                <span className="truncate font-medium text-[var(--theme-text)]">
                  {s.label}
                </span>
                {s.port ? (
                  <span className="text-[11px] text-[var(--theme-muted)]">
                    :{s.port}
                  </span>
                ) : null}
              </div>
              <span className="truncate text-[11px] text-[var(--theme-muted)]">
                {s.detail}
              </span>
            </li>
          ))}
        </ul>
      )}
    </CardShell>
  )
}

function ActiveCard({
  tmux,
  cron,
}: {
  tmux: SystemOverview['active']['tmuxSessions'] | null
  cron: SystemOverview['active']['cronUpcoming'] | null
}) {
  return (
    <CardShell
      icon={<HugeiconsIcon icon={ClockIcon} size={16} strokeWidth={1.5} />}
      title="Active right now"
    >
      <div className="space-y-3">
        <div>
          <div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--theme-muted)]">
            Terminal sessions
          </div>
          {tmux === null ? (
            <SkeletonRows count={1} />
          ) : tmux.length === 0 ? (
            <div className="text-xs text-[var(--theme-muted)]">
              No active sessions.
            </div>
          ) : (
            <ul className="space-y-1 text-[13px]">
              {tmux.map((s) => (
                <li
                  key={s.name}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="truncate font-mono text-[12px] text-[var(--theme-text)]">
                    {s.name}
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--theme-muted)]">
                    {s.attached ? '· attached' : '· detached'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--theme-muted)]">
            Upcoming cron
          </div>
          {cron === null ? (
            <SkeletonRows count={1} />
          ) : cron.length === 0 ? (
            <div className="text-xs text-[var(--theme-muted)]">
              No cron jobs configured.
            </div>
          ) : (
            <ul className="space-y-1 text-[13px]">
              {cron.map((c, i) => (
                <li
                  key={`${c.name}-${i}`}
                  className="flex items-start justify-between gap-2"
                >
                  <span className="truncate text-[var(--theme-text)]">
                    {c.name}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-[var(--theme-muted)]">
                    {c.expression}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </CardShell>
  )
}

function QuotasCard({ quotas }: { quotas: SystemOverview['quotas'] | null }) {
  if (quotas === null) {
    return (
      <CardShell
        icon={<HugeiconsIcon icon={ClockIcon} size={16} strokeWidth={1.5} />}
        title="Limits & quotas"
      >
        <SkeletonRows />
      </CardShell>
    )
  }
  const ramPct =
    quotas.ram.totalGb > 0
      ? Math.round((quotas.ram.usedGb / quotas.ram.totalGb) * 100)
      : 0
  const dayHint =
    quotas.xiaomiDaysLeft <= 0
      ? 'expired'
      : quotas.xiaomiDaysLeft === 1
        ? '1 day left'
        : `${quotas.xiaomiDaysLeft} days left`
  const dayTone =
    quotas.xiaomiDaysLeft <= 7
      ? 'text-rose-300'
      : quotas.xiaomiDaysLeft <= 21
        ? 'text-amber-300'
        : 'text-[var(--theme-muted)]'

  return (
    <CardShell
      icon={<HugeiconsIcon icon={ClockIcon} size={16} strokeWidth={1.5} />}
      title="Limits & quotas"
    >
      <div className="space-y-3 text-[13px]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-medium text-[var(--theme-text)]">
              Xiaomi Token Plan
            </div>
            <div className="text-[11px] text-[var(--theme-muted)]">
              window ends {quotas.xiaomiWindowEndsOn}
            </div>
          </div>
          <span className={cn('text-xs font-medium', dayTone)}>{dayHint}</span>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="text-[var(--theme-muted)]">RAM</span>
            <span className="text-[var(--theme-muted)]">
              {quotas.ram.usedGb} / {quotas.ram.totalGb} GB ·{' '}
              {quotas.ram.reclaimableGb} GB reclaimable
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--theme-card2)]">
            <div
              className={cn(
                'h-full rounded-full',
                ramPct >= 85
                  ? 'bg-rose-500'
                  : ramPct >= 70
                    ? 'bg-amber-400'
                    : 'bg-emerald-400',
              )}
              style={{ width: `${Math.min(100, ramPct)}%` }}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--theme-muted)]">
          {quotas.storage.skillCount !== null ? (
            <span>{quotas.storage.skillCount} skills installed</span>
          ) : null}
          {quotas.storage.stateDbBytes !== null ? (
            <span>
              state.db {(quotas.storage.stateDbBytes / 1024 / 1024).toFixed(1)}{' '}
              MB
            </span>
          ) : null}
        </div>
      </div>
    </CardShell>
  )
}

function IdentityPlaceholderCard({
  identity,
}: {
  identity: HubConfig['identity']
}) {
  return (
    <CardShell
      icon={
        <HugeiconsIcon icon={LinkSquare02Icon} size={16} strokeWidth={1.5} />
      }
      title="Identity & links"
      hint="edit ~/.hermes/hub.yaml"
    >
      {identity?.display_name || identity?.bio ? (
        <div className="mb-2">
          {identity?.display_name ? (
            <div className="text-sm font-medium text-[var(--theme-text)]">
              {identity.display_name}
            </div>
          ) : null}
          {identity?.bio ? (
            <div className="text-[11px] text-[var(--theme-muted)]">
              {identity.bio}
            </div>
          ) : null}
        </div>
      ) : null}
      {!identity?.links || identity.links.length === 0 ? (
        <div className="text-xs text-[var(--theme-muted)]">
          No links yet. Add to <code>identity.links</code> in hub.yaml.
        </div>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {identity.links.map((l, i) => (
            <li key={`${l.url}-${i}`}>
              <a
                href={l.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full bg-[var(--theme-card2)] px-2.5 py-1 text-[11px] text-[var(--theme-text)] hover:bg-[var(--theme-card)] hover:underline"
              >
                <HugeiconsIcon
                  icon={LinkSquare02Icon}
                  size={11}
                  strokeWidth={1.5}
                />
                {l.label || l.url}
              </a>
            </li>
          ))}
        </ul>
      )}
    </CardShell>
  )
}

function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <ul className="space-y-2">
      {Array.from({ length: count }).map((_, i) => (
        <li
          key={i}
          className="h-7 animate-pulse rounded bg-[var(--theme-card2)]"
        />
      ))}
    </ul>
  )
}
