/**
 * /me — Vow's personal information hub. Distinct from /hub: this page
 * is about *him*, not the Hermes infrastructure. Bento-grid layout,
 * warm amber/rose palette, full inline edit on every widget, and an
 * AI side panel that can read the hub.yaml context to help him think
 * about what's there.
 *
 * Storage is shared with /hub (~/.hermes/hub.yaml) so updates here
 * propagate to the Brain/system dashboard and vice versa. Each list
 * widget POSTs the entire array on every save — single user, no race
 * concerns, simpler state machine.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  BubbleChatIcon,
  Building01Icon,
  Calendar03Icon,
  Cancel01Icon,
  CommandLineIcon,
  CreditCardIcon,
  Delete02Icon,
  ImageAdd01Icon,
  LinkSquare02Icon,
  MagicWand01Icon,
  PencilEdit02Icon,
  Tick02Icon,
  UserIcon,
} from '@hugeicons/core-free-icons'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { MeCompanionPanel } from '@/screens/me/me-companion-panel'
import {
  DecorationLayer,
  type Decoration,
} from '@/screens/me/decoration-layer'

type CoverProps = {
  cover?: string
  onPickCover?: (file: File) => Promise<void>
  onClearCover?: () => Promise<void>
}

type LinkRow = { label: string; url: string; icon: string }
type ToolRow = { name: string; category: string; note: string }
type WorkRow = { name: string; description: string; status: string }
type CommunityRow = { name: string; role: string; url: string }
type SubscriptionRow = { name: string; cost: string; renews: string }
type EventRow = {
  date: string
  time: string
  title: string
  description: string
}

type HubConfig = {
  current_focus?: { title?: string; description?: string; updated_at?: string }
  identity?: {
    display_name?: string
    bio?: string
    avatar_url?: string
    status?: string
    links?: Array<{ label?: string; url?: string; icon?: string }>
  }
  tools?: Array<{ name?: string; category?: string; note?: string }>
  work_categories?: Array<{
    name?: string
    description?: string
    status?: string
  }>
  communities?: Array<{ name?: string; role?: string; url?: string }>
  goals?: { this_week?: Array<string>; long_term?: Array<string> }
  subscriptions?: Array<{ name?: string; cost?: string; renews?: string }>
  events?: Array<{
    date?: string
    time?: string
    title?: string
    description?: string
  }>
  banner_image_url?: string
  widget_covers?: Record<string, string>
  decorations?: Array<Partial<Decoration>>
}

const REFRESH_INTERVAL_MS = 30_000

export function MeScreen() {
  const [config, setConfig] = useState<HubConfig | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [companionOpen, setCompanionOpen] = useState(false)
  const [decorateMode, setDecorateMode] = useState(false)

  const fetchConfig = useCallback(async function fetchConfig() {
    try {
      const res = await fetch('/api/hub-config', {
        credentials: 'same-origin',
      })
      if (!res.ok) throw new Error(`hub-config ${res.status}`)
      setConfig((await res.json()) as HubConfig)
      setLoadError(null)
    } catch (err) {
      setLoadError((err as Error).message)
    }
  }, [])

  useEffect(
    function pollWhileVisible() {
      void fetchConfig()
      const handle = window.setInterval(function tick() {
        if (document.visibilityState === 'visible') void fetchConfig()
      }, REFRESH_INTERVAL_MS)
      return function cleanup() {
        window.clearInterval(handle)
      }
    },
    [fetchConfig],
  )

  const updateField = useCallback(
    async function updateField(path: string, value: unknown) {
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
      setConfig((await res.json()) as HubConfig)
    },
    [],
  )

  /** Upload a File and set the resulting URL at `path` (banner / cover). */
  const uploadImageToField = useCallback(
    async function uploadImageToField(path: string, file: File) {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/hub-image-upload', {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      })
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        url?: string
        error?: string
      }
      if (!res.ok || !body.ok || !body.url) {
        throw new Error(body.error ?? `upload ${res.status}`)
      }
      await updateField(path, body.url)
    },
    [updateField],
  )

  const identity = config?.identity ?? {}
  const tools = config?.tools ?? []
  const workCategories = config?.work_categories ?? []
  const communities = config?.communities ?? []
  const goals = config?.goals ?? {}
  const subscriptions = config?.subscriptions ?? []
  const events = config?.events ?? []
  const links = identity.links ?? []
  const banner = config?.banner_image_url ?? ''
  const widgetCovers = config?.widget_covers ?? {}

  /**
   * Normalize the raw yaml decorations into a fully-defaulted shape the
   * DecorationLayer can render — older entries written by hand might be
   * missing the numeric fields, and we don't want those crashing the
   * absolute-positioning math.
   */
  const decorations = useMemo<Array<Decoration>>(
    function normalizeDecorations() {
      const raw = config?.decorations ?? []
      return raw
        .filter((d) => typeof d.image_url === 'string' && d.image_url.length > 0)
        .map((d, i) => ({
          id: d.id || `legacy-${i}`,
          image_url: d.image_url ?? '',
          x: typeof d.x === 'number' ? d.x : 0,
          y: typeof d.y === 'number' ? d.y : 0,
          width: typeof d.width === 'number' ? d.width : 160,
          rotation: typeof d.rotation === 'number' ? d.rotation : 0,
          z: typeof d.z === 'number' ? d.z : 0,
        }))
    },
    [config?.decorations],
  )

  const saveDecorations = useCallback(
    function saveDecorations(next: Array<Decoration>) {
      void updateField('decorations', next)
    },
    [updateField],
  )

  const coverPropsFor = useCallback(
    function coverPropsFor(id: string): CoverProps {
      return {
        cover: widgetCovers[id] || undefined,
        onPickCover: (file) =>
          uploadImageToField(`widget_covers.${id}`, file),
        onClearCover: () => updateField(`widget_covers.${id}`, ''),
      }
    },
    [updateField, uploadImageToField, widgetCovers],
  )

  return (
    <div
      className="relative min-h-full overflow-y-auto"
      style={{
        // Chinese-New-Year palette: deep crimson base with rich gold + red
        // glows. Kept dark enough that the warm cream/gold text on widgets
        // stays high-contrast.
        background:
          'radial-gradient(1100px 700px at 12% -10%, rgba(212, 175, 55, 0.20), transparent 60%), radial-gradient(900px 600px at 100% 0%, rgba(190, 18, 60, 0.22), transparent 55%), radial-gradient(800px 500px at 50% 110%, rgba(220, 38, 38, 0.14), transparent 60%), linear-gradient(180deg, #1c0508 0%, #0a0204 100%)',
        color: '#f8e3a8',
      }}
    >
      <div
        className={cn(
          'mx-auto flex max-w-[1280px] gap-6 px-5 py-7 transition-all duration-300 sm:px-8 sm:py-10',
          companionOpen ? 'pr-[420px] xl:pr-[440px]' : '',
        )}
      >
        <div className="relative flex-1 space-y-6">
          <BannerStrip
            url={banner}
            onPick={(file) => uploadImageToField('banner_image_url', file)}
            onClear={() => updateField('banner_image_url', '')}
          />
          <header className="relative z-30 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                {identity.display_name?.trim() || 'You'}
              </h1>
              <p className="text-xs text-amber-100/60">
                Personal hub — everything you run, build, and aim at, in one
                glance. Edit anything by clicking the pencil.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDecorateMode((v) => !v)}
                className={cn(
                  'border border-amber-500/30 text-amber-100 hover:bg-amber-500/10',
                  decorateMode && 'bg-amber-500/15',
                )}
              >
                <HugeiconsIcon
                  icon={MagicWand01Icon}
                  size={14}
                  strokeWidth={1.5}
                />
                {decorateMode ? 'Exit decorate' : 'Decorate'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setCompanionOpen((v) => !v)}
                className={cn(
                  'border border-amber-500/30 text-amber-100 hover:bg-amber-500/10',
                  companionOpen && 'bg-amber-500/15',
                )}
              >
                <HugeiconsIcon
                  icon={BubbleChatIcon}
                  size={14}
                  strokeWidth={1.5}
                />
                {companionOpen ? 'Hide companion' : 'Chat about this hub'}
              </Button>
            </div>
          </header>

          {loadError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              Couldn’t load hub: {loadError}
            </div>
          ) : null}

          {/* Bento grid: profile spans 2, others wrap. */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <ProfileCard
              identity={identity}
              focus={config?.current_focus}
              onUpdate={updateField}
              className="lg:col-span-2"
              {...coverPropsFor('profile')}
            />
            <LinksCard
              links={links}
              onUpdate={(rows) =>
                updateField(
                  'identity.links',
                  rows.map(rowNoEmpty) as Array<LinkRow>,
                )
              }
              {...coverPropsFor('links')}
            />
            <WorkCategoriesCard
              rows={workCategories}
              onUpdate={(rows) => updateField('work_categories', rows)}
              className="lg:col-span-2"
              {...coverPropsFor('work_categories')}
            />
            <GoalsCard
              thisWeek={goals.this_week ?? []}
              longTerm={goals.long_term ?? []}
              onUpdate={updateField}
              {...coverPropsFor('goals')}
            />
            <ToolsCard
              rows={tools}
              onUpdate={(rows) => updateField('tools', rows)}
              className="lg:col-span-3"
              {...coverPropsFor('tools')}
            />
            <CommunitiesCard
              rows={communities}
              onUpdate={(rows) => updateField('communities', rows)}
              className="lg:col-span-2"
              {...coverPropsFor('communities')}
            />
            <SubscriptionsCard
              rows={subscriptions}
              onUpdate={(rows) => updateField('subscriptions', rows)}
              {...coverPropsFor('subscriptions')}
            />
            <ScheduleCard
              rows={events}
              onUpdate={(rows) => updateField('events', rows)}
              className="lg:col-span-3"
              {...coverPropsFor('schedule')}
            />
          </div>

          <DecorationLayer
            decorations={decorations}
            editMode={decorateMode}
            onChange={saveDecorations}
            onExitEditMode={() => setDecorateMode(false)}
          />
        </div>
      </div>

      {companionOpen ? (
        <div className="fixed inset-y-0 right-0 z-30 w-[420px] max-w-[100vw] border-l border-amber-500/15 bg-[#160d09]/95 shadow-2xl backdrop-blur xl:w-[440px]">
          <MeCompanionPanel
            config={config}
            onClose={() => setCompanionOpen(false)}
            onApplyEdit={updateField}
          />
        </div>
      ) : null}
    </div>
  )
}

