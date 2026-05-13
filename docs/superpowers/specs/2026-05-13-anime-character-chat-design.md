# Anime Character Chat (Visual-Novel Style)

- **Date:** 2026-05-13
- **Status:** Approved (Vow, "เอาอันที่มันจะดีที่สุดอ่ะ", "ลุยเลย", "เขียนไปเลย รันไปเลยทำไปเลย")
- **Goal:** Replace the plain `/chat/$sessionKey` surface in hermes-workspace with a visual-novel layout: a persistent animated character portrait on the left, message stream + composer on the right. The character switches based on which skill/topic the assistant is responding to, reusing six PNGs already drawn for `~/Projects/agent-dashboard`. Also wire in streaming + auto-scroll + animation polish so the surface stops feeling like a 2010 chat box.

## Why this exists

Vow's three-surface personal hub (`/me`, `/hub`, `/chat` via `/chat/$sessionKey`) lives in `hermes-workspace`. The first two surfaces are visually rich (bento grid, banners, per-widget covers, color gradients, stickers). The chat surface — which sits between `/me` and `/files` in the sidebar — is plain bubble chat with generic `AssistantAvatar` / `UserAvatar`, the same `Markdown` / `CodeBlock` patterns, and a word-tick streaming renderer (`WORDS_PER_TICK=4, TICK_INTERVAL_MS=50` at `src/screens/chat/components/message-item.tsx:29-30`).

Vow's own description of the pain (2026-05-13): "Input latency, Animation / transition, Scroll / auto-scroll, Streaming ของคำตอบกระตุก, การพูดคุย บางทีโหลดช้า ข้อความมันไม่ลื่นดูไม่คลีน ดูยังเหมือนห้องแชทเก่าๆสมัยก่อน ดูไม่ทันสมัย อยากให้พัฒนาเยอะๆส่วนนี้." Two axes are at play: **aesthetic** (looks dated, generic) and **smoothness** (streaming chunks visibly jump, transitions feel mechanical).

The user-visible mental model is "I'm talking to one of six anime-styled characters." Skill/topic determines which character is on stage — Mini CEO for planning, CTO for code, Designer for visual work, Marketing for social, Researcher for analysis, Writer for prose.

## Scope

### In scope

- New `CharacterPane` component (~35% width on desktop) anchored left of the existing message list
- Character resolution from Hermes skill metadata + keyword fallback
- Idle / thinking / talking / switch animations using the `motion` lib (already a dep)
- Bubble accent colors per speaker, sampled from `agent-dashboard/index.html` palette
- Streaming smoothness: finer word-tick + opacity fade-in per word
- Auto-scroll polish during stream: rAF-batched, respect existing `stickToBottomRef`
- Composer responsiveness: `useDeferredValue` on text state, memoize slash-menu rendering
- Mobile (`<768px`) fallback: character collapses to 80×80 sticker top-right of message area, modal on tap
- Reuse PNGs from `~/Projects/agent-dashboard/char-*.png` via copy into `public/characters/`

### Out of scope (deferred)

- Live2D / Cubism SDK integration
- Commissioning new artwork or generating sprite-state variants (idle vs talking vs thinking poses) — one pose per character is enough for v1; fake life via motion is the bargain
- User-side avatar / portrait — user bubble stays right-aligned and plain
- Editing `chat-sidebar.tsx` (sessions list stays as-is)
- Editing `/terminal`'s embedded chat companion (different surface, different audience)
- "Theater mode" toggle (full-screen VN) — can be a Phase 2 if Vow wants it
- Manual speaker override dropdown — speaker is auto-resolved; if the resolver is wrong the fix is to extend the mapping, not add a UI knob
- Sound effects / voice / TTS

## Architecture

### High-level layout

Desktop (≥768px):

