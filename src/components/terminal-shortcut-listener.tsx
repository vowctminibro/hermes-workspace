import { useEffect } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'

export function TerminalShortcutListener() {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  useEffect(
    function registerGlobalTerminalShortcut() {
      function onKeyDown(event: KeyboardEvent) {
        const hasModifier = event.ctrlKey || event.metaKey
        const isBacktick = event.key === '`' || event.code === 'Backquote'
        if (!hasModifier || !isBacktick) return
        event.preventDefault()
        if (pathname !== '/terminal') navigate({ to: '/terminal' })
      }

      window.addEventListener('keydown', onKeyDown)
      return function cleanup() {
        window.removeEventListener('keydown', onKeyDown)
      }
    },
    [navigate, pathname],
  )

  return null
}
