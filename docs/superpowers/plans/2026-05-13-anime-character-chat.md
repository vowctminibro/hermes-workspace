# Anime Character Chat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a permanent left-side character pane to `/chat/$sessionKey` in hermes-workspace, with skill/topic-driven speaker switching across 6 anime portraits, plus streaming + scroll + composer smoothness fixes.

**Architecture:** A new `CharacterPane` component is mounted as a flex sibling of the existing message list inside `chat-screen.tsx`. A pure `resolveSpeaker(message)` utility reads `ToolCallContent.name` from message content and maps tool prefixes to one of six speakers (Mini CEO, CTO, Designer, Marketing, Researcher, Writer). A small Zustand store holds the current speaker so the pane and bubble accents stay in sync. Smoothness fixes are localized edits to `message-item.tsx`, `chat-message-list.tsx`, and `chat-composer.tsx`.

**Tech Stack:** React 19, TanStack Router, Tailwind 4 (inline `@theme`), Zustand, `motion` (Framer Motion fork — already a dep), Vitest.

**Spec:** `docs/superpowers/specs/2026-05-13-anime-character-chat-design.md`

---

## File Map

New files:

- `public/characters/mini-ceo.png`, `cto.png`, `designer.png`, `marketing.png`, `researcher.png`, `writer.png` — copied from `~/Projects/agent-dashboard/char-*.png`
- `src/screens/chat/components/character-pane.utils.ts` — `SPEAKER_MAP`, `SpeakerProfile`, `resolveSpeaker(message)`
- `src/screens/chat/components/character-pane.utils.test.ts` — resolver tests
- `src/hooks/use-character-store.ts` — Zustand store for current speaker
- `src/screens/chat/components/character-pane.tsx` — desktop pane
- `src/screens/chat/components/character-sticker-mobile.tsx` — mobile 80×80 sticker

Modified files:

- `src/screens/chat/chat-screen.tsx` — wrap message-list + composer with a flex row, insert `<CharacterPane />` / `<CharacterStickerMobile />` based on media query
- `src/screens/chat/components/message-item.tsx` — read current speaker accent for bubble border/tail; tweak `WORDS_PER_TICK` / `TICK_INTERVAL_MS`; wrap revealed words with opacity-fade spans; wrap bubble container with `motion.div` spring
- `src/screens/chat/components/chat-message-list.tsx` — `requestScrollToBottom()` rAF-coalesce helper
- `src/screens/chat/components/chat-composer.tsx` — `useDeferredValue` on text passed to slash-menu detector; `React.memo` the slash menu

---

## Task 1: Copy character PNGs

**Files:**
- Create: `public/characters/{mini-ceo,cto,designer,marketing,researcher,writer}.png`

- [ ] **Step 1: Create destination directory and copy PNGs**

```bash
mkdir -p /Users/mini/hermes-workspace/public/characters
cp /Users/mini/Projects/agent-dashboard/char-mini-ceo.png /Users/mini/hermes-workspace/public/characters/mini-ceo.png
cp /Users/mini/Projects/agent-dashboard/char-cto.png /Users/mini/hermes-workspace/public/characters/cto.png
cp /Users/mini/Projects/agent-dashboard/char-designer.png /Users/mini/hermes-workspace/public/characters/designer.png
cp /Users/mini/Projects/agent-dashboard/char-marketing.png /Users/mini/hermes-workspace/public/characters/marketing.png
cp /Users/mini/Projects/agent-dashboard/char-researcher.png /Users/mini/hermes-workspace/public/characters/researcher.png
cp /Users/mini/Projects/agent-dashboard/char-writer.png /Users/mini/hermes-workspace/public/characters/writer.png
```

- [ ] **Step 2: Verify all six exist**

Run: `ls /Users/mini/hermes-workspace/public/characters/`
Expected output: `cto.png  designer.png  marketing.png  mini-ceo.png  researcher.png  writer.png`

- [ ] **Step 3: Commit**

