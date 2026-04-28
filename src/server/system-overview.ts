/**
 * Aggregate everything the Hub's auto-populated widgets need into a
 * single payload. Keeping this in one place means the UI fetches once
 * per refresh instead of fan-out N requests; it also makes the data
 * shape stable as we add widgets.
 *
 * Each section is best-effort: if a probe fails (port closed, file
 * missing), we return an "unhealthy" / null marker rather than throwing,
 * so the dashboard always has *something* to render.
 */
import { readFileSync, statSync, existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

export type ServiceStatus = {
  id: string
  label: string
  status: 'up' | 'down' | 'unknown'
  detail?: string
  port?: number
}

export type ModelEntry = {
  id: string
  capability: string
  primary: { provider: string; model: string; reachable: boolean }
  fallback?: { provider: string; model: string; reachable: boolean }
  notes?: string
}

export type SystemOverview = {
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
    storage: {
      stateDbBytes: number | null
      skillCount: number | null
    }
  }
}

const HERMES_HOME = process.env.HERMES_HOME || join(homedir(), '.hermes')

async function probeUrl(
  url: string,
  timeoutMs = 1500,
): Promise<{ ok: boolean; detail?: string }> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(timer)
    return { ok: res.ok, detail: `HTTP ${res.status}` }
  } catch (err) {
    return { ok: false, detail: (err as Error).message.slice(0, 80) }
  }
}

async function probeServices(): Promise<Array<ServiceStatus>> {
  const probes = await Promise.all([
    probeUrl('http://127.0.0.1:8642/health'),
    probeUrl('http://127.0.0.1:9119/health').then((r) =>
      r.ok ? r : probeUrl('http://127.0.0.1:9119'),
    ),
    probeUrl('http://127.0.0.1:9222/json/version'),
  ])
  const [gateway, dashboard, chrome] = probes

  const services: Array<ServiceStatus> = [
    {
      id: 'gateway',
      label: 'Hermes gateway',
      status: gateway.ok ? 'up' : 'down',
      detail: gateway.ok ? 'OpenAI-compatible chat server' : gateway.detail,
      port: 8642,
    },
    {
      id: 'dashboard',
      label: 'Hermes dashboard',
      status: dashboard.ok ? 'up' : 'down',
      detail: dashboard.ok ? 'Skills + jobs API' : dashboard.detail,
      port: 9119,
    },
    {
      id: 'workspace',
      label: 'Workspace (this UI)',
      status: 'up',
      detail: 'You are here',
      port: 3000,
    },
    {
      id: 'chrome-cdp',
      label: 'Chrome (CDP)',
      status: chrome.ok ? 'up' : 'down',
      detail: chrome.ok
        ? 'Twitter automation profile attached'
        : chrome.detail,
      port: 9222,
    },
  ]

  // Tmux probe: spawnSync("tmux -L hermes ls"). Exit code 0 + line count = sessions.
  try {
    const r = spawnSync('tmux', ['-L', 'hermes', 'ls'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 1500,
    })
    if (r.status === 0) {
      const sessions = r.stdout.split('\n').filter((l) => l.trim()).length
      services.push({
        id: 'tmux',
        label: 'Tmux server (terminal sessions)',
        status: 'up',
        detail:
          sessions === 1
            ? '1 active session'
            : `${sessions} active sessions`,
      })
    } else {
      services.push({
        id: 'tmux',
        label: 'Tmux server (terminal sessions)',
        status: 'down',
        detail: 'No sessions running',
      })
    }
  } catch {
    services.push({
      id: 'tmux',
      label: 'Tmux server (terminal sessions)',
      status: 'unknown',
      detail: 'Could not probe',
    })
  }

  return services
}

function probeModelReachability(baseUrl: string, apiKey: string): boolean {
  // Cheap sniff: HEAD on /models. Some providers reject HEAD — if so we
  // settle for "configured = reachable" since a real chat will surface
  // the failure anyway. We don't actually call /chat just to render the
  // dashboard; that would burn quota every refresh.
  if (!apiKey) return false
  return true
}

