import { createFileRoute } from '@tanstack/react-router'
import {
  Activity01Icon,
  Note01Icon,
  ReloadIcon,
  UserGroupIcon,
} from '@hugeicons/core-free-icons'
import { usePageTitle } from '@/hooks/use-page-title'
import { OperationsScreen } from '@/screens/agents/operations-screen'
import { PageIntro } from '@/components/page-intro'

export const Route = createFileRoute('/operations')({
  ssr: false,
  component: function OperationsRoute() {
    usePageTitle('Operations')
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div
          className="shrink-0 border-b px-5 pb-2 pt-5 sm:px-8 sm:pt-7"
          style={{ borderColor: 'var(--theme-border)' }}
        >
          <div className="mx-auto max-w-6xl">
            <PageIntro
              icon={UserGroupIcon}
              title="ดูระบบ Hermes ที่กำลังรันอยู่"
              purpose="หน้าตรวจสุขภาพระบบ — เห็น process ทั้งหมดที่กำลังทำงาน, RAM/CPU ที่ใช้, และ restart service ที่ค้างได้โดยไม่ต้องเปิด terminal เปิดเมื่อระบบรู้สึกแปลกๆ"
              useCases={[
                {
                  icon: Activity01Icon,
                  title: 'Hermes ค้าง? ดูที่นี่ก่อน',
                  body: 'เห็น process ทั้งหมดและ uptime เช็คก่อนว่ามีตัวไหนกินทรัพยากรเกิน ก่อนตัดสินใจ restart',
                },
                {
                  icon: ReloadIcon,
                  title: 'Restart service ที่งงๆ',
                  body: 'gateway / dashboard / workspace ค้าง? กด restart ตรงนี้ ไม่ต้องเปิด terminal พิมพ์ launchctl ยาวๆ',
                },
                {
                  icon: Note01Icon,
                  title: 'ดู log live',
                  body: 'stdout/stderr ของแต่ละ process แสดงสด — debug ได้ว่าระบบทำอะไรอยู่ช่วงนี้',
                },
              ]}
            />
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          <OperationsScreen />
        </div>
      </div>
    )
  },
  errorComponent: function OperationsError({ error }) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-6 text-center bg-primary-50">
        <h2 className="text-xl font-semibold text-primary-900 mb-3">
          Failed to Load Operations
        </h2>
        <p className="text-sm text-primary-600 mb-4 max-w-md">
          {error instanceof Error
            ? error.message
            : 'An unexpected error occurred'}
        </p>
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-accent-500 text-white rounded-lg hover:bg-accent-600 transition-colors"
        >
          Reload Page
        </button>
      </div>
    )
  },
  pendingComponent: function OperationsPending() {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <div className="inline-block h-8 w-8 animate-spin rounded-full border-4 border-accent-500 border-r-transparent mb-3" />
          <p className="text-sm text-primary-500">Loading operations...</p>
        </div>
      </div>
    )
  },
})