```bash
cd /Users/mini/hermes-workspace
git add public/characters/
git commit -m "chore(chat): add 6 character PNG portraits

Reuse from ~/Projects/agent-dashboard. One pose per character;
animation states are faked in CSS/motion-lib per the spec."
```

---

## Task 2: SpeakerProfile types + SPEAKER_MAP constant

**Files:**
- Create: `src/screens/chat/components/character-pane.utils.ts`

- [ ] **Step 1: Create the file with types and the SPEAKER_MAP**

```typescript
import type { ChatMessage, ToolCallContent } from '../types'

export type SpeakerId =
  | 'mini-ceo'
  | 'cto'
  | 'designer'
  | 'marketing'
  | 'researcher'
  | 'writer'

export type SpeakerProfile = {
  id: SpeakerId
  name: string
  role: string
  accent: string
  portrait: string
}

export const SPEAKER_MAP: Record<SpeakerId, SpeakerProfile> = {
  'mini-ceo': {
    id: 'mini-ceo',
    name: 'Mini',
    role: 'CEO',
    accent: '#e8c45a',
    portrait: '/characters/mini-ceo.png',
  },
  cto: {
    id: 'cto',
    name: 'CTO',
    role: 'Engineering',
    accent: '#7eb8d4',
    portrait: '/characters/cto.png',
  },
  designer: {
    id: 'designer',
    name: 'Designer',
    role: 'Visual Design',
    accent: '#e8879a',
    portrait: '/characters/designer.png',
  },
  marketing: {
    id: 'marketing',
    name: 'Marketing',
    role: 'Growth',
    accent: '#e8945a',
    portrait: '/characters/marketing.png',
  },
  researcher: {
    id: 'researcher',
    name: 'Researcher',
    role: 'Research & Analysis',
    accent: '#b08cc8',
    portrait: '/characters/researcher.png',
  },
  writer: {
    id: 'writer',
    name: 'Writer',
    role: 'Content',
    accent: '#8bc4a0',
    portrait: '/characters/writer.png',
  },
}

export const DEFAULT_SPEAKER: SpeakerProfile = SPEAKER_MAP['mini-ceo']
```

- [ ] **Step 2: Run typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`
Expected: no errors related to `character-pane.utils.ts`. Pre-existing errors elsewhere are out-of-scope.

- [ ] **Step 3: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/character-pane.utils.ts
git commit -m "feat(chat): SpeakerProfile types + SPEAKER_MAP for 6 characters"
```

---

## Task 3: resolveSpeaker tests (write failing first)

**Files:**
- Create: `src/screens/chat/components/character-pane.utils.test.ts`

- [ ] **Step 1: Write the failing test file**

