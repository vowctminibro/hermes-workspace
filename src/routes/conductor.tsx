import { createFileRoute } from '@tanstack/react-router'
import {
  FlowConnectionIcon,
  MagicWand01Icon,
  PencilEdit02Icon,
  Search01Icon,
} from '@hugeicons/core-free-icons'
import { Conductor } from '@/screens/gateway/conductor'
import { PageIntro } from '@/components/page-intro'

export const Route = createFileRoute('/conductor')({
  component: ConductorRoute,
})

function ConductorRoute() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="shrink-0 border-b px-5 pb-2 pt-5 sm:px-8 sm:pt-7"
        style={{ borderColor: 'var(--theme-border)' }}
      >
        <div className="mx-auto max-w-6xl">
          <PageIntro
            icon={FlowConnectionIcon}
            title="ส่ง agent หลายตัวทำงานพร้อมกัน"
            purpose="แตก Hermes ออกเป็น worker หลายๆ ตัว แล้วส่งให้แต่ละตัวทำคนละชิ้น พร้อมกัน — เร็วกว่ารอเรียงทีละงาน เหมาะกับงานที่ขนานกันได้"
            useCases={[
              {
                icon: Search01Icon,
                title: 'Deep research',
                body: 'ค้นเรื่อง Story Protocol จาก 5 source ที่ต่างกัน — แตก 5 agent ค้นพร้อมกัน 30 วิจบ แทนรอ 5 นาที',
              },
              {
                icon: PencilEdit02Icon,
                title: 'Batch content writing',
                body: 'อยากเขียน 10 tweet draft ให้เลือก — แต่ละ agent คิด tweet คนละ angle เลือกอันที่ดีที่สุดมาโพส',
              },
              {
                icon: MagicWand01Icon,
                title: 'Compare หลาย model',
                body: 'ส่ง prompt เดียวให้ MiniMax / Xiaomi / Claude พร้อมกัน — ดู output คู่กันก่อนตัดสินใจ ใช้ตัวไหน',
              },
            ]}
          />
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        <Conductor />
      </div>
    </div>
  )
}
