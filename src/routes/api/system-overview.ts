/**
 * /api/system-overview — read-only snapshot for the Hub auto-widgets.
 * Refreshed by the UI on visibility-change; cheap enough to call every
 * 15s without melting anything.
 */
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
} from '../../server/rate-limit'
import { buildSystemOverview } from '../../server/system-overview'

// Lazy-merge ~/.hermes/.env so MINIMAX_API_KEY / XIAOMI_API_KEY are
// visible to the model-matrix probe even if vite only auto-loaded the
// workspace .env.
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
let hermesEnvLoaded = false
function ensureHermesEnv(): void {
  if (hermesEnvLoaded) return
  hermesEnvLoaded = true
  const envPath = join(
    process.env.HERMES_HOME || join(homedir(), '.hermes'),
    '.env',
  )
  if (!existsSync(envPath)) return
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq === -1) continue
    const k = t.slice(0, eq).trim()
    let v = t.slice(eq + 1).trim()
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1)
    }
    if (k && !(k in process.env)) process.env[k] = v
  }
}

export const Route = createFileRoute('/api/system-overview')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }
        const ip = getClientIp(request)
        if (!rateLimit(`system-overview:${ip}`, 60, 60_000)) {
          return rateLimitResponse()
        }

        ensureHermesEnv()
        const overview = await buildSystemOverview()
        return new Response(JSON.stringify(overview), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          },
        })
      },
    },
  },
})