// ── card shell shared by every widget ──────────────────────────────

function rowNoEmpty<T extends Record<string, string>>(row: T): T {
  // collapse undefined → empty string so yaml round-trip stays clean
  const out = {} as Record<string, string>
  for (const key of Object.keys(row)) {
    out[key] = (row[key] ?? '').toString()
  }
  return out as T
}

function BannerStrip({
  url,
  onPick,
  onClear,
}: {
  url: string
  onPick: (file: File) => Promise<void>
  onClear: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  if (!url) {
    return (
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className="flex h-14 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-amber-500/25 bg-amber-500/[0.03] text-[12px] text-amber-100/40 hover:border-amber-400/50 hover:bg-amber-500/[0.06] hover:text-amber-100 disabled:opacity-50"
      >
        <HugeiconsIcon icon={ImageAdd01Icon} size={14} strokeWidth={1.5} />
        {busy ? 'Uploading…' : 'Add a banner image to set the mood'}
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            setBusy(true)
            try {
              await onPick(file)
            } finally {
              setBusy(false)
            }
          }}
        />
      </button>
    )
  }

  return (
    <div
      className="group relative h-40 w-full overflow-hidden rounded-2xl ring-1 ring-amber-500/15"
      style={{
        backgroundImage: `linear-gradient(180deg, transparent 60%, rgba(15, 10, 8, 0.7) 100%), url("${url}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="rounded-md bg-black/60 p-1.5 text-amber-100/80 hover:bg-black/80 hover:text-amber-100"
          aria-label="Replace banner"
          title={busy ? 'Uploading…' : 'Replace banner'}
        >
          <HugeiconsIcon icon={ImageAdd01Icon} size={14} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          onClick={() => void onClear()}
          className="rounded-md bg-black/60 p-1.5 text-amber-100/80 hover:bg-black/80 hover:text-rose-300"
          aria-label="Remove banner"
          title="Remove banner"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.5} />
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            setBusy(true)
            try {
              await onPick(file)
            } finally {
              setBusy(false)
            }
          }}
        />
      </div>
    </div>
  )
}

function CardShell({
  title,
  hint,
  icon,
  actions,
  cover,
  onPickCover,
  onClearCover,
  className,
  children,
}: {
  title: string
  hint?: string
  icon?: React.ReactNode
  actions?: React.ReactNode
  /** Optional cover image URL — renders an 80px strip at the top. */
  cover?: string
  /** Called with the chosen file when the user picks a new cover. */
  onPickCover?: (file: File) => Promise<void>
  /** Called to clear the existing cover. */
  onClearCover?: () => Promise<void>
  className?: string
  children: React.ReactNode
}) {
  return (
    <section
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-2xl border border-amber-500/15 shadow-lg shadow-black/40 backdrop-blur',
        className,
      )}
      style={{ background: 'rgba(255, 240, 220, 0.04)' }}
    >
      {cover ? (
        <div
          className="group relative h-20 w-full overflow-hidden"
          style={{
            backgroundImage: `linear-gradient(180deg, transparent 0%, rgba(15, 10, 8, 0.6) 100%), url("${cover}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        >
          {onPickCover || onClearCover ? (
            <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
              {onPickCover ? (
                <CoverPickerButton onPick={onPickCover} />
              ) : null}
              {onClearCover ? (
                <button
                  type="button"
                  onClick={() => void onClearCover()}
                  className="rounded-md bg-black/60 p-1 text-amber-100/80 hover:bg-black/80 hover:text-rose-300"
                  aria-label="Remove cover"
                  title="Remove cover"
                >
                  <HugeiconsIcon
                    icon={Cancel01Icon}
                    size={12}
                    strokeWidth={1.5}
                  />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-1 flex-col p-5">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center gap-2 text-amber-200/80">
              {icon}
              <h2 className="text-[13px] font-semibold uppercase tracking-[0.16em]">
                {title}
              </h2>
            </div>
            {hint ? (
              <span className="text-[11px] text-amber-100/40">{hint}</span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            {!cover && onPickCover ? (
              <CoverPickerButton onPick={onPickCover} subtle />
            ) : null}
            {actions}
          </div>
        </header>
        <div className="flex-1">{children}</div>
      </div>
    </section>
  )
}

function CoverPickerButton({
  onPick,
  subtle = false,
}: {
  onPick: (file: File) => Promise<void>
  subtle?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={busy}
        className={cn(
          'rounded-md p-1.5 transition-colors',
          subtle
            ? 'text-amber-100/40 hover:bg-amber-500/10 hover:text-amber-100'
            : 'bg-black/60 text-amber-100/80 hover:bg-black/80 hover:text-amber-100',
        )}
        aria-label="Set cover image"
        title={busy ? 'Uploading…' : 'Set cover image'}
      >
        <HugeiconsIcon icon={ImageAdd01Icon} size={subtle ? 14 : 12} strokeWidth={1.5} />
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setBusy(true)
          try {
            await onPick(file)
          } finally {
            setBusy(false)
          }
        }}
      />
    </>
  )
}

function PencilButton({
  onClick,
  label = 'Edit',
}: {
  onClick: () => void
  label?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md p-1.5 text-amber-100/50 hover:bg-amber-500/10 hover:text-amber-100"
      aria-label={label}
      title={label}
    >
      <HugeiconsIcon icon={PencilEdit02Icon} size={14} strokeWidth={1.5} />
    </button>
  )
}

function inputClass() {
  return 'w-full rounded-md border border-amber-500/20 bg-black/30 px-2.5 py-1.5 text-[13px] text-amber-50 placeholder:text-amber-100/30 focus:border-amber-400/60 focus:outline-none'
}

// ── widgets ────────────────────────────────────────────────────────

function ProfileCard({
  identity,
  focus,
  onUpdate,
  className,
  cover,
  onPickCover,
  onClearCover,
}: {
  identity: HubConfig['identity']
  focus: HubConfig['current_focus']
  onUpdate: (path: string, value: unknown) => Promise<void>
  className?: string
} & CoverProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({
    display_name: '',
    bio: '',
    avatar_url: '',
    status: '',
    focus_title: '',
  })
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const begin = () => {
    setDraft({
      display_name: identity?.display_name ?? '',
      bio: identity?.bio ?? '',
      avatar_url: identity?.avatar_url ?? '',
      status: identity?.status ?? '',
      focus_title: focus?.title ?? '',
    })
    setError(null)
    setEditing(true)
  }

  const onPickFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(null)
    setUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/hub-image-upload', {
        method: 'POST',
        credentials: 'same-origin',
        body: form,
      })
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        url?: string
        error?: string
      }
      if (!res.ok || !body.ok || !body.url) {
        throw new Error(body.error ?? `upload ${res.status}`)
      }
      setDraft((d) => ({ ...d, avatar_url: body.url ?? '' }))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setUploading(false)
    }
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const updates: Array<[string, string]> = [
        ['identity.display_name', draft.display_name],
        ['identity.bio', draft.bio],
        ['identity.avatar_url', draft.avatar_url],
        ['identity.status', draft.status],
        ['current_focus.title', draft.focus_title],
      ]
      for (const [path, value] of updates) {
        await onUpdate(path, value)
      }
      setEditing(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <CardShell
      title="Profile"
      icon={<HugeiconsIcon icon={UserIcon} size={14} strokeWidth={1.5} />}
      actions={!editing && <PencilButton onClick={begin} />}
      className={className}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    >
      {editing ? (
        <div className="space-y-2.5">
          <input
            value={draft.display_name}
            placeholder="Display name"
            onChange={(e) =>
              setDraft({ ...draft, display_name: e.target.value })
            }
            className={inputClass()}
            disabled={saving}
          />
          <input
            value={draft.bio}
            placeholder="Short bio"
            onChange={(e) => setDraft({ ...draft, bio: e.target.value })}
            className={inputClass()}
            disabled={saving}
          />
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              {draft.avatar_url ? (
                <img
                  src={draft.avatar_url}
                  alt=""
                  className="size-12 shrink-0 rounded-full object-cover ring-2 ring-amber-400/30"
                  onError={(e) => {
                    ;(e.currentTarget as HTMLImageElement).style.opacity =
                      '0.3'
                  }}
                />
              ) : (
                <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-200">
                  <HugeiconsIcon
                    icon={UserIcon}
                    size={20}
                    strokeWidth={1.5}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={saving || uploading}
                className="rounded-md border border-amber-500/30 px-3 py-1.5 text-[12px] text-amber-100 hover:bg-amber-500/10 disabled:opacity-40"
              >
                {uploading ? 'Uploading…' : 'Upload photo'}
              </button>
              {draft.avatar_url ? (
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, avatar_url: '' })}
                  disabled={saving || uploading}
                  className="text-[11px] text-amber-100/40 hover:text-rose-300"
                >
                  Remove
                </button>
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={onPickFile}
                className="hidden"
              />
            </div>
            <input
              value={draft.avatar_url}
              placeholder="…or paste a URL"
              onChange={(e) =>
                setDraft({ ...draft, avatar_url: e.target.value })
              }
              className={inputClass()}
              disabled={saving || uploading}
            />
          </div>
          <input
            value={draft.status}
            placeholder="Status pill, e.g. ‘deep work · Q2 launch prep’"
            onChange={(e) => setDraft({ ...draft, status: e.target.value })}
            className={inputClass()}
            disabled={saving}
          />
          <input
            value={draft.focus_title}
            placeholder="What you're focused on right now"
            onChange={(e) =>
              setDraft({ ...draft, focus_title: e.target.value })
            }
            className={inputClass()}
            disabled={saving}
          />
          {error ? (
            <div className="text-[11px] text-rose-300">{error}</div>
          ) : null}
          <div className="flex gap-2 pt-1">
            <Button size="sm" onClick={() => void save()} disabled={saving}>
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
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          {identity?.avatar_url ? (
            <img
              src={identity.avatar_url}
              alt={identity.display_name ?? ''}
              className="size-20 shrink-0 rounded-full object-cover ring-2 ring-amber-400/30"
              onError={(e) => {
                ;(e.currentTarget as HTMLImageElement).style.display = 'none'
              }}
            />
          ) : (
            <div className="flex size-20 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-200">
              <HugeiconsIcon icon={UserIcon} size={28} strokeWidth={1.5} />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            {identity?.bio ? (
              <p className="text-sm leading-relaxed text-amber-50/90">
                {identity.bio}
              </p>
            ) : (
              <p className="text-sm italic text-amber-100/40">
                Click the pencil to add a bio.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {identity?.status ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />
                  {identity.status}
                </span>
              ) : null}
              {focus?.title ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-[11px] font-medium text-amber-200 ring-1 ring-amber-500/30">
                  Focus · {focus.title}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </CardShell>
  )
}

function LinksCard({
  links,
  onUpdate,
  cover,
  onPickCover,
  onClearCover,
}: {
  links: HubConfig extends { identity?: infer I }
    ? I extends { links?: infer L }
      ? L extends Array<infer Item>
        ? Array<Item>
        : Array<{ label?: string; url?: string; icon?: string }>
      : Array<{ label?: string; url?: string; icon?: string }>
    : Array<{ label?: string; url?: string; icon?: string }>
  onUpdate: (
    rows: Array<{ label: string; url: string; icon: string }>,
  ) => Promise<void>
} & CoverProps) {
  return (
    <ListEditorCard<{ label: string; url: string; icon: string }>
      title="Identity & links"
      icon={
        <HugeiconsIcon icon={LinkSquare02Icon} size={14} strokeWidth={1.5} />
      }
      hint="X, Telegram, Line, LinkedIn, Facebook, GitHub…"
      rows={(links ?? []).map((l) => ({
        label: (l as { label?: string }).label ?? '',
        url: (l as { url?: string }).url ?? '',
        icon: (l as { icon?: string }).icon ?? '',
      }))}
      empty="No links yet — add your X, Telegram, GitHub, etc."
      newRow={() => ({ label: '', url: '', icon: '' })}
      fields={[
        { key: 'label', placeholder: 'Label, e.g. "X (Evan)"' },
        { key: 'url', placeholder: 'https://…' },
      ]}
      renderDisplay={(rows) => (
        <ul className="flex flex-wrap gap-2">
          {rows.map((r, i) => (
            <li key={`${r.url}-${i}`}>
              <a
                href={r.url || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-3 py-1 text-[12px] text-amber-100 ring-1 ring-amber-500/25 hover:bg-amber-500/20"
              >
                <HugeiconsIcon
                  icon={LinkSquare02Icon}
                  size={11}
                  strokeWidth={1.5}
                />
                {r.label || r.url}
              </a>
            </li>
          ))}
        </ul>
      )}
      onUpdate={onUpdate}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    />
  )
}

function ToolsCard({
  rows,
  onUpdate,
  className,
  cover,
  onPickCover,
  onClearCover,
}: {
  rows: HubConfig['tools']
  onUpdate: (rows: Array<ToolRow>) => Promise<void>
  className?: string
} & CoverProps) {
  return (
    <ListEditorCard<ToolRow>
      title="Tools I use"
      icon={
        <HugeiconsIcon icon={CommandLineIcon} size={14} strokeWidth={1.5} />
      }
      hint="Categorize anything you reach for — Linear, Notion, Cloudflare, …"
      rows={(rows ?? []).map((r) => ({
        name: r.name ?? '',
        category: r.category ?? '',
        note: r.note ?? '',
      }))}
      empty="No tools yet — add what you actually use day-to-day."
      newRow={() => ({ name: '', category: '', note: '' })}
      fields={[
        { key: 'name', placeholder: 'Tool name' },
        { key: 'category', placeholder: 'Category, e.g. "Project tracking"' },
        { key: 'note', placeholder: 'Optional note' },
      ]}
      renderDisplay={(rows) => {
        const groups = new Map<string, Array<ToolRow>>()
        for (const r of rows) {
          const key = r.category || 'Uncategorized'
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key)!.push(r)
        }
        return (
          <div className="space-y-3">
            {Array.from(groups.entries()).map(([cat, list]) => (
              <div key={cat}>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-amber-100/40">
                  {cat}
                </div>
                <ul className="flex flex-wrap gap-2">
                  {list.map((r, i) => (
                    <li
                      key={`${r.name}-${i}`}
                      className="inline-flex items-center gap-1 rounded-md bg-black/30 px-2.5 py-1 text-[12px] text-amber-50 ring-1 ring-amber-500/15"
                      title={r.note}
                    >
                      {r.name}
                      {r.note ? (
                        <span className="text-amber-100/40">— {r.note}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )
      }}
      className={className}
      onUpdate={onUpdate}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    />
  )
}

function CommunitiesCard({
  rows,
  onUpdate,
  className,
  cover,
  onPickCover,
  onClearCover,
}: {
  rows: HubConfig['communities']
  onUpdate: (rows: Array<CommunityRow>) => Promise<void>
  className?: string
} & CoverProps) {
  return (
    <ListEditorCard<CommunityRow>
      title="Communities"
      icon={
        <HugeiconsIcon icon={Building01Icon} size={14} strokeWidth={1.5} />
      }
      hint="Groups you run, advise, or are core to"
      rows={(rows ?? []).map((r) => ({
        name: r.name ?? '',
        role: r.role ?? '',
        url: r.url ?? '',
      }))}
      empty="No communities yet — add ContributionDAO, Story Protocol, …"
      newRow={() => ({ name: '', role: '', url: '' })}
      fields={[
        { key: 'name', placeholder: 'Community name' },
        { key: 'role', placeholder: 'Your role, e.g. "Community Manager"' },
        { key: 'url', placeholder: 'Optional URL' },
      ]}
      renderDisplay={(rows) => (
        <ul className="grid gap-2.5 sm:grid-cols-2">
          {rows.map((r, i) => {
            const inner = (
              <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/15 bg-black/25 p-3 transition-colors hover:border-amber-400/30">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-200">
                  <HugeiconsIcon
                    icon={Building01Icon}
                    size={16}
                    strokeWidth={1.5}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-amber-50">
                    {r.name || '(unnamed)'}
                  </div>
                  {r.role ? (
                    <div className="text-[11px] text-amber-100/60">{r.role}</div>
                  ) : null}
                </div>
              </div>
            )
            return (
              <li key={`${r.name}-${i}`}>
                {r.url ? (
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block"
                  >
                    {inner}
                  </a>
                ) : (
                  inner
                )}
              </li>
            )
          })}
        </ul>
      )}
      className={className}
      onUpdate={onUpdate}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    />
  )
}

/**
 * Pull a per-month dollar figure out of a free-form cost string. Recognises
 * "$200/mo", "$200 / month", "200 USD per month", "$2400/year",
 * "free", and so on. Anything we can't parse contributes 0 — the user
 * can still write narrative cost like "Token Plan" without breaking
 * the burn pill.
 */
function parseMonthlyBurn(cost: string): number {
  const c = cost.trim().toLowerCase()
  if (!c || /(free|gratis|0)/.test(c) && !/\d/.test(c)) return 0
  const num = c.match(/(\d+(?:\.\d+)?)/)
  if (!num) return 0
  const value = Number(num[1])
  if (!Number.isFinite(value)) return 0
  if (/(year|yr|annual)/.test(c)) return value / 12
  if (/(week|wk)/.test(c)) return value * 4.345
  if (/(day|daily)/.test(c)) return value * 30
  // Default: assume monthly
  return value
}

function SubscriptionsCard({
  rows,
  onUpdate,
  cover,
  onPickCover,
  onClearCover,
}: {
  rows: HubConfig['subscriptions']
  onUpdate: (rows: Array<SubscriptionRow>) => Promise<void>
} & CoverProps) {
  const monthlyTotal = (rows ?? []).reduce(
    (sum, r) => sum + parseMonthlyBurn(r.cost ?? ''),
    0,
  )
  const formatted = monthlyTotal > 0 ? `$${monthlyTotal.toFixed(0)}/mo` : '—'
  return (
    <ListEditorCard<SubscriptionRow>
      title="Subscriptions"
      icon={
        <HugeiconsIcon icon={CreditCardIcon} size={14} strokeWidth={1.5} />
      }
      hint={
        rows && rows.length > 0
          ? `${rows.length} active · ~${formatted} burn`
          : undefined
      }
      rows={(rows ?? []).map((r) => ({
        name: r.name ?? '',
        cost: r.cost ?? '',
        renews: r.renews ?? '',
      }))}
      empty="No subscriptions yet — add Claude Max, MiniMax, hosting, …"
      newRow={() => ({ name: '', cost: '', renews: '' })}
      fields={[
        { key: 'name', placeholder: 'Service name' },
        { key: 'cost', placeholder: 'Cost, e.g. "$200/mo" or "$2400/year"' },
        { key: 'renews', placeholder: 'Renews / window, e.g. "2026-05-05"' },
      ]}
      renderDisplay={(rows) => (
        <ul className="space-y-1.5">
          {rows.map((r, i) => {
            const monthly = parseMonthlyBurn(r.cost)
            return (
              <li
                key={`${r.name}-${i}`}
                className="flex items-center justify-between gap-3 rounded-md bg-black/25 px-3 py-2 text-[13px]"
              >
                <div className="min-w-0">
                  <div className="font-medium text-amber-50">
                    {r.name || '(unnamed)'}
                  </div>
                  {r.renews ? (
                    <div className="text-[10px] text-amber-100/40">
                      renews {r.renews}
                    </div>
                  ) : null}
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-amber-100/80">{r.cost || '—'}</div>
                  {monthly > 0 && !/\/mo/.test(r.cost.toLowerCase()) ? (
                    <div className="text-[10px] text-amber-100/40 tabular-nums">
                      ≈ ${monthly.toFixed(0)}/mo
                    </div>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      onUpdate={onUpdate}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    />
  )
}

/**
 * Friendly relative-day label for an event date string.
 * Accepts ISO-ish "YYYY-MM-DD" or any Date-parseable form. Anything we
 * can't parse falls back to the raw string so the user still sees what
 * they typed instead of "Invalid Date".
 */
function relativeDayLabel(dateStr: string): {
  bucket: 'past' | 'today' | 'tomorrow' | 'soon' | 'later'
  label: string
} {
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) {
    return { bucket: 'later', label: dateStr || '—' }
  }
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const target = new Date(d)
  target.setHours(0, 0, 0, 0)
  const diffDays = Math.round(
    (target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
  )
  if (diffDays < 0)
    return {
      bucket: 'past',
      label: target.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      }),
    }
  if (diffDays === 0) return { bucket: 'today', label: 'Today' }
  if (diffDays === 1) return { bucket: 'tomorrow', label: 'Tomorrow' }
  if (diffDays <= 7) {
    return {
      bucket: 'soon',
      label: target.toLocaleDateString(undefined, { weekday: 'long' }),
    }
  }
  return {
    bucket: 'later',
    label: target.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year:
        target.getFullYear() === today.getFullYear() ? undefined : 'numeric',
    }),
  }
}

function ScheduleCard({
  rows,
  onUpdate,
  className,
  cover,
  onPickCover,
  onClearCover,
}: {
  rows: HubConfig['events']
  onUpdate: (rows: Array<EventRow>) => Promise<void>
  className?: string
} & CoverProps) {
  // Sort by date asc (events without a parseable date land at the end)
  const sorted = useMemo(() => {
    return [...(rows ?? [])]
      .map((r) => ({
        date: r.date ?? '',
        time: r.time ?? '',
        title: r.title ?? '',
        description: r.description ?? '',
      }))
      .sort((a, b) => {
        const ta = Date.parse(a.date)
        const tb = Date.parse(b.date)
        if (Number.isNaN(ta) && Number.isNaN(tb)) return 0
        if (Number.isNaN(ta)) return 1
        if (Number.isNaN(tb)) return -1
        return ta - tb
      })
  }, [rows])

  return (
    <ListEditorCard<EventRow>
      title="Schedule"
      icon={
        <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={1.5} />
      }
      hint="Manual events you want to remember — meetings, launches, deadlines"
      rows={sorted}
      empty="No events yet — add what's coming up this week or month."
      newRow={() => ({ date: '', time: '', title: '', description: '' })}
      fields={[
        { key: 'date', placeholder: 'Date (YYYY-MM-DD)' },
        { key: 'time', placeholder: 'Time (optional, e.g. 14:00)' },
        { key: 'title', placeholder: 'Title' },
        { key: 'description', placeholder: 'Description (optional)' },
      ]}
      renderDisplay={(rows) => {
        // Group by relative bucket for a quick agenda feel.
        const groups: Record<
          'past' | 'today' | 'tomorrow' | 'soon' | 'later',
          Array<EventRow & { dayLabel: string }>
        > = { past: [], today: [], tomorrow: [], soon: [], later: [] }
        for (const r of rows) {
          const { bucket, label } = relativeDayLabel(r.date)
          groups[bucket].push({ ...r, dayLabel: label })
        }
        const order: Array<keyof typeof groups> = [
          'today',
          'tomorrow',
          'soon',
          'later',
          'past',
        ]
        const HEADER_LABEL: Record<keyof typeof groups, string> = {
          today: 'Today',
          tomorrow: 'Tomorrow',
          soon: 'Next 7 days',
          later: 'Later',
          past: 'Past',
        }
        const HEADER_TONE: Record<keyof typeof groups, string> = {
          today: 'text-emerald-300',
          tomorrow: 'text-amber-300',
          soon: 'text-amber-100/80',
          later: 'text-amber-100/50',
          past: 'text-amber-100/30',
        }
        return (
          <div className="space-y-4">
            {order
              .filter((bucket) => groups[bucket].length > 0)
              .map((bucket) => (
                <div key={bucket}>
                  <div
                    className={cn(
                      'mb-1.5 text-[10px] font-semibold uppercase tracking-wider',
                      HEADER_TONE[bucket],
                    )}
                  >
                    {HEADER_LABEL[bucket]}
                  </div>
                  <ul className="space-y-1.5">
                    {groups[bucket].map((r, i) => (
                      <li
                        key={`${r.date}-${r.title}-${i}`}
                        className="flex items-start gap-3 rounded-md bg-black/25 px-3 py-2 text-[13px]"
                      >
                        <div className="w-20 shrink-0 text-[11px] tabular-nums text-amber-100/60">
                          <div>{r.dayLabel}</div>
                          {r.time ? (
                            <div className="text-amber-100/40">{r.time}</div>
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-amber-50">
                            {r.title || '(untitled)'}
                          </div>
                          {r.description ? (
                            <div className="text-[11px] text-amber-100/50">
                              {r.description}
                            </div>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        )
      }}
      className={className}
      onUpdate={onUpdate}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    />
  )
}

function WorkCategoriesCard({
  rows,
  onUpdate,
  className,
  cover,
  onPickCover,
  onClearCover,
}: {
  rows: HubConfig['work_categories']
  onUpdate: (rows: Array<WorkRow>) => Promise<void>
  className?: string
} & CoverProps) {
  return (
    <ListEditorCard<WorkRow>
      title="Work categories"
      icon={
        <HugeiconsIcon icon={CommandLineIcon} size={14} strokeWidth={1.5} />
      }
      hint="The lanes you spend time on, with what's currently happening in each"
      rows={(rows ?? []).map((r) => ({
        name: r.name ?? '',
        description: r.description ?? '',
        status: r.status ?? '',
      }))}
      empty="No work categories yet — add the lanes (e.g. ContributionDAO, Story Protocol, Hermes)."
      newRow={() => ({ name: '', description: '', status: '' })}
      fields={[
        { key: 'name', placeholder: 'Lane name' },
        { key: 'description', placeholder: 'What this lane is about' },
        { key: 'status', placeholder: 'Status: what’s happening now' },
      ]}
      renderDisplay={(rows) => (
        <ul className="grid gap-3 sm:grid-cols-2">
          {rows.map((r, i) => (
            <li
              key={`${r.name}-${i}`}
              className="rounded-xl border border-amber-500/15 bg-black/25 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-amber-100">
                  {r.name || '(unnamed)'}
                </span>
                {r.status ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-200 ring-1 ring-rose-500/30">
                    <span className="size-1 animate-pulse rounded-full bg-rose-400" />
                    {r.status}
                  </span>
                ) : null}
              </div>
              {r.description ? (
                <p className="mt-1 text-[12px] leading-relaxed text-amber-50/70">
                  {r.description}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      className={className}
      onUpdate={onUpdate}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    />
  )
}

function GoalsCard({
  thisWeek,
  longTerm,
  onUpdate,
  cover,
  onPickCover,
  onClearCover,
}: {
  thisWeek: Array<string>
  longTerm: Array<string>
  onUpdate: (path: string, value: unknown) => Promise<void>
} & CoverProps) {
  return (
    <CardShell
      title="Goals"
      hint="Short-term + long-term"
      icon={<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={1.5} />}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <StringListSubpanel
          label="This week"
          value={thisWeek}
          placeholder="Add a goal for this week"
          onSave={(next) => onUpdate('goals.this_week', next)}
        />
        <StringListSubpanel
          label="Long term"
          value={longTerm}
          placeholder="Add an ambition"
          onSave={(next) => onUpdate('goals.long_term', next)}
        />
      </div>
    </CardShell>
  )
}

function StringListSubpanel({
  label,
  value,
  placeholder,
  onSave,
}: {
  label: string
  value: Array<string>
  placeholder: string
  onSave: (next: Array<string>) => Promise<void>
}) {
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const add = async () => {
    const trimmed = draft.trim()
    if (!trimmed) return
    setSaving(true)
    setError(null)
    try {
      await onSave([...value, trimmed])
      setDraft('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async (idx: number) => {
    setSaving(true)
    setError(null)
    try {
      await onSave(value.filter((_, i) => i !== idx))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-amber-100/50">
        {label}
      </div>
      <ul className="space-y-1.5">
        {value.length === 0 ? (
          <li className="text-[12px] italic text-amber-100/30">
            Nothing yet.
          </li>
        ) : (
          value.map((item, i) => (
            <li
              key={`${item}-${i}`}
              className="group flex items-start justify-between gap-2 rounded-md bg-black/20 px-2.5 py-1.5 text-[13px] text-amber-50"
            >
              <span className="flex-1">{item}</span>
              <button
                type="button"
                onClick={() => void remove(i)}
                className="rounded p-0.5 text-amber-100/30 opacity-0 hover:bg-amber-500/15 hover:text-amber-100 group-hover:opacity-100"
                disabled={saving}
                aria-label="Remove"
              >
                <HugeiconsIcon
                  icon={Delete02Icon}
                  size={12}
                  strokeWidth={1.5}
                />
              </button>
            </li>
          ))
        )}
      </ul>
      <div className="mt-2 flex gap-1.5">
        <input
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void add()
            }
          }}
          className={inputClass()}
          disabled={saving}
        />
        <button
          type="button"
          onClick={() => void add()}
          disabled={saving || !draft.trim()}
          className="rounded-md bg-amber-500/15 px-2.5 text-amber-200 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-30"
          aria-label="Add"
        >
          <HugeiconsIcon icon={Add01Icon} size={14} strokeWidth={1.5} />
        </button>
      </div>
      {error ? (
        <div className="mt-1 text-[11px] text-rose-300">{error}</div>
      ) : null}
    </div>
  )
}

// Generic list editor — used by Links, Tools, WorkCategories.
type FieldDef<T> = { key: keyof T; placeholder: string }

function ListEditorCard<T extends Record<string, string>>({
  title,
  icon,
  hint,
  rows,
  empty,
  newRow,
  fields,
  renderDisplay,
  onUpdate,
  className,
  cover,
  onPickCover,
  onClearCover,
}: {
  title: string
  icon: React.ReactNode
  hint?: string
  rows: Array<T>
  empty: string
  newRow: () => T
  fields: Array<FieldDef<T>>
  renderDisplay: (rows: Array<T>) => React.ReactNode
  onUpdate: (rows: Array<T>) => Promise<void>
  className?: string
} & CoverProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Array<T>>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const begin = () => {
    setDraft(rows.length > 0 ? rows.map((r) => ({ ...r })) : [newRow()])
    setError(null)
    setEditing(true)
  }

  const updateCell = (idx: number, key: keyof T, value: string) => {
    setDraft((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [key]: value } : row)),
    )
  }

  const addRow = () => setDraft((prev) => [...prev, newRow()])
  const removeRow = (idx: number) =>
    setDraft((prev) => prev.filter((_, i) => i !== idx))

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      // Drop entirely-empty rows so the user doesn't accumulate noise.
      const clean = draft.filter((row) =>
        Object.values(row).some((v) => (v ?? '').toString().trim()),
      )
      await onUpdate(clean)
      setEditing(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <CardShell
      title={title}
      icon={icon}
      hint={hint}
      actions={!editing && <PencilButton onClick={begin} />}
      className={className}
      cover={cover}
      onPickCover={onPickCover}
      onClearCover={onClearCover}
    >
      {editing ? (
        <div className="space-y-2">
          {draft.map((row, idx) => (
            <div
              key={idx}
              className="flex flex-wrap gap-1.5 rounded-lg border border-amber-500/15 bg-black/25 p-2"
            >
              {fields.map((f) => (
                <input
                  key={String(f.key)}
                  value={(row[f.key] ?? '') as string}
                  placeholder={f.placeholder}
                  onChange={(e) => updateCell(idx, f.key, e.target.value)}
                  className={cn(inputClass(), 'flex-1 min-w-[140px]')}
                  disabled={saving}
                />
              ))}
              <button
                type="button"
                onClick={() => removeRow(idx)}
                className="rounded-md p-1.5 text-amber-100/40 hover:bg-rose-500/15 hover:text-rose-300"
                disabled={saving}
                aria-label="Remove row"
              >
                <HugeiconsIcon
                  icon={Delete02Icon}
                  size={14}
                  strokeWidth={1.5}
                />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={addRow} disabled={saving}>
              <HugeiconsIcon icon={Add01Icon} size={14} strokeWidth={1.5} />
              Add row
            </Button>
            <Button size="sm" onClick={() => void save()} disabled={saving}>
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
          {error ? (
            <div className="text-[11px] text-rose-300">{error}</div>
          ) : null}
        </div>
      ) : rows.length === 0 ? (
        <p className="text-[12px] italic text-amber-100/40">{empty}</p>
      ) : (
        renderDisplay(rows)
      )}
    </CardShell>
  )
}
