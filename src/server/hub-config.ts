/**
 * Read / write the user's Hermes Hub config at ~/.hermes/hub.yaml.
 *
 * The file is the single source of truth for user-curated widgets
 * (current focus, identity links, tools, communities, goals, …). Keeping
 * it as YAML lets the user edit it by hand AND lets the workspace UI
 * persist inline edits — both write through the same parser.
 *
 * `parseDocument` (not `parse`) is used so we can preserve comments and
 * formatting on round-trip. Inline edits should not erase the helpful
 * comment scaffold the seed file ships with.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseDocument, isMap, isSeq, YAMLMap, type Document } from 'yaml'

export type HubConfigShape = {
  current_focus?: {
    title?: string
    description?: string
    updated_at?: string
  }
  identity?: {
    display_name?: string
    bio?: string
    avatar_url?: string
    status?: string
    links?: Array<{ label?: string; url?: string; icon?: string }>
  }
  tools?: Array<{ name?: string; category?: string; note?: string }>
  work_categories?: Array<{
    name?: string
    description?: string
    status?: string
  }>
  communities?: Array<{ name?: string; role?: string; url?: string }>
  goals?: {
    this_week?: Array<string>
    long_term?: Array<string>
  }
  subscriptions?: Array<{ name?: string; cost?: string; renews?: string }>
  events?: Array<{
    date?: string
    time?: string
    title?: string
    description?: string
  }>
  // Decorative — banner spans the whole /me page; widget_covers maps a
  // widget id ("profile", "tools", "communities", …) to an image URL
  // (typically /api/hub-images/<filename> from the upload endpoint).
  banner_image_url?: string
  widget_covers?: Record<string, string>
  // Free-form mood-board stickers placed on top of the /me layout.
  // Coordinates are in pixels relative to the /me content column's
  // top-left; rotation in degrees; z is z-index for layering.
  decorations?: Array<{
    id?: string
    image_url?: string
    x?: number
    y?: number
    width?: number
    rotation?: number
    z?: number
  }>
}

function hubConfigPath(): string {
  const hermesHome = process.env.HERMES_HOME || join(homedir(), '.hermes')
  return join(hermesHome, 'hub.yaml')
}

/**
 * Empty-but-valid scaffold returned when hub.yaml doesn't exist yet.
 * The widgets all gracefully render placeholders for missing fields.
 */
function emptyConfig(): HubConfigShape {
  return {
    current_focus: { title: '', description: '', updated_at: '' },
    identity: {
      display_name: '',
      bio: '',
      avatar_url: '',
      status: '',
      links: [],
    },
    tools: [],
    work_categories: [],
    communities: [],
    goals: { this_week: [], long_term: [] },
    subscriptions: [],
    events: [],
    banner_image_url: '',
    widget_covers: {},
    decorations: [],
  }
}

export function readHubConfig(): HubConfigShape {
  const path = hubConfigPath()
  if (!existsSync(path)) return emptyConfig()
  try {
    const raw = readFileSync(path, 'utf8')
    const doc = parseDocument(raw)
    const data = doc.toJSON() as HubConfigShape | null
    return { ...emptyConfig(), ...(data ?? {}) }
  } catch (err) {
    console.error('[hub-config] failed to parse', err)
    return emptyConfig()
  }
}

/**
 * Whitelist of paths the inline-edit endpoint is allowed to touch. We
 * never let arbitrary keys be overwritten by an HTTP caller — that's
 * how you let a stray fetch nuke the user's config schema.
 *
 * Each path also declares the shape we accept so a malformed POST
 * (object where a string is expected, etc.) doesn't corrupt the yaml.
 */
type EditableShape =
  | 'string'
  | 'string-array'
  | 'link-array'
  | 'tool-array'
  | 'work-category-array'
  | 'community-array'
  | 'subscription-array'
  | 'event-array'
  | 'decoration-array'

const EDITABLE_PATHS: Record<string, EditableShape> = {
  'current_focus.title': 'string',
  'current_focus.description': 'string',
  'identity.display_name': 'string',
  'identity.bio': 'string',
  'identity.avatar_url': 'string',
  'identity.status': 'string',
  'identity.links': 'link-array',
  tools: 'tool-array',
  work_categories: 'work-category-array',
  communities: 'community-array',
  'goals.this_week': 'string-array',
  'goals.long_term': 'string-array',
  subscriptions: 'subscription-array',
  events: 'event-array',
  banner_image_url: 'string',
  'widget_covers.profile': 'string',
  'widget_covers.links': 'string',
  'widget_covers.tools': 'string',
  'widget_covers.work_categories': 'string',
  'widget_covers.communities': 'string',
  'widget_covers.goals': 'string',
  'widget_covers.subscriptions': 'string',
  'widget_covers.schedule': 'string',
  decorations: 'decoration-array',
}