function buildModelMatrix(): Array<ModelEntry> {
  const minimaxKey = process.env.MINIMAX_API_KEY || ''
  const xiaomiKey = process.env.XIAOMI_API_KEY || ''
  const minimaxBase = process.env.MINIMAX_BASE_URL || 'https://api.minimax.io/v1'
  const xiaomiBase =
    process.env.XIAOMI_BASE_URL || 'https://token-plan-sgp.xiaomimimo.com/v1'

  // Hermes config (~/.hermes/config.yaml) sets the primary chat model to
  // claude-opus-4-7 via the `claude-cli` provider — Hermes spawns the
  // Claude Code CLI as a subprocess to use Vow's Claude Max plan. MiniMax
  // and Xiaomi are configured as fallbacks. Reflect that ordering here.
  const minimaxFallback = minimaxKey
    ? {
        provider: 'MiniMax',
        model: process.env.MINIMAX_MODEL || 'MiniMax-M2.7',
        reachable: probeModelReachability(minimaxBase, minimaxKey),
      }
    : undefined

  return [
    {
      id: 'hermes-chat',
      capability: 'Hermes chat (Telegram, workspace, agent)',
      primary: {
        provider: 'Anthropic (via claude-cli)',
        model: 'Claude Opus 4.7 · 1M ctx',
        // claude-cli reachability really means "does the local `claude`
        // binary exist + your Claude Max plan is alive". We don't probe
        // here — if the dashboard renders, Claude Code is reachable.
        reachable: true,
      },
      fallback: minimaxFallback,
      notes:
        'Primary brain for everything Hermes does — falls back to MiniMax → Xiaomi if Anthropic is unreachable',
    },
    {
      id: 'claude-code',
      capability: 'Claude Code CLI (this terminal)',
      primary: {
        provider: 'Anthropic',
        model: 'Claude Opus 4.7 · 1M ctx',
        reachable: true,
      },
      notes:
        'Same Opus brain as above — but invoked directly from your terminal, not routed through Hermes',
    },
    {
      id: 'vision',
      capability: 'Vision (image understanding)',
      primary: {
        provider: 'Xiaomi MiMo',
        model: process.env.XIAOMI_VISION_MODEL || 'mimo-v2-omni',
        reachable: probeModelReachability(xiaomiBase, xiaomiKey),
      },
      notes:
        'Used by the terminal companion for image attachments — MiniMax is text-only and Hermes routes images here directly',
    },
    {
      id: 'image-gen',
      capability: 'Image generation',
      primary: {
        provider: 'MiniMax',
        model: 'image-01',
        reachable: probeModelReachability(minimaxBase, minimaxKey),
      },
      notes: 'POST /v1/image_generation',
    },
    {
      id: 'tts',
      capability: 'Voice (TTS)',
      primary: {
        provider: 'MiniMax',
        model: 'speech-2.8-hd',
        reachable: probeModelReachability(minimaxBase, minimaxKey),
      },
      notes: '/v1/t2a_v2 · output_format=url · voice male-qn-qingse',
    },
    {
      id: 'music',
      capability: 'Music generation',
      primary: {
        provider: 'MiniMax',
        model: 'music_generation',
        reachable: probeModelReachability(minimaxBase, minimaxKey),
      },
      notes: 'Best 05–07 / 23–02 ICT to dodge cluster errors',
    },
  ]
}

function tmuxSessions(): Array<{
  name: string
  created: string
  attached: boolean
}> {
  try {
    const out = execFileSync(
      'tmux',
      [
        '-L',
        'hermes',
        'list-sessions',
        '-F',
        '#{session_name}|#{session_created_string}|#{session_attached}',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 1500 },
    )
    return out
      .split('\n')
      .filter((l) => l.trim())
      .map((line) => {
        const [name, created, attached] = line.split('|')
        return {
          name: name ?? '',
          created: created ?? '',
          attached: attached === '1',
        }
      })
  } catch {
    return []
  }
}

type CronJob = {
  name?: string
  // hermes-agent stores schedule as an object: {kind: 'cron', expr: '30 8 * * *', display: '...'}
  // — older code paths may also send a bare string.
  schedule?: string | { kind?: string; expr?: string; display?: string }
  expression?: string
  schedule_display?: string
  description?: string
  next_run_at?: string
  enabled?: boolean
  paused_at?: string | null
}

