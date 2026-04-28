/**
 * GET /api/hub-images/<filename> — serve an image from
 * ~/.hermes/hub/images/. Filename safety + extension whitelist live in
 * src/server/hub-images.ts; this route just glues it onto a URL.
 */
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import { readImage } from '../../server/hub-images'

export const Route = createFileRoute('/api/hub-images/$filename')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const filename = (params as { filename?: string }).filename ?? ''
        const result = readImage(filename)
        if (!result.ok) {
          return new Response('not found', { status: result.status })
        }
        return new Response(new Uint8Array(result.bytes), {
          status: 200,
          headers: {
            'Content-Type': result.contentType,
            'Content-Length': String(result.size),
            // Cache for an hour — names are content-hashed so updates
            // produce a new URL.
            'Cache-Control': 'private, max-age=3600',
          },
        })
      },
    },
  },
})