export function isEditablePath(path: string): boolean {
  return Object.prototype.hasOwnProperty.call(EDITABLE_PATHS, path)
}

function isStringArray(v: unknown): v is Array<string> {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

function isDecorationArray(v: unknown): boolean {
  if (!Array.isArray(v)) return false
  return v.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return false
    }
    const e = entry as Record<string, unknown>
    const stringKeys = ['id', 'image_url'] as const
    for (const key of stringKeys) {
      if (e[key] !== undefined && typeof e[key] !== 'string') return false
    }
    const numberKeys = ['x', 'y', 'width', 'rotation', 'z'] as const
    for (const key of numberKeys) {
      if (e[key] !== undefined && typeof e[key] !== 'number') return false
    }
    const allowed = new Set([...stringKeys, ...numberKeys])
    for (const key of Object.keys(e)) {
      if (!allowed.has(key as (typeof stringKeys)[number] | (typeof numberKeys)[number])) {
        return false
      }
    }
    return true
  })
}

function isObjArrayWithKeys(
  v: unknown,
  required: ReadonlyArray<string>,
  optional: ReadonlyArray<string> = [],
): boolean {
  if (!Array.isArray(v)) return false
  const allowed = new Set([...required, ...optional])
  return v.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      return false
    for (const key of Object.keys(entry as Record<string, unknown>)) {
      if (!allowed.has(key)) return false
      const val = (entry as Record<string, unknown>)[key]
      if (val !== undefined && val !== null && typeof val !== 'string')
        return false
    }
    return true
  })
}

export function validateValueForPath(path: string, value: unknown): boolean {
  const shape = EDITABLE_PATHS[path]
  if (!shape) return false
  switch (shape) {
    case 'string':
      return typeof value === 'string'
    case 'string-array':
      return isStringArray(value)
    case 'link-array':
      return isObjArrayWithKeys(value, [], ['label', 'url', 'icon'])
    case 'tool-array':
      return isObjArrayWithKeys(value, [], ['name', 'category', 'note'])
    case 'work-category-array':
      return isObjArrayWithKeys(value, [], ['name', 'description', 'status'])
    case 'community-array':
      return isObjArrayWithKeys(value, [], ['name', 'role', 'url'])
    case 'subscription-array':
      return isObjArrayWithKeys(value, [], ['name', 'cost', 'renews'])
    case 'event-array':
      return isObjArrayWithKeys(
        value,
        [],
        ['date', 'time', 'title', 'description'],
      )
    case 'decoration-array':
      return isDecorationArray(value)
  }
}

/**
 * Update a single field in hub.yaml while preserving comments and
 * formatting elsewhere. Bumps `current_focus.updated_at` automatically
 * when current_focus.* is touched so the widget reflects freshness.
 */
export function updateHubField(path: string, value: unknown): HubConfigShape {
  if (!isEditablePath(path)) {
    throw new Error(`field not editable: ${path}`)
  }
  if (!validateValueForPath(path, value)) {
    throw new Error(`value shape invalid for ${path}`)
  }
  const filePath = hubConfigPath()
  const raw = existsSync(filePath) ? readFileSync(filePath, 'utf8') : ''
  const doc: Document = raw
    ? parseDocument(raw)
    : parseDocument('# Hermes Hub config\n')

  const segments = path.split('.')
  ensureMapPath(doc, segments.slice(0, -1))
  doc.setIn(segments, value)

  // Auto-touch updated_at when current_focus changes — saves the user
  // from having to remember.
  if (path.startsWith('current_focus.') && path !== 'current_focus.updated_at') {
    const today = new Date().toISOString().slice(0, 10)
    doc.setIn(['current_focus', 'updated_at'], today)
  }

  writeFileSync(filePath, doc.toString(), 'utf8')
  return readHubConfig()
}

/**
 * Make sure every intermediate path is a Map (yaml: `key:` block) so
 * subsequent setIn calls don't blow up on a missing parent. Uses an
 * explicit `new YAMLMap()` rather than `{}` because yaml's setIn won't
 * always lift a plain JS object into a Map node automatically — it'll
 * sometimes store it as a scalar and then refuse to nest into it.
 */
function ensureMapPath(doc: Document, segments: Array<string>): void {
  for (let i = 0; i < segments.length; i++) {
    const sub = segments.slice(0, i + 1)
    const node = doc.getIn(sub)
    if (node === undefined || node === null) {
      doc.setIn(sub, new YAMLMap())
    } else if (!isMap(node) && !isSeq(node)) {
      // Was a scalar, replace with empty map.
      doc.setIn(sub, new YAMLMap())
    }
  }
}
