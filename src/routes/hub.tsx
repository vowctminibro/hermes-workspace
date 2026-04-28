import { Suspense, lazy } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { usePageTitle } from '@/hooks/use-page-title'

const HubScreen = lazy(() =>
  import('@/screens/hub/hub-screen').then((m) => ({
    default: m.HubScreen,
  })),
)

export const Route = createFileRoute('/hub')({
  ssr: false,
  component: HubRoute,
})

function HubRoute() {
  usePageTitle('Hub')
  return (
    <Suspense fallback={null}>
      <HubScreen />
    </Suspense>
  )
}
