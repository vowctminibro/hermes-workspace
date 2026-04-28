import { Suspense, lazy } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { usePageTitle } from '@/hooks/use-page-title'

const MeScreen = lazy(() =>
  import('@/screens/me/me-screen').then((m) => ({
    default: m.MeScreen,
  })),
)

export const Route = createFileRoute('/me')({
  ssr: false,
  component: MeRoute,
})

function MeRoute() {
  usePageTitle('Me')
  return (
    <Suspense fallback={null}>
      <MeScreen />
    </Suspense>
  )
}
