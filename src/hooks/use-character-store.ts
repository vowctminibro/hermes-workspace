import { create } from 'zustand'
import type { SpeakerId, SpeakerProfile } from '@/screens/chat/components/character-pane.utils'
import { DEFAULT_SPEAKER, SPEAKER_MAP } from '@/screens/chat/components/character-pane.utils'

export type CharacterStatus = 'idle' | 'thinking' | 'talking'

type CharacterStore = {
  currentSpeakerId: SpeakerId
  status: CharacterStatus
  setSpeaker: (id: SpeakerId) => void
  setStatus: (status: CharacterStatus) => void
  reset: () => void
}

export const useCharacterStore = create<CharacterStore>((set) => ({
  currentSpeakerId: DEFAULT_SPEAKER.id,
  status: 'idle',
  setSpeaker: (id) => set({ currentSpeakerId: id }),
  setStatus: (status) => set({ status }),
  reset: () => set({ currentSpeakerId: DEFAULT_SPEAKER.id, status: 'idle' }),
}))

export function useCurrentSpeaker(): SpeakerProfile {
  const id = useCharacterStore((s) => s.currentSpeakerId)
  return SPEAKER_MAP[id]
}