```
┌──────────────────────────────────────────────────────────────────────┐
│ chat-sidebar │  ┌── CharacterPane ──┐  chat-header (model, actions) │
│  (existing,  │  │                   │ ──────────────────────────────│
│   unchanged) │  │                   │  ┌─ assistant bubble ──────┐ │
│              │  │   PNG portrait,   │  │ accent-colored tail ⇠   │ │
│              │  │   motion bob +    │  └─────────────────────────┘ │
│              │  │   sparkle on      │                ┌─ user ────┐ │
│              │  │   stream chunk    │                │ bubble    │ │
│              │  │                   │                └───────────┘ │
│              │  │  ── name plate ── │  ┌─ assistant bubble ──────┐ │
│              │  │  "Mini · CEO"     │  │ ...                     │ │
│              │  │  ● Opus 4.7       │  └─────────────────────────┘ │
│              │  └───────────────────┘ ─ scroll-anchor ──────────── │
│              │                          ┌── chat-composer ──────┐ │
│              │                          │ talk to Mini...       │ │
│              │                          └───────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
                ←  35%  →   ←──────────  65%  ──────────→
```

Mobile (<768px): CharacterPane is *not* a pane — it becomes a `position: absolute` 80×80 sticker pinned to top-right of the scroll viewport. Tap → modal with full portrait + name plate + accent. Idle animation continues; sparkle is suppressed (perf + battery).

### File changes

New files:

- `src/screens/chat/components/character-pane.tsx` — the pane itself; props: `{ activeSpeaker, status }`; renders portrait + name plate, owns animation state
- `src/screens/chat/components/character-pane.utils.ts` — `resolveSpeaker(message, activeSkillIds): SpeakerProfile` + the `SPEAKER_MAP` constant + keyword regex fallback
- `src/screens/chat/components/character-pane.utils.test.ts` — unit tests for resolver (existing convention: `.test.ts` files alongside the unit, testing pure logic — see `chat-screen-utils.test.ts`, `message-item.test.ts`)
- `src/hooks/use-character-store.ts` — Zustand store: `{ currentSpeakerId, transitionState, setSpeaker(id, reason) }`; keeps last speaker through reloads via in-memory only (no persistence — speaker recomputes from messages on mount)
- `public/characters/mini-ceo.png`, `cto.png`, `writer.png`, `designer.png`, `marketing.png`, `researcher.png` — copied from `~/Projects/agent-dashboard/char-*.png`
- `src/screens/chat/components/character-sticker-mobile.tsx` — the 80×80 mobile variant

Modified files:

- `src/screens/chat/chat-screen.tsx` — wrap the existing message-list + composer in a flex row; insert `<CharacterPane />` as the left sibling. No logic changes to the message-list / composer themselves at this level.
- `src/screens/chat/components/message-item.tsx` — wire speaker accent into bubble border/tail; tweak `WORDS_PER_TICK` and `TICK_INTERVAL_MS`; add per-word opacity fade
- `src/screens/chat/components/message-item.test.ts` — extend to cover new accent application
- `src/screens/chat/components/chat-composer.tsx` — `useDeferredValue(text)` for the slash-menu trigger path; `React.memo` the slash menu; placeholder string reads from `use-character-store`
- `src/screens/chat/components/chat-message-list.tsx` — rAF-batch the auto-scroll during streaming so growing content doesn't keep re-firing `scrollTo`; existing near-bottom logic (`stickToBottomRef`, `NEAR_BOTTOM_THRESHOLD`) is kept

### Speaker resolution

Hermes ships skill metadata in message responses (the agent emits a `skill_invocations` array or similar in the assistant message kind — exact shape to verify in `chat-events.ts` during implementation). The resolver runs in this order:

1. **Skill metadata first.** If the message has skill invocations, match the first invocation's category against `SPEAKER_MAP`:
   - `code` | `files` | `devops` | `github` | `terminal` → CTO
   - `creative` | `design` | `media` (visual) → Designer
   - `social` | `marketing` | `twitter` | `youtube` → Marketing
   - `research` | `web-search` | `colosseum-copilot` → Researcher
   - `email` | `notes` | `reminders` | `writing` → Writer
   - **default / planning / unknown** → Mini CEO
