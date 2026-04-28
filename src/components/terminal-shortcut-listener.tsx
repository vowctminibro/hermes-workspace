import { useEffect } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useTerminalPanelStore } from '@/stores/terminal-panel-store'

export const TERMINAL_CLEAR_EVENT = 'hermes:terminal-clear'

export function TerminalShortcutListener() {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  useEffect(
    function registerGlobalTerminalShortcut() {
      function onKeyDown(event: KeyboardEvent) {
        const hasModifier = event.ctrlKey || event.metaKey
        if (!hasModifier) return

        const isBacktick = event.key === '`' || event.code === 'Backquote'
        if (isBacktick) {
          event.preventDefault()
          if (pathname !== '/terminal') navigate({ to: '/terminal' })
          return
        }

        // Tab + clear bindings only fire on the terminal route so they don't
        // hijack the browser's Cmd+T / Cmd+W when the user is elsewhere.
        if (pathname !== '/terminal') return

        const key = event.key.toLowerCase()

        if (key === 't') {
          event.preventDefault()
          useTerminalPanelStore.getState().createTab()
          return
        }

        if (key === 'w') {
          event.preventDefault()
          const { activeTabId, closeTab } = useTerminalPanelStore.getState()
          if (activeTabId) closeTab(activeTabId)
          return
        }

        if (key === 'k') {
          event.preventDefault()
          window.dispatchEvent(new CustomEvent(TERMINAL_CLEAR_EVENT))
        }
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
