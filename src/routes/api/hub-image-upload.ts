/**
 * /api/hub-image-upload — accept a single image file via multipart form,
 * persist it under ~/.hermes/hub/images/, return a URL the UI can drop
 * straight into avatar_url (or any future image field).
 *
 * Body: multipart/form-data with field "file"
 * Response: { ok: true, url: "/api/hub-images/<hash>.png", filename, size }
 */
import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
} from '../../server/rate-limit'
import { saveImage } from '../../server/hub-images'

export const Route = createFileRoute('/api/hub-image-upload')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          )
        }
        const ip = getClientIp(request)
        if (!rateLimit(`hub-image-upload:${ip}`, 30, 60_000)) {
          return rateLimitResponse()
        }

        // multipart parse — let the runtime do it via formData()
        let form: FormData
        try {
          form = await request.formData()
        } catch (err) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: `bad multipart: ${(err as Error).message}`,
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          )
        }

        const file = form.get('file')
        if (!(file instanceof File)) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: '`file` field required (multipart upload)',
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          )
        }

        const buffer = new Uint8Array(await file.arrayBuffer())
        const result = saveImage({
          type: file.type,
          name: file.name,
          bytes: buffer,
        })

        if (!result.ok) {
          return new Response(
            JSON.stringify({ ok: false, error: result.error }),
            {
              status: result.status,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }

        return new Response(
          JSON.stringify({
            ok: true,
            url: result.url,
            filename: result.filename,
            size: result.size,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        )
      },
    },
  },
})
