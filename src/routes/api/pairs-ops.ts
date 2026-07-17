/**
 * GET /api/pairs-ops — mobile-friendly @pairsfi ops snapshot
 */
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
} from '../../server/rate-limit'
import { buildPairsOpsSnapshot } from '../../server/pairs-ops'

export const Route = createFileRoute('/api/pairs-ops')({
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
        if (!rateLimit(`pairs-ops:${ip}`, 60, 60_000)) {
          return rateLimitResponse()
        }
        const snapshot = buildPairsOpsSnapshot()
        return new Response(JSON.stringify(snapshot), {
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