2. **Keyword fallback** on the user prompt that triggered the message. Regex over a curated wordlist per category. Same priority order; first match wins.
3. **No match** → Mini CEO. Mini is the "general manager" and the safe default.

The resolver is pure — given `(message, activeSkillIds)` it returns the same `SpeakerProfile`. The store records the *current* speaker; the resolver is called on each new assistant message and the store updates only on transition (skill changed). Mid-message speaker changes are disallowed: once `currentSpeakerId` is set for a message, the first chunk locks it.

`SpeakerProfile`:

- `id: 'mini-ceo' | 'cto' | 'designer' | 'marketing' | 'researcher' | 'writer'`
- `name: string` (display name, e.g., "Mini")
- `role: string` (subtitle, e.g., "CEO")
- `accent: string` (hex, sampled from agent-dashboard)
- `portrait: string` (URL to `/characters/<id>.png`)

Accent colors, sampled directly from `agent-dashboard/index.html:8-24`:

- Mini CEO → `#e8c45a` (warm yellow)
- CTO → `#7eb8d4` (blue)
- Writer → `#8bc4a0` (green)
- Designer → `#e8879a` (pink)
- Marketing → `#e8945a` (orange)
- Researcher → `#b08cc8` (purple)

### Sprite & animation strategy

One PNG per character, faked into life by `motion`:

- **idle** — `y: [-4, 0, -4]` over 3.5s, infinite, easeInOut. Phase offset per character so they're not all bobbing in sync (used for mobile sticker too).
- **thinking** — when message is awaiting first chunk: bob accelerates (1.8s period), three `…` particles fade-loop above the head. Driver: `useChatStatus()` returning `'thinking'` for sessions in pending state.
- **talking** — when stream chunks are arriving: `scale: [1, 1.02, 1]` pulse, ~200ms per pulse, retriggered each chunk. Throttled so back-to-back chunks don't queue overlapping pulses (`requestAnimationFrame` gate).
- **switch** — speaker change: 250ms crossfade between portraits + 8px slide-in from left for the incoming portrait. `AnimatePresence` from motion.
- **sparkle** — on chunk arrival, emit 1-2 small sparkle elements at random offsets around the head, fade out over 600ms. This serves a double purpose: aesthetic AND it gives the eye something to lock onto, masking perceived stutter when chunks land unevenly.

CSS / class strategy:

- Pane background: dark gradient. The accent colors above (`#e8c45a`, `#7eb8d4`, etc.) are inlined as constants in `character-pane.utils.ts` since they're sampled from `agent-dashboard` and don't currently exist in the workspace's Tailwind theme. The pane's surrounding chrome (border, name plate background) uses existing workspace tokens (`bg-card`, `border-border/15`, etc.) so it inherits the rest of the workspace's theme.
- Name plate: glass card pattern matching `/me` widget covers — `backdrop-blur` + `border-warm/15` + `rounded-2xl`.

### Smoothness fixes

Four pains, four fixes. Each entry lists where in the existing code it lives and the change.

