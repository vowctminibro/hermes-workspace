import { AnimatePresence, motion } from 'motion/react'
import {
  useCharacterStore,
  useCurrentSpeaker,
} from '@/hooks/use-character-store'

export function CharacterPane() {
  const speaker = useCurrentSpeaker()
  const status = useCharacterStore((s) => s.status)

  const bobDuration = status === 'thinking' ? 1.8 : 3.5

  return (
    <div
      className="hidden md:flex flex-col items-center justify-end relative w-[35%] min-w-[260px] max-w-[420px] pb-8 pt-8 px-4 border-r border-border/10 bg-gradient-to-b from-[#1a1520] to-[#221c2e]"
      style={{ ['--speaker-accent' as string]: speaker.accent }}
    >
      <AnimatePresence mode="wait">
        <motion.img
          key={speaker.id}
          src={speaker.portrait}
          alt={speaker.name}
          initial={{ opacity: 0, x: -8 }}
          animate={{
            opacity: 1,
            x: 0,
            y: [-4, 0, -4],
            scale: status === 'talking' ? [1, 1.02, 1] : 1,
          }}
          exit={{ opacity: 0, x: 8 }}
          transition={{
            opacity: { duration: 0.25 },
            x: { duration: 0.25 },
            y: { duration: bobDuration, repeat: Infinity, ease: 'easeInOut' },
            scale: { duration: 0.2, repeat: status === 'talking' ? Infinity : 0 },
          }}
          className="w-full max-w-[280px] h-auto object-contain object-bottom drop-shadow-[0_8px_24px_rgba(0,0,0,0.5)] pointer-events-none select-none"
          draggable={false}
        />
      </AnimatePresence>

      {status === 'thinking' ? (
        <div className="absolute top-1/3 right-8 flex gap-1" aria-hidden>
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="w-2 h-2 rounded-full"
              style={{ background: 'var(--speaker-accent)' }}
              initial={{ opacity: 0 }}
              animate={{ opacity: [0, 1, 0] }}
              transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.2 }}
            />
          ))}
        </div>
      ) : null}

      <div
        className="mt-4 px-4 py-2 rounded-2xl bg-card/80 backdrop-blur border text-center"
        style={{ borderColor: 'rgba(245,230,200,0.18)' }}
      >
        <div
          className="text-sm font-semibold"
          style={{ color: 'var(--speaker-accent)' }}
        >
          {speaker.name}
        </div>
        <div className="text-[11px] text-muted-foreground tracking-wide uppercase">
          {speaker.role}
        </div>
      </div>
    </div>
  )
}