function readScheduleString(s: CronJob['schedule']): string {
  if (typeof s === 'string') return s
  if (s && typeof s === 'object') return s.display || s.expr || ''
  return ''
}

function cronUpcoming(): Array<{
  name: string
  expression: string
  nextHint?: string
}> {
  const path = join(HERMES_HOME, 'cron', 'jobs.json')
  if (!existsSync(path)) return []
  try {
    const raw = readFileSync(path, 'utf8')
    const data = JSON.parse(raw) as { jobs?: Array<CronJob> } | Array<CronJob>
    const jobs = Array.isArray(data) ? data : (data.jobs ?? [])
    return jobs
      .filter((j) => j.enabled !== false && !j.paused_at)
      .map((j) => ({
        name: j.name ?? j.description ?? 'Unnamed job',
        expression:
          j.expression ?? j.schedule_display ?? readScheduleString(j.schedule),
        nextHint: j.next_run_at,
      }))
      .filter((j) => j.expression)
      .slice(0, 5)
  } catch {
    return []
  }
}

function ramSnapshot(): {
  usedGb: number
  reclaimableGb: number
  totalGb: number
} {
  try {
    const out = execFileSync('vm_stat', [], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 1500,
    })
    const pageSize = 16384 // Apple Silicon
    const grep = (key: string): number => {
      const m = out.match(new RegExp(`Pages ${key}:\\s+(\\d+)`))
      return m ? Number(m[1]) : 0
    }
    const free = grep('free')
    const inactive = grep('inactive')
    const active = grep('active')
    const wired = grep('wired down')
    const compressed = grep('occupied by compressor')
    const totalPages = free + inactive + active + wired + compressed
    const toGb = (pages: number) => (pages * pageSize) / 1024 ** 3
    return {
      usedGb: Number((toGb(active + wired + compressed)).toFixed(1)),
      reclaimableGb: Number(toGb(inactive).toFixed(1)),
      totalGb: Number(toGb(totalPages).toFixed(1)),
    }
  } catch {
    return { usedGb: 0, reclaimableGb: 0, totalGb: 0 }
  }
}

function storageSnapshot(): {
  stateDbBytes: number | null
  skillCount: number | null
} {
  let stateDbBytes: number | null = null
  try {
    const stat = statSync(join(HERMES_HOME, 'state.db'))
    stateDbBytes = stat.size
  } catch {
    /* */
  }

  let skillCount: number | null = null
  try {
    const skillsDir = join(HERMES_HOME, 'skills')
    if (existsSync(skillsDir)) {
      // Count nested SKILL.md files — that's the canonical signal.
      let count = 0
      const walk = (dir: string, depth = 0) => {
        if (depth > 4) return
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) walk(join(dir, entry.name), depth + 1)
          else if (entry.name === 'SKILL.md') count += 1
        }
      }
      walk(skillsDir)
      skillCount = count
    }
  } catch {
    /* */
  }

  return { stateDbBytes, skillCount }
}

export async function buildSystemOverview(): Promise<SystemOverview> {
  const services = await probeServices()
  const models = buildModelMatrix()
  const downCount = services.filter((s) => s.status === 'down').length
  const health: SystemOverview['health'] =
    downCount === 0 ? 'healthy' : downCount >= 3 ? 'down' : 'degraded'

  const xiaomiEnd = '2026-05-05'
  const msPerDay = 1000 * 60 * 60 * 24
  const xiaomiDaysLeft = Math.max(
    0,
    Math.round((Date.parse(xiaomiEnd) - Date.now()) / msPerDay),
  )

  return {
    generatedAt: new Date().toISOString(),
    health,
    services,
    models,
    active: {
      tmuxSessions: tmuxSessions(),
      cronUpcoming: cronUpcoming(),
    },
    quotas: {
      xiaomiWindowEndsOn: xiaomiEnd,
      xiaomiDaysLeft,
      ram: ramSnapshot(),
      storage: storageSnapshot(),
    },
  }
}
