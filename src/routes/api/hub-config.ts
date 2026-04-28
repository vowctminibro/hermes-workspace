/**
 * /api/hub-config
 *   GET   → returns the current ~/.hermes/hub.yaml as JSON
 *   POST  → body: { path: "current_focus.title", value: "…" }
 *           updates a single whitelisted field, returns full config
 *
 * The whitelist lives in src/server/hub-config.ts so the schema and the
 * editable surface stay co-located. Anything not on the whitelist is
 * rejected with 400 — keeps a stray fetch from wiping out the user's
 * config or smuggling new top-level keys in.
 */
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
  requireJsonContentType,
} from '../../server/rate-limit'
import {
  isEditablePath,
  readHubConfig,
  updateHubField,
} from '../../server/hub-config'

export const Route = createFileRoute('/api/hub-config')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const ip = getClientIp(request)
        if (!rateLimit(`hub-config:${ip}`, 60, 60_000)) {
          return rateLimitResponse()
        }
        return new Response(JSON.stringify(readHubConfig()), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          },
        })
      },
      POST: async ({ request }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const csrfCheck = requireJsonContentType(request)
        if (csrfCheck) return csrfCheck
        const ip = getClientIp(request)
        if (!rateLimit(`hub-config-write:${ip}`, 30, 60_000)) {
          return rateLimitResponse()
        }

        const body = (await request.json().catch(() => ({}))) as {
          path?: unknown
          value?: unknown
        }
        const path = typeof body.path === 'string' ? body.path : ''
        if (!path || !isEditablePath(path)) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: `Field not editable: "${path}"`,
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          )
        }

        // Allow strings and string arrays — covers every editable path
        // currently whitelisted (titles, descriptions, goal lists).
        const value = body.value
        const valueOk =
          typeof value === 'string' ||
          (Array.isArray(value) && value.every((v) => typeof v === 'string'))
        if (!valueOk) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: 'value must be a string or string[]',
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          )
        }

        try {
          const next = updateHubField(path, value)
          return new Response(JSON.stringify(next), {
            headers: { 'Content-Type': 'application/json' },
          })
        } catch (err) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: (err as Error).message,
            }),
            { status: 500, headers: { 'Content-Type': 'application/json' } },
          )
        }
      },
    },
  },
})
