import { Suspense, lazy } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { usePageTitle } from '@/hooks/use-page-title'

const PairsMobileScreen = lazy(() =>
  import('@/screens/pairs/pairs-mobile-screen').then((m) => ({
    default: m.PairsMobileScreen,
  })),
)

export const Route = createFileRoute('/pairs')({
  ssr: false,
  component: PairsRoute,
})

function PairsRoute() {
  usePageTitle('Pairs')
  return (
    <Suspense fallback={null}>
      <PairsMobileScreen />
    </Suspense>
  )
}
