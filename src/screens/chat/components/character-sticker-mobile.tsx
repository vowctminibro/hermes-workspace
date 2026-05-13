import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useCurrentSpeaker } from '@/hooks/use-character-store'

export function CharacterStickerMobile() {
  const speaker = useCurrentSpeaker()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="md:hidden absolute top-4 right-4 z-20 w-20 h-20 rounded-full overflow-hidden border-2 shadow-lg"
        style={{ borderColor: speaker.accent }}
        aria-label={`Open ${speaker.name} portrait`}
      >
        <motion.img
          key={speaker.id}
          src={speaker.portrait}
          alt={speaker.name}
          animate={{ y: [-2, 0, -2] }}
          transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }}
          className="w-full h-full object-cover object-top"
          draggable={false}
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="md:hidden fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur p-6"
            onClick={() => setOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 25 }}
              className="bg-card rounded-3xl p-6 max-w-sm w-full text-center"
              style={{ border: `2px solid ${speaker.accent}` }}
              onClick={(event) => event.stopPropagation()}
            >
              <img
                src={speaker.portrait}
                alt={speaker.name}
                className="w-40 h-40 object-contain object-bottom mx-auto"
                draggable={false}
              />
              <div
                className="mt-4 text-lg font-semibold"
                style={{ color: speaker.accent }}
              >
                {speaker.name}
              </div>
              <div className="text-sm text-muted-foreground tracking-wide uppercase">
                {speaker.role}
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  )
}