```typescript
import { describe, it, expect } from 'vitest'
import { resolveSpeaker, DEFAULT_SPEAKER } from './character-pane.utils'
import type { ChatMessage } from '../types'

function assistantWithToolCall(toolName: string): ChatMessage {
  return {
    role: 'assistant',
    content: [{ type: 'toolCall', name: toolName }],
  }
}

function assistantPlainText(text: string): ChatMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
  }
}

describe('resolveSpeaker — tool-name based', () => {
  it('routes file/edit tools to CTO', () => {
    expect(resolveSpeaker(assistantWithToolCall('edit_file')).id).toBe('cto')
    expect(resolveSpeaker(assistantWithToolCall('bash')).id).toBe('cto')
    expect(resolveSpeaker(assistantWithToolCall('write_file')).id).toBe('cto')
  })

  it('routes github tools to CTO', () => {
    expect(resolveSpeaker(assistantWithToolCall('github_pr_create')).id).toBe('cto')
  })

  it('routes design/visual tools to Designer', () => {
    expect(resolveSpeaker(assistantWithToolCall('canva_export')).id).toBe('designer')
    expect(resolveSpeaker(assistantWithToolCall('excalidraw_render')).id).toBe('designer')
    expect(resolveSpeaker(assistantWithToolCall('image_generate')).id).toBe('designer')
  })

  it('routes social/marketing tools to Marketing', () => {
    expect(resolveSpeaker(assistantWithToolCall('twitter_post')).id).toBe('marketing')
    expect(resolveSpeaker(assistantWithToolCall('youtube_upload')).id).toBe('marketing')
  })

  it('routes research/search tools to Researcher', () => {
    expect(resolveSpeaker(assistantWithToolCall('web_search')).id).toBe('researcher')
    expect(resolveSpeaker(assistantWithToolCall('research_deep_dive')).id).toBe('researcher')
  })

  it('routes email/notes/write tools to Writer', () => {
    expect(resolveSpeaker(assistantWithToolCall('email_send')).id).toBe('writer')
    expect(resolveSpeaker(assistantWithToolCall('notes_create')).id).toBe('writer')
    expect(resolveSpeaker(assistantWithToolCall('reminders_add')).id).toBe('writer')
  })
})

describe('resolveSpeaker — keyword fallback', () => {
  it('routes code keywords in user prompt to CTO', () => {
    const msg = assistantPlainText('Sure, refactoring the build pipeline now.')
    expect(resolveSpeaker(msg, 'can you refactor and rebuild?').id).toBe('cto')
  })

  it('routes design keywords to Designer', () => {
    const msg = assistantPlainText('Here is the new icon.')
    expect(resolveSpeaker(msg, 'make a new icon for the UI').id).toBe('designer')
  })

  it('routes research keywords to Researcher', () => {
    const msg = assistantPlainText('Looked into it.')
    expect(resolveSpeaker(msg, 'analyze market trends').id).toBe('researcher')
  })

  it('routes marketing keywords to Marketing', () => {
    const msg = assistantPlainText('Posted.')
    expect(resolveSpeaker(msg, 'draft a tweet campaign').id).toBe('marketing')
  })

  it('routes writing keywords to Writer', () => {
    const msg = assistantPlainText('Drafted.')
    expect(resolveSpeaker(msg, 'write a blog post').id).toBe('writer')
  })
})

describe('resolveSpeaker — default', () => {
  it('returns Mini CEO when no tool and no keyword match', () => {
    expect(resolveSpeaker(assistantPlainText('Hi.')).id).toBe('mini-ceo')
  })

  it('returns Mini CEO when content is empty', () => {
    expect(resolveSpeaker({ role: 'assistant', content: [] }).id).toBe('mini-ceo')
  })

  it('returns Mini CEO when message is undefined', () => {
    expect(resolveSpeaker(undefined).id).toBe('mini-ceo')
  })
})
```

- [ ] **Step 2: Run the test to confirm it fails**

Run: `cd /Users/mini/hermes-workspace && pnpm exec vitest run src/screens/chat/components/character-pane.utils.test.ts`
Expected: tests fail because `resolveSpeaker` is not exported from `character-pane.utils.ts`.

- [ ] **Step 3: Commit the failing test**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/character-pane.utils.test.ts
git commit -m "test(chat): failing tests for resolveSpeaker"
```

---

## Task 4: resolveSpeaker implementation (make tests pass)

**Files:**
- Modify: `src/screens/chat/components/character-pane.utils.ts`

- [ ] **Step 1: Append resolveSpeaker to the utils file**

Add to the bottom of `src/screens/chat/components/character-pane.utils.ts`:

```typescript
type ToolRule = { match: RegExp; speaker: SpeakerId }

const TOOL_RULES: Array<ToolRule> = [
  { match: /^(edit_|write_|read_|bash|shell|grep|find|github|git_|file_|files_|devops|terminal)/i, speaker: 'cto' },
  { match: /^(canva|excalidraw|p5js|image_|design_|figma|tldraw)/i, speaker: 'designer' },
  { match: /^(twitter|x_post|youtube|tiktok|social|marketing|campaign)/i, speaker: 'marketing' },
  { match: /^(web_search|search_web|research|colosseum|brave_search|fetch_url)/i, speaker: 'researcher' },
  { match: /^(email_|gmail_|notes_|reminders_|write_doc|draft_)/i, speaker: 'writer' },
]

