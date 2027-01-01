/**
 * lib/podcast/podcastAudio.ts — PODCAST_SCRIPT kayıtlarının metadata.podcastAudio alanı (saf mantık).
 *
 * metadata.podcastAudio = {
 *   url: string            // https ses adresi (Blob CDN veya harici)
 *   mimeType: string       // ör. "audio/mpeg"
 *   sizeBytes: number|null // enclosure length
 *   durationSeconds: number|null
 *   storage: "vercel-blob" | "external"
 *   pathname?: string      // Blob yolu (yalnız vercel-blob)
 *   originalFilename?: string
 *   attachedAt: string     // ISO
 * }
 */

import { PODCAST_AUDIO_MIME, PODCAST_BLOB_PREFIX, type PodcastAudioStorage } from './feedConfig'

export type PodcastAudio = {
  url: string
  mimeType: string
  sizeBytes: number | null
  durationSeconds: number | null
  storage: PodcastAudioStorage
  pathname?: string
  originalFilename?: string
  attachedAt: string
}

export class PodcastAudioError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const v = value.trim()
  if (!/^https:\/\/[^\s"'<>]+$/i.test(v)) return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && Boolean(u.hostname)
  } catch {
    return false
  }
}

export function isVercelBlobUrl(value: string): boolean {
  try {
    return /\.public\.blob\.vercel-storage\.com$/i.test(new URL(value).hostname)
  } catch {
    return false
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export function normalizeMime(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const m = value.split(';')[0].trim().toLowerCase()
  if (['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mpeg-3', 'audio/x-mpeg'].includes(m)) return PODCAST_AUDIO_MIME
  return m
}

export function isAllowedAudioMime(mime: string | null): boolean {
  return mime === PODCAST_AUDIO_MIME
}

function positiveInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null
  return Math.round(n)
}

/** "02:23", "1:02:03" veya saniye → saniye. */
export function parseDuration(value: unknown): number | null {
  if (typeof value === 'number') return positiveInt(value)
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (!v) return null
  if (/^\d+(\.\d+)?$/.test(v)) return positiveInt(Number(v))
  const parts = v.split(':')
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return null
  const nums = parts.map(Number)
  const seconds = nums.reduce((acc, n) => acc * 60 + n, 0)
  return positiveInt(seconds)
}

export function readPodcastAudio(metadata: unknown): PodcastAudio | null {
  const meta = asRecord(metadata)
  const audio = asRecord(meta.podcastAudio)
  if (!isHttpsUrl(audio.url)) return null
  const storage: PodcastAudioStorage = audio.storage === 'vercel-blob' ? 'vercel-blob' : 'external'
  return {
    url: audio.url.trim(),
    mimeType: normalizeMime(audio.mimeType) || PODCAST_AUDIO_MIME,
    sizeBytes: positiveInt(audio.sizeBytes),
    durationSeconds: parseDuration(audio.durationSeconds) ?? parseDuration(meta.duration),
    storage,
    pathname: typeof audio.pathname === 'string' ? audio.pathname : undefined,
    originalFilename: typeof audio.originalFilename === 'string' ? audio.originalFilename : undefined,
    attachedAt: typeof audio.attachedAt === 'string' ? audio.attachedAt : '',
  }
}

export type AttachInput = {
  url: unknown
  mimeType?: unknown
  sizeBytes?: unknown
  durationSeconds?: unknown
  storage?: unknown
  pathname?: unknown
  originalFilename?: unknown
}

/** Girdiyi doğrular ve kaydedilecek PodcastAudio nesnesini üretir. */
export function buildPodcastAudio(input: AttachInput, fallbackDuration: unknown, now = new Date()): PodcastAudio {
  if (!isHttpsUrl(input.url)) throw new PodcastAudioError('url geçerli bir https adresi olmalı')
  const url = input.url.trim()
  const mimeType = normalizeMime(input.mimeType) || (new URL(url).pathname.toLowerCase().endsWith('.mp3') ? PODCAST_AUDIO_MIME : null)
  if (!isAllowedAudioMime(mimeType)) {
    throw new PodcastAudioError('mimeType audio/mpeg olmalı (MP3)')
  }
  const storage: PodcastAudioStorage =
    input.storage === 'vercel-blob' || (input.storage === undefined && isVercelBlobUrl(url)) ? 'vercel-blob' : 'external'
  if (storage === 'vercel-blob' && !isVercelBlobUrl(url)) {
    throw new PodcastAudioError('storage=vercel-blob için URL bir Vercel Blob adresi olmalı')
  }
  const sizeBytes = positiveInt(input.sizeBytes)
  if (input.sizeBytes !== undefined && input.sizeBytes !== null && input.sizeBytes !== '' && sizeBytes === null) {
    throw new PodcastAudioError('sizeBytes pozitif bir sayı olmalı')
  }
  const durationSeconds = parseDuration(input.durationSeconds) ?? parseDuration(fallbackDuration)
  if (
    input.durationSeconds !== undefined &&
    input.durationSeconds !== null &&
    input.durationSeconds !== '' &&
    parseDuration(input.durationSeconds) === null
  ) {
    throw new PodcastAudioError('durationSeconds saniye veya "mm:ss" olmalı')
  }
  const audio: PodcastAudio = {
    url,
    mimeType: PODCAST_AUDIO_MIME,
    sizeBytes,
    durationSeconds,
    storage,
    attachedAt: now.toISOString(),
  }
  if (typeof input.pathname === 'string' && input.pathname.trim()) audio.pathname = input.pathname.trim()
  if (typeof input.originalFilename === 'string' && input.originalFilename.trim()) {
    audio.originalFilename = input.originalFilename.trim().slice(0, 200)
  }
  return audio
}

/** Mevcut metadata'yı koruyarak podcastAudio alanını yazar. */
export function withPodcastAudio(metadata: unknown, audio: PodcastAudio | null): Record<string, unknown> {
  const meta = { ...asRecord(metadata) }
  if (audio) {
    meta.podcastAudio = audio
    meta.audioUploaded = true
  } else {
    delete meta.podcastAudio
    if ('audioUploaded' in meta) meta.audioUploaded = false
  }
  return meta
}

export function safeMp3Name(filename: unknown): string {
  const raw = typeof filename === 'string' ? filename : ''
  const base = raw.split(/[\\/]/).pop() || 'episode.mp3'
  const cleaned = base
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
  const name = cleaned || 'episode.mp3'
  return name.endsWith('.mp3') ? name : name.replace(/\.[a-z0-9]+$/i, '') + '.mp3'
}

export function podcastBlobPathname(contentId: string, filename: unknown): string {
  return PODCAST_BLOB_PREFIX + contentId + '/' + safeMp3Name(filename)
}

/** Blob yolu bu kayda mı ait? (podcast-audio/{contentId}/...mp3) */
export function blobPathnameBelongsTo(pathname: unknown, contentId: string): boolean {
  if (typeof pathname !== 'string') return false
  const prefix = PODCAST_BLOB_PREFIX + contentId + '/'
  return pathname.startsWith(prefix) && pathname.length > prefix.length && /\.mp3$/i.test(pathname) && !pathname.includes('..')
}

export function contentIdFromBlobPathname(pathname: unknown): string | null {
  if (typeof pathname !== 'string' || !pathname.startsWith(PODCAST_BLOB_PREFIX)) return null
  const id = pathname.slice(PODCAST_BLOB_PREFIX.length).split('/')[0]
  return isUuid(id) ? id : null
}
