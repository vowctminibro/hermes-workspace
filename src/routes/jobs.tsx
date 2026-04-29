import { createFileRoute } from '@tanstack/react-router'
import {
  Cancel01Icon,
  Clock01Icon,
  PencilEdit02Icon,
  WorkHistoryIcon,
} from '@hugeicons/core-free-icons'
import BackendUnavailableState from '@/components/backend-unavailable-state'
import { usePageTitle } from '@/hooks/use-page-title'
import { getUnavailableReason } from '@/lib/feature-gates'
import { useFeatureAvailable } from '@/hooks/use-feature-available'
import { JobsScreen } from '@/screens/jobs/jobs-screen'
import { PageIntro } from '@/components/page-intro'

export const Route = createFileRoute('/jobs')({
  ssr: false,
  component: function JobsRoute() {
    usePageTitle('Schedules')
    if (!useFeatureAvailable('jobs')) {
      return (
        <BackendUnavailableState
          feature="Jobs"
          description={getUnavailableReason('Jobs')}
        />
      )
    }
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 border-b px-5 pb-2 pt-5 sm:px-8 sm:pt-7"
             style={{ borderColor: 'var(--theme-border)' }}>
          <div className="mx-auto max-w-6xl">
            <PageIntro
              icon={Clock01Icon}
              title="ตารางงานที่ Hermes ทำให้คุณอัตโนมัติ"
              purpose="งานที่รันตามเวลาที่ตั้งไว้เอง — เช่น โพส Twitter ทุกเช้า, สรุปยอดวันละ 2 ครั้ง, สร้างเพลงตอนตี 5 หน้านี้คือศูนย์รวมเปิดปิด/ปรับเวลา/ดูประวัติของทุกงาน"
              useCases={[
                {
                  icon: Cancel01Icon,
                  title: 'พักงานชั่วคราว',
                  body: 'วันนี้ไม่อยากให้โพส Twitter เช้า? กดปิด toggle ของงานนั้น เปิดกลับเมื่อพร้อม งานอื่นยังรันปกติ',
                },
                {
                  icon: PencilEdit02Icon,
                  title: 'เลื่อนเวลาที่งานรัน',
                  body: 'อยากเลื่อนโพสจาก 8:30 → 9:00 — แก้ cron schedule แล้วบันทึก รอบหน้าจะรันเวลาใหม่ทันที',
                },
                {
                  icon: WorkHistoryIcon,
                  title: 'เช็คว่าครั้งล่าสุดสำเร็จไหม',
                  body: 'ทุกงานบอก last_status ถ้าแดง = ครั้งก่อนล้ม คลิกอ่านเหตุผลได้ ก่อนตัดสินใจรันใหม่',
                },
              ]}
            />
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          <JobsScreen />
        </div>
      </div>
    )
  },
})