type KeywordRule = { match: RegExp; speaker: SpeakerId }

const KEYWORD_RULES: Array<KeywordRule> = [
  { match: /\b(code|refactor|build|deploy|debug|compile|test\b|fix\b|bug|rebuild)\b/i, speaker: 'cto' },
  { match: /\b(design|icon|color|ui|ux|figma|canva|mockup|wireframe|logo)\b/i, speaker: 'designer' },
  { match: /\b(post|tweet|campaign|market|launch|announce|caption|hashtag)\b/i, speaker: 'marketing' },
  { match: /\b(research|analyze|trends?|market\s+(research|trends?)|investigate|vet)\b/i, speaker: 'researcher' },
  { match: /\b(write|draft|blog|article|copy|email|note|reminder)\b/i, speaker: 'writer' },
]

function firstToolName(message: ChatMessage | undefined): string | undefined {
  if (!message?.content) return undefined
  for (const part of message.content) {
    if (part && (part as ToolCallContent).type === 'toolCall') {
      const name = (part as ToolCallContent).name
      if (typeof name === 'string' && name.length > 0) return name
    }
  }
  return undefined
}

export function resolveSpeaker(
  message: ChatMessage | undefined,
  userPrompt?: string,
): SpeakerProfile {
  const toolName = firstToolName(message)
  if (toolName) {
    for (const rule of TOOL_RULES) {
      if (rule.match.test(toolName)) return SPEAKER_MAP[rule.speaker]
    }
  }

  if (userPrompt && userPrompt.length > 0) {
    for (const rule of KEYWORD_RULES) {
      if (rule.match.test(userPrompt)) return SPEAKER_MAP[rule.speaker]
    }
  }

  return DEFAULT_SPEAKER
}
```

- [ ] **Step 2: Run the test to confirm it passes**

Run: `cd /Users/mini/hermes-workspace && pnpm exec vitest run src/screens/chat/components/character-pane.utils.test.ts`
Expected: all 13 tests pass.

- [ ] **Step 3: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/character-pane.utils.ts
git commit -m "feat(chat): resolveSpeaker maps tool-name and keywords to character"
```

---

## Task 5: Character store (Zustand)

**Files:**
- Create: `src/hooks/use-character-store.ts`

- [ ] **Step 1: Find an existing Zustand store to mirror its pattern**

Run: `grep -l "create<\|createStore" /Users/mini/hermes-workspace/src/hooks/*.ts | head -3`

Read one of the matches to copy its conventions (import style, store factory style).

- [ ] **Step 2: Create the store**

```typescript
import { create } from 'zustand'
import type { SpeakerId } from '@/screens/chat/components/character-pane.utils'
import { DEFAULT_SPEAKER, SPEAKER_MAP } from '@/screens/chat/components/character-pane.utils'

type CharacterStatus = 'idle' | 'thinking' | 'talking'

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

export function useCurrentSpeaker() {
  const id = useCharacterStore((s) => s.currentSpeakerId)
  return SPEAKER_MAP[id]
}
```

- [ ] **Step 3: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`
Expected: no errors in the new file.

- [ ] **Step 4: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/hooks/use-character-store.ts
git commit -m "feat(chat): character store (current speaker + status)"
```

---

## Task 6: CharacterPane desktop component

**Files:**
- Create: `src/screens/chat/components/character-pane.tsx`

- [ ] **Step 1: Create the component**

```tsx
import { motion, AnimatePresence } from 'motion/react'
import { useCharacterStore, useCurrentSpeaker } from '@/hooks/use-character-store'

export function CharacterPane() {
  const speaker = useCurrentSpeaker()
  const status = useCharacterStore((s) => s.status)

  const bobDuration = status === 'thinking' ? 1.8 : 3.5
  const talkingPulse = status === 'talking' ? { scale: [1, 1.02, 1] } : {}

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
            ...talkingPulse,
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
        <div className="text-sm font-semibold" style={{ color: 'var(--speaker-accent)' }}>
          {speaker.name}
        </div>
        <div className="text-[11px] text-muted-foreground tracking-wide uppercase">
          {speaker.role}
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`
Expected: no errors in the new file. If `motion/react` import is wrong (depends on installed motion version), switch to `import { motion, AnimatePresence } from 'motion'` and re-run.

