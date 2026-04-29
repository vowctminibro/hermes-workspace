import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import {
  Add01Icon,
  Cancel01Icon,
  ClockIcon,
  TaskDaily01Icon,
} from '@hugeicons/core-free-icons'
import { usePageTitle } from '@/hooks/use-page-title'
import { TasksScreen } from '@/screens/tasks/tasks-screen'
import { PageIntro } from '@/components/page-intro'

const searchSchema = z.object({
  assignee: z.string().optional(),
})

export const Route = createFileRoute('/tasks')({
  ssr: false,
  validateSearch: searchSchema,
  component: TasksRoute,
})

function TasksRoute() {
  usePageTitle('Quick Tasks')
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="shrink-0 border-b px-5 pb-2 pt-5 sm:px-8 sm:pt-7"
        style={{ borderColor: 'var(--theme-border)' }}
      >
        <div className="mx-auto max-w-6xl">
          <PageIntro
            icon={TaskDaily01Icon}
            title="งานที่ Hermes กำลังทำหรือต่อคิว"
            purpose="ระบบ task ของ Hermes — งานเดี่ยวที่คุณส่งให้ทำเฉพาะเรื่อง (ไม่ใช่ตารางอัตโนมัติเหมือนหน้า Jobs) ดูได้ว่าอันไหนกำลังทำ, ต่อคิว, หรือเพิ่งเสร็จ"
            useCases={[
              {
                icon: Add01Icon,
                title: 'ส่งงาน 1 ครั้งให้ Hermes',
                body: 'เช่น "สรุป Twitter วันนี้" หรือ "เขียนเพลง 1 เพลง" Hermes จะรัน เสร็จแล้วแจ้งผลกลับ ไม่ใช่งานประจำ',
              },
              {
                icon: ClockIcon,
                title: 'ดูว่ากำลังทำอะไรอยู่',
                body: 'task in_progress = กำลังรัน, queued = รอคิว, completed = เสร็จแล้ว เห็น progress ทันที',
              },
              {
                icon: Cancel01Icon,
                title: 'ยกเลิกงานที่ส่งผิด',
                body: 'ส่งผิดหรือเปลี่ยนใจ กดยกเลิกก่อน Hermes ทำเสร็จ ระบบหยุดทันทีไม่กิน quota เพิ่ม',
              },
            ]}
          />
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        <TasksScreen />
      </div>
    </div>
  )
}
