import { createFileRoute } from '@tanstack/react-router'
import { requireLocalOrAuth } from '../../server/auth-middleware'
import { getOrCreateTerminalSession } from '../../server/terminal-sessions'
import {
  getClientIp,
  rateLimit,
  rateLimitResponse,
  requireJsonContentType,
} from '../../server/rate-limit'

export const Route = createFileRoute('/api/terminal-stream')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!requireLocalOrAuth(request)) {
          return new Response(
            JSON.stringify({ ok: false, error: 'Unauthorized' }),
            {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            },
          )
        }
        const csrfCheck = requireJsonContentType(request)
        if (csrfCheck) return csrfCheck
        const ip = getClientIp(request)
        if (!rateLimit(`terminal-stream:${ip}`, 30, 60_000)) {
          return rateLimitResponse()
        }

        const body = (await request.json().catch(() => ({}))) as Record<
          string,
          unknown
        >
        const requestedSessionId =
          typeof body.sessionId === 'string' && body.sessionId.trim().length > 0
            ? body.sessionId.trim()
            : undefined
        const cwd =
          typeof body.cwd === 'string' && body.cwd.trim().length > 0
            ? body.cwd.trim()
            : undefined
        const cols =
          typeof body.cols === 'number'
            ? Math.max(20, Math.min(500, Math.floor(body.cols)))
            : undefined
        const rows =
          typeof body.rows === 'number'
            ? Math.max(5, Math.min(300, Math.floor(body.rows)))
            : undefined
        const command = Array.isArray(body.command)
          ? body.command.slice(0, 32).map((part) => String(part).slice(0, 2000))
          : undefined

        const encoder = new TextEncoder()
        const stream = new ReadableStream({
          start(controller) {
            let isStreamActive = true

            const send = (event: string, data: unknown) => {
              if (!isStreamActive || controller.desiredSize === null) return
              try {
                controller.enqueue(
                  encoder.encode(
                    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
                  ),
                )
              } catch {
                isStreamActive = false
              }
            }

            let session: ReturnType<
              typeof getOrCreateTerminalSession
            >['session']
            let reused = false

            try {
              const result = getOrCreateTerminalSession({
                sessionId: requestedSessionId,
                command,
                cwd,
                cols,
                rows,
              })
              session = result.session
              reused = result.reused
            } catch (error) {
              if (import.meta.env.DEV)
                console.error(
                  '[terminal-stream] Failed to create session:',
                  error,
                )
              send('error', { message: String(error) })
              try {
                controller.close()
              } catch {
                /* */
              }
              return
            }

            // Tell the client which sessionId they're on and whether this is
            // a reattach (so the client can decide whether to clear its
            // xterm before the replay is applied).
            send('session', { sessionId: session.id, reused })

            // If reattaching and the client's dimensions differ from the PTY's
            // last known size, nudge a resize. Cheap and safe.
            if (reused && (cols || rows)) {
              try {
                session.resize(cols ?? 80, rows ?? 24)
              } catch {
                /* */
              }
            }

            const detach = session.attach((evt) => {
              if (evt.event === 'data') {
                send('data', evt.payload)
              } else if (evt.event === 'clipboard') {
                // Host already pbcopy'd; client dual-writes browser clipboard
                send('clipboard', evt.payload)
              } else if (evt.event === 'exit') {
                send('exit', evt.payload)
              } else if (evt.event === 'error') {
                send('error', evt.payload)
              }
            })

            const keepAlive = setInterval(() => {
              send('ping', { t: Date.now() })
            }, 8000)

            const abort = () => {
              isStreamActive = false
              clearInterval(keepAlive)
              // Detach this subscriber, but DO NOT close the session. The PTY
              // keeps running so the next connect (e.g. after page reload)
              // can reattach and replay.
              try {
                detach()
              } catch {
                /* */
              }
              try {
                controller.close()
              } catch {
                /* */
              }
            }

            request.signal.addEventListener('abort', abort)
          },
        })

        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          },
        })
      },
    },
  },
})