- [ ] **Step 3: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/character-pane.tsx
git commit -m "feat(chat): CharacterPane desktop component with idle/thinking/talking animations"
```

---

## Task 7: CharacterStickerMobile component

**Files:**
- Create: `src/screens/chat/components/character-sticker-mobile.tsx`

- [ ] **Step 1: Create the component**

```tsx
import { useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { useCurrentSpeaker } from '@/hooks/use-character-store'

export function CharacterStickerMobile() {
  const speaker = useCurrentSpeaker()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="md:hidden absolute top-4 right-4 z-20 w-20 h-20 rounded-full overflow-hidden border-2 shadow-lg pointer-events-auto"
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
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={speaker.portrait}
                alt={speaker.name}
                className="w-40 h-40 object-contain object-bottom mx-auto"
                draggable={false}
              />
              <div className="mt-4 text-lg font-semibold" style={{ color: speaker.accent }}>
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
```

- [ ] **Step 2: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`
Expected: no errors in the new file.

- [ ] **Step 3: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/character-sticker-mobile.tsx
git commit -m "feat(chat): CharacterStickerMobile (mobile fallback)"
```

---

## Task 8: Wire CharacterPane + Sticker into chat-screen.tsx

**Files:**
- Modify: `src/screens/chat/chat-screen.tsx`

- [ ] **Step 1: Inspect the current layout structure**

Run: `grep -n "return\s*(\|className=\"flex\|<ChatMessageList\|<ChatComposer" /Users/mini/hermes-workspace/src/screens/chat/chat-screen.tsx | head -20`

Identify the JSX block that wraps the message list and composer. Read the surrounding 30-40 lines.

- [ ] **Step 2: Wrap message list + composer with a flex row and insert CharacterPane**

The chat-screen.tsx renders a column (header on top, list below, composer at bottom). The new structure:

```
<column>
  <header />
  <row>
    <CharacterPane />      {/* desktop only — `hidden md:flex` inside the component */}
    <column class="flex-1 relative">
      <CharacterStickerMobile />   {/* mobile only — `md:hidden` inside the component */}
      <ChatMessageList />
      <ChatComposer />
    </column>
  </row>
</column>
```

Concretely: locate the JSX wrapper that currently contains `<ChatMessageList />` and `<ChatComposer />`. Wrap that block in:

```tsx
<div className="flex flex-1 min-h-0 overflow-hidden">
  <CharacterPane />
  <div className="relative flex-1 min-w-0 flex flex-col min-h-0">
    <CharacterStickerMobile />
    {/* existing message list + composer go here, unchanged */}
  </div>
</div>
```

Add the imports at the top of the file:

```tsx
import { CharacterPane } from './components/character-pane'
import { CharacterStickerMobile } from './components/character-sticker-mobile'
```

- [ ] **Step 3: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`
Expected: no new errors.

- [ ] **Step 4: Visual smoke check**

Run: `cd /Users/mini/hermes-workspace && pnpm dev` (in background or another terminal).
Open http://localhost:3000/chat/main in a browser. Confirm: character pane visible on left with Mini CEO portrait by default, bobbing gently. Resize window below 768px: pane disappears, sticker appears top-right.

- [ ] **Step 5: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/chat-screen.tsx
git commit -m "feat(chat): mount CharacterPane (desktop) + Sticker (mobile) in chat-screen"
```

---

## Task 9: Drive speaker from assistant messages

**Files:**
- Modify: `src/screens/chat/chat-screen.tsx`

- [ ] **Step 1: Find the message-stream effect**

Run: `grep -n "useEffect\|messages\[\|streamingStatus\|lastMessage" /Users/mini/hermes-workspace/src/screens/chat/chat-screen.tsx | head -20`

Identify the place where the most recent assistant message becomes known (typically a `useEffect` watching `messages`).

- [ ] **Step 2: Add a useEffect that resolves the speaker on each new assistant message**

Near the existing message-watching effect, add:

```tsx
import { useEffect } from 'react'
import { resolveSpeaker } from './components/character-pane.utils'
import { useCharacterStore } from '@/hooks/use-character-store'

// inside the component:
const setSpeaker = useCharacterStore((s) => s.setSpeaker)
const setStatus = useCharacterStore((s) => s.setStatus)

useEffect(() => {
  const lastAssistant = [...messages].reverse().find((m) => m?.role === 'assistant')
  if (!lastAssistant) return
  const lastUser = [...messages].reverse().find((m) => m?.role === 'user')
  const userText = lastUser?.content
    ?.map((c) => (c as { text?: string }).text ?? '')
    .join(' ')
  const speaker = resolveSpeaker(lastAssistant, userText)
  setSpeaker(speaker.id)
}, [messages, setSpeaker])

useEffect(() => {
  if (streamingStatus === 'streaming') {
    const hasText = Boolean(lastAssistantText && lastAssistantText.length > 0)
    setStatus(hasText ? 'talking' : 'thinking')
  } else {
    setStatus('idle')
  }
}, [streamingStatus, lastAssistantText, setStatus])
```

Variable names (`messages`, `streamingStatus`, `lastAssistantText`) must match what already exists in `chat-screen.tsx`. If a streaming-status state name differs, use the actual name; if a "last assistant text" value isn't held in a variable, derive it inline from `messages`.

- [ ] **Step 3: Typecheck and visual smoke**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`

In dev server, send a message that triggers a code tool call → speaker should crossfade to CTO. Send a message with "design an icon" → Designer. Send "research X" → Researcher.

- [ ] **Step 4: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/chat-screen.tsx
git commit -m "feat(chat): drive speaker + status from assistant messages and stream state"
```

---

## Task 10: Bubble accent in message-item.tsx

**Files:**
- Modify: `src/screens/chat/components/message-item.tsx`

- [ ] **Step 1: Find the assistant bubble container**

Run: `grep -n "MessageContent\|className=.*bubble\|role === 'assistant'" /Users/mini/hermes-workspace/src/screens/chat/components/message-item.tsx | head -20`

Identify the JSX block where the assistant bubble is rendered.

- [ ] **Step 2: Wire speaker accent into the assistant bubble**

At the top of `message-item.tsx`, add:

```tsx
import { useCurrentSpeaker } from '@/hooks/use-character-store'
```

Inside the component, near the other hooks:

```tsx
const speaker = useCurrentSpeaker()
```

On the assistant bubble's outermost wrapper, add an inline style:

```tsx
style={{
  ...existingStyleIfAny,
  borderColor: 'color-mix(in oklab, var(--border) 70%, ' + speaker.accent + ' 30%)',
}}
```

If the bubble currently has no border, add `border` to the className and `borderColor` via the style above.

Also wrap the bubble in `motion.div` (replacing whatever `div` wrapper is there) for the spring entrance:

```tsx
import { motion } from 'motion/react'

<motion.div
  initial={{ opacity: 0, y: 6 }}
  animate={{ opacity: 1, y: 0 }}
  transition={{ type: 'spring', stiffness: 300, damping: 25, mass: 0.6 }}
  ...rest
>
```

Only apply the motion wrapper to the *new* message; if it animates on every re-render, gate with a one-shot ref or pass `layout={false}` and check React keys.

- [ ] **Step 3: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`

- [ ] **Step 4: Run existing tests**

Run: `cd /Users/mini/hermes-workspace && pnpm exec vitest run src/screens/chat/components/message-item.test.ts`
Expected: existing tests still pass.

- [ ] **Step 5: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/message-item.tsx
git commit -m "feat(chat): assistant bubble accent + motion spring entrance"
```

---

## Task 11: Streaming smoothness — word tick + opacity fade

**Files:**
- Modify: `src/screens/chat/components/message-item.tsx`

- [ ] **Step 1: Tighten word-tick constants**

Edit `src/screens/chat/components/message-item.tsx` line 29-30:

Replace:
```tsx
const WORDS_PER_TICK = 4
const TICK_INTERVAL_MS = 50
```

With:
```tsx
const WORDS_PER_TICK = 2
const TICK_INTERVAL_MS = 30
```

- [ ] **Step 2: Wrap revealed text segments with opacity-fade spans**

Find the place where revealed text is rendered (look for `revealedText`, `revealedWords`, or where the reveal-state value is interpolated into JSX — search `grep -n "reveal" /Users/mini/hermes-workspace/src/screens/chat/components/message-item.tsx`).

Wrap the streaming-revealed substring in `<span className="reveal-word">…</span>`. Add a `<style>` block (or extend tailwind classes) so:

```css
.reveal-word {
  opacity: 0;
  animation: reveal-fade 80ms forwards;
}
@keyframes reveal-fade {
  to { opacity: 1; }
}
```

If the file currently emits prose as one large markdown string, the simplest place to add this is the streaming-text branch only (the branch that runs while a message is still being streamed) — preserve the markdown render unchanged for finalized messages.

- [ ] **Step 3: Run existing message-item tests**

Run: `cd /Users/mini/hermes-workspace && pnpm exec vitest run src/screens/chat/components/message-item.test.ts`
Expected: pass. If any assertion depended on the old `WORDS_PER_TICK` cadence, update it to the new value.

- [ ] **Step 4: Visual check**

In dev server, send a long-response prompt and observe the stream — text should appear ~67 wpm with a soft per-word fade, instead of hard appends every 50ms.

- [ ] **Step 5: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/message-item.tsx
git commit -m "perf(chat): finer word-tick + per-word opacity fade for smoother streaming"
```

---

## Task 12: Scroll smoothness — rAF-coalesced scrollToBottom

**Files:**
- Modify: `src/screens/chat/components/chat-message-list.tsx`

- [ ] **Step 1: Add rAF-coalesce wrapper around scrollToBottom**

In `chat-message-list.tsx`, after the `scrollToBottom` definition (around line 772-781), add:

```tsx
const scrollRequestFrameRef = useRef<number | null>(null)

const requestScrollToBottom = useCallback(function requestScrollToBottom(
  behavior: ScrollBehavior = 'auto',
) {
  if (scrollRequestFrameRef.current != null) return
  scrollRequestFrameRef.current = window.requestAnimationFrame(() => {
    scrollRequestFrameRef.current = null
    scrollToBottom(behavior)
  })
}, [scrollToBottom])
```

- [ ] **Step 2: Route streaming-driven auto-scroll through the coalesced helper**

Search the file for call sites of `scrollToBottom(` and audit each:

Run: `grep -n "scrollToBottom" /Users/mini/hermes-workspace/src/screens/chat/components/chat-message-list.tsx`

For call sites inside scroll-during-stream effects (especially the `useEffect` around line 1420-1445 that already wraps in `requestAnimationFrame`), replace direct `requestAnimationFrame(() => scrollToBottom(...))` with `requestScrollToBottom(...)`. Leave non-streaming call sites alone (e.g., initial scroll on mount, scroll-to-message-by-id navigation — those want imperative behavior).

- [ ] **Step 3: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`

- [ ] **Step 4: Visual check**

In dev server, send a long-response prompt. Observe: scroll should track smoothly without "tugging" or "stepping" as content grows.

- [ ] **Step 5: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/chat-message-list.tsx
git commit -m "perf(chat): rAF-coalesce stream-driven scrollToBottom"
```

---

## Task 13: Composer responsiveness — useDeferredValue + memo slash menu

**Files:**
- Modify: `src/screens/chat/components/chat-composer.tsx`

- [ ] **Step 1: Find the text-state and the slash menu**

Run: `grep -n "useState.*text\|SlashCommandMenu\|slash-command\|setText\b" /Users/mini/hermes-workspace/src/screens/chat/components/chat-composer.tsx | head -20`

Identify:
- The `useState` that holds composer text (typically `const [text, setText] = useState('')` or similar)
- The slash-menu component import and the place it's rendered

- [ ] **Step 2: Apply useDeferredValue**

Where the text state passes into the slash-menu component (or into a function that parses for slash commands), wrap the prop with `useDeferredValue`:

```tsx
import { useDeferredValue } from 'react'

const deferredText = useDeferredValue(text)

// later:
<SlashCommandMenu queryText={deferredText} ... />
```

The textarea itself continues to read `text` directly so keystrokes stay fully reactive.

- [ ] **Step 3: Memoize the slash menu component**

Open whatever file defines `SlashCommandMenu` (a separate component file in `src/components/` — find with `grep -rn "export.*SlashCommandMenu" /Users/mini/hermes-workspace/src/components/`).

Wrap its export:

```tsx
import { memo } from 'react'

function SlashCommandMenuComponent(props: SlashCommandMenuProps) { ... }
export const SlashCommandMenu = memo(SlashCommandMenuComponent)
```

- [ ] **Step 4: Typecheck**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`

- [ ] **Step 5: Visual check**

In dev server during a heavy-streaming response, type rapidly in the composer. Keystrokes should remain visually instant.

- [ ] **Step 6: Commit**

```bash
cd /Users/mini/hermes-workspace
git add src/screens/chat/components/chat-composer.tsx src/components/slash-command-menu.tsx
git commit -m "perf(chat): useDeferredValue + memo slash menu for composer responsiveness"
```

---

## Task 14: Full-suite verification

- [ ] **Step 1: Run the full test suite**

Run: `cd /Users/mini/hermes-workspace && pnpm exec vitest run`
Expected: all tests pass. If a pre-existing failure surfaces that's unrelated to this work, note it and continue. If a test that was passing before now fails, fix it.

- [ ] **Step 2: Run typecheck across the whole repo**

Run: `cd /Users/mini/hermes-workspace && pnpm exec tsc --noEmit`
Expected: no new errors compared to the pre-change baseline.

- [ ] **Step 3: Run lint**

Run: `cd /Users/mini/hermes-workspace && pnpm lint`
Expected: no new errors.

- [ ] **Step 4: End-to-end manual smoke**

In a running dev server (`pnpm dev`), test:
- Open `/chat/main` — Mini CEO portrait visible left, name plate below, bobbing
- Send a code prompt ("edit chat-screen.tsx") — speaker crossfades to CTO (blue accent)
- Send a design prompt ("design an icon") — speaker crossfades to Designer (pink accent)
- Send a research prompt ("research market trends") — speaker crossfades to Researcher (purple accent)
- Send a writing prompt ("draft a blog post") — speaker crossfades to Writer (green accent)
- Send a marketing prompt ("draft a tweet campaign") — speaker crossfades to Marketing (orange accent)
- Send a planning prompt ("help me plan Q3") — stays at / returns to Mini CEO (yellow accent)
- During each stream, the portrait should pulse (talking) and sparkle particles drift around — sparkle is added in this flow only via the bubble-side effects; the pane itself bobs faster while talking
- Stream text — no visible stutter, words fade in instead of pop
- Scroll up mid-stream — auto-scroll stops; scroll back to bottom — auto-scroll resumes
- Type in composer during a streaming response — no input lag
- Resize browser to <768px — pane disappears, 80×80 sticker appears top-right; tap → modal with portrait

Document any deviations from expected in a note. If all axes pass: ship.

- [ ] **Step 5: Final commit if any verification touch-ups were needed; otherwise note the run results in the plan and stop**

```bash
cd /Users/mini/hermes-workspace
git log --oneline -16   # confirm all task commits land in order
```
