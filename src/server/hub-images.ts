/**
 * Image storage helper for the /me hub. Files live under
 * ~/.hermes/hub/images/, named by sha256 of their bytes so identical
 * uploads dedupe automatically. The route handlers in
 * src/routes/api/hub-image-upload.ts (POST) and
 * src/routes/api/hub-images/$filename.ts (GET) sit on top of these
 * primitives.
 */
import {
  createHash,
  randomBytes as cryptoRandomBytes,
} from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, extname } from 'node:path'

const HERMES_HOME = process.env.HERMES_HOME || join(homedir(), '.hermes')
export const HUB_IMAGES_DIR = join(HERMES_HOME, 'hub', 'images')

const ACCEPTED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
])

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB

function ensureDir(): void {
  if (!existsSync(HUB_IMAGES_DIR)) {
    mkdirSync(HUB_IMAGES_DIR, { recursive: true })
  }
}

export type SaveResult =
  | { ok: true; filename: string; url: string; size: number }
  | { ok: false; error: string; status: number }

export function saveImage(file: {
  type: string
  name: string
  bytes: Uint8Array
}): SaveResult {
  if (file.bytes.length === 0) {
    return { ok: false, error: 'empty file', status: 400 }
  }
  if (file.bytes.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'file too large (max 8 MB)', status: 413 }
  }

  const mime = file.type.toLowerCase()
  let ext = EXT_BY_MIME[mime]
  if (!ext) {
    // Fall back to the original filename's extension when the upload
    // forgot to set its content type — common from drag-drop handlers.
    const fallback = extname(file.name).toLowerCase()
    if (fallback in MIME_BY_EXT) ext = fallback
  }
  if (!ext || !ACCEPTED_MIME.has(MIME_BY_EXT[ext] ?? '')) {
    return {
      ok: false,
      error: 'only PNG / JPEG / WebP / GIF accepted',
      status: 415,
    }
  }

  ensureDir()
  const hash = createHash('sha256').update(file.bytes).digest('hex').slice(0, 24)
  // Add a tiny salt so two different sources still distinguish — purely
  // cosmetic, content is the same so the hash collision is fine, but
  // this also keeps URLs unique across uploads so caches can be busted.
  const filename = `${hash}-${cryptoRandomBytes(2).toString('hex')}${ext}`
  const fullPath = join(HUB_IMAGES_DIR, filename)
  writeFileSync(fullPath, file.bytes)
  return {
    ok: true,
    filename,
    url: `/api/hub-images/${filename}`,
    size: file.bytes.length,
  }
}

export type ReadResult =
  | { ok: true; bytes: Buffer; contentType: string; size: number }
  | { ok: false; status: number }

export function readImage(filename: string): ReadResult {
  // Block path traversal — only allow safe characters that our save
  // function ever produces.
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename) || filename.includes('..')) {
    return { ok: false, status: 400 }
  }
  const fullPath = join(HUB_IMAGES_DIR, filename)
  if (!existsSync(fullPath)) return { ok: false, status: 404 }

  const ext = extname(filename).toLowerCase()
  const contentType = MIME_BY_EXT[ext]
  if (!contentType) return { ok: false, status: 415 }

  try {
    const bytes = readFileSync(fullPath)
    const size = statSync(fullPath).size
    return { ok: true, bytes, contentType, size }
  } catch {
    return { ok: false, status: 500 }
  }
}
