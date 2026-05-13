import { describe, it, expect } from 'vitest'
import { resolveSpeaker } from './character-pane.utils'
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