- **Stream stutter** — `message-item.tsx:29-30, 1750-1775`. Change `WORDS_PER_TICK 4→2`, `TICK_INTERVAL_MS 50→30`. Wrap revealed words in spans with `transition: opacity 80ms; opacity 0→1` on mount. The 2-words-per-30ms cadence is ~67 words/sec, smoother than Claude's natural chunk arrival; the buffer-then-reveal logic already in `message-item.tsx` absorbs the gap.
- **Scroll jump during stream** — `chat-message-list.tsx:772-781, 1420-1445`. Existing `scrollToBottom` is called from rAF in some paths but not all. Introduce a single rAF-gated `requestScrollToBottom()` helper that coalesces multiple requests inside the same frame, and route every auto-scroll call site through it. Existing near-bottom logic (`stickToBottomRef`, `NEAR_BOTTOM_THRESHOLD`, `wasScrollingUp`) is preserved verbatim.
- **Bubble entrance feels mechanical** — new bubble mount path inside `message-item.tsx`. Wrap the bubble container with `motion.div` using spring `{stiffness: 300, damping: 25, mass: 0.6}`, animating `opacity 0→1` and `y: 6→0`. No stagger between messages; one-at-a-time arrival is realistic and avoids visual congestion.
- **Composer input lag during streaming** — `chat-composer.tsx` (~2767 LOC). Apply `useDeferredValue` to the text-state that feeds the slash-menu detector. Wrap the slash menu component with `React.memo`. Goal: keystroke handler in the textarea never blocks on slash-menu reparse during heavy assistant streaming.

The `useChatSettingsStore` already exposes `selectChatProfileDisplayName` etc.; the character store is *additional* state, not a replacement.

### Mobile

`useMediaQuery('(max-width: 767px)')` switches between `<CharacterPane />` and `<CharacterStickerMobile />`. The latter:

- 80×80px, absolutely positioned `top: 16px; right: 16px` within the scroll viewport (so it scrolls slightly with content, doesn't cover the composer)
- Idle bob continues
- No sparkle, no thinking particles (battery + density)
- Tap → modal with portrait + name plate + accent line; tap outside or back gesture closes
- Switch transition: simple opacity crossfade (no slide)

The existing `mobile-hamburger-menu.tsx`, `mobile-prompt`, `mobile-tab-bar.tsx` are not touched.

## Testing

- `character-pane.utils.test.ts` — resolver: 6 happy-path tests (one per character via skill metadata), 6 keyword-fallback tests, 1 default-to-Mini test
- `message-item.test.ts` — extend the existing file to verify accent class application from a fake speaker prop, and to verify the new word-tick constants don't break the existing reveal logic
- `chat-screen-utils.test.ts` — extend if new pure utils are added (e.g., `requestScrollToBottom`'s rAF-coalesce helper if extracted as a pure function)
- Manual verification (no e2e infra added): `pnpm dev` on the workspace, click through a session that fires a code skill (e.g., file edit), a design skill (e.g., excalidraw), a research skill — speaker switches with crossfade. Verify desktop layout in the browser at full width, then resize to <768px to confirm the mobile sticker variant takes over.

No new e2e test infra. Existing `vitest run` covers unit/component layer.

## Risks and rollout

- **Risk: skill metadata shape unknown.** The exact field name in `chat-events.ts` may be `skill_invocations`, `tool_calls`, or something else. Mitigation: spike one read of `chat-events.ts` early in implementation; if the shape isn't there, fall back to keyword-only resolution and file a Phase 2 ticket to thread skill metadata through.
- **Risk: 6 PNGs aren't fully transparent or are wrong size.** They were drawn for the agent-dashboard's `120×120` `object-fit: contain` style. The pane is taller (~70vh on desktop). Mitigation: render at native aspect ratio bottom-anchored on a gradient background — if the character is cropped at the chest that's actually canonical VN framing.
- **Risk: `motion` lib bundle size.** Already a dep; no additional cost.
- **Risk: keyword fallback resolves wrongly.** Mini CEO is the default — wrong-keyword resolution will still surface *a* character, never crash. Phase 2 can refine the wordlist.

No feature flag. The change is a CSS / layout / animation polish on top of existing data flow — rolling back means reverting the commit.

## Phase 2 candidates (not in this spec)

- Generate per-character sprite states (talking-mouth-open, thinking-finger-on-chin, error-sweat-drop) via ChatGPT image gen, swap based on `talking` / `thinking` / error states
- Theater mode toggle (full-screen VN with dialog box at bottom)
- Manual "who do you want to talk to" selector
- Per-session locked speaker (override auto-resolve for the whole session)
- TTS / character voice
