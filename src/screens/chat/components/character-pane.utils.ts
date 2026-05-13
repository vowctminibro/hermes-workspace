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

type ToolRule = { match: RegExp; speaker: SpeakerId }

const TOOL_RULES: Array<ToolRule> = [
  {
    match:
      /^(edit_|write_|read_|bash|shell|grep|find|github|git_|file_|files_|devops|terminal)/i,
    speaker: 'cto',
  },
  {
    match: /^(canva|excalidraw|p5js|image_|design_|figma|tldraw)/i,
    speaker: 'designer',
  },
  {
    match: /^(twitter|x_post|youtube|tiktok|social|marketing|campaign)/i,
    speaker: 'marketing',
  },
  {
    match: /^(web_search|search_web|research|colosseum|brave_search|fetch_url)/i,
    speaker: 'researcher',
  },
  {
    match: /^(email_|gmail_|notes_|reminders_|write_doc|draft_)/i,
    speaker: 'writer',
  },
]

type KeywordRule = { match: RegExp; speaker: SpeakerId }

// Order matters — first match wins. Marketing comes last because its
// keywords (post, market, launch) overlap with writer ("blog post") and
// researcher ("market trends"). Researcher and Writer get pulled forward.
const KEYWORD_RULES: Array<KeywordRule> = [
  {
    match: /\b(code|refactor|build|deploy|debug|compile|bug|rebuild)\b/i,
    speaker: 'cto',
  },
  {
    match: /\b(design|icon|color|ui|ux|figma|canva|mockup|wireframe|logo)\b/i,
    speaker: 'designer',
  },
  {
    match: /\b(research|analyze|trends?|investigate|vet)\b/i,
    speaker: 'researcher',
  },
  {
    match: /\b(blog|article|copy|email|note|reminder)\b/i,
    speaker: 'writer',
  },
  {
    match: /\b(tweet|campaign|hashtag|caption|marketing|announce|launch)\b/i,
    speaker: 'marketing',
  },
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
