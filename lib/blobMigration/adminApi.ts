/**
 * Server-side logic of the admin Blob routes (/api/admin/blob-inventory, /api/admin/blob-delete).
 * Pure + dependency-injected so it is unit-tested; the route files only adapt NextRequest/NextResponse.
 * Used because the Vercel BLOB_READ_WRITE_TOKEN / prod DATABASE_URL are "sensitive" and cannot be pulled locally.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import {
  buildRefIndex,
  classifyAll,
  parseBlobKey,
  type BlobItem,
  type ClassifiedBlob,
  type MediaRow,
} from './classify'
import { scanDatabase, type RawQuery } from './dbScan'
import { ownBlobHost } from '../media/blobCleanup'

export const MAX_DELETE_BATCH = 20
export const MIN_ORPHAN_AGE_HOURS = 48
export const DEFAULT_PAGE_SIZE = 1000
export const MIN_PAGE_SIZE = 50

export type Reply = { status: number; body: Record<string, unknown> }
type Env = Record<string, string | undefined>

export type AdminApiDeps = {
  env: Env
  now: () => number
  list: (o: { cursor?: string; limit: number }) => Promise<{
    blobs: { url: string; pathname: string; size: number; uploadedAt: Date | string }[]
    cursor?: string
    hasMore: boolean
  }>
  /** null when the blob does not exist. */
  head: (url: string) => Promise<{ url: string; pathname: string; size: number; uploadedAt: Date | string } | null>
  del: (urls: string[]) => Promise<void>
  q: RawQuery
  loadMedia: (ids: string[]) => Promise<MediaRow[]>
}

/**
 * True for "blob missing" errors: BlobNotFoundError (name may be plain "Error") or the message
 * "Vercel Blob: The requested blob does not exist". Store-level errors ("This store does not exist") are NOT matched.
 */
export function isBlobMissingError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const name = String((e as { name?: unknown }).name ?? '')
  const msg = String((e as { message?: unknown }).message ?? '')
  if (/store/i.test(msg) || /StoreNotFound/.test(name)) return false
  return name === 'BlobNotFoundError' || /requested blob does not exist|blob\s*not\s*found/i.test(msg)
}

// ---- auth -------------------------------------------------------------------------------------------

const DEFAULT_KEYS = new Set(['admin123', 'dev-admin-change-me'])

function digest(s: string): Buffer {
  return createHash('sha256').update(s, 'utf8').digest()
}

/** Constant-time compare (hashes first so length differences do not leak). */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b))
}

export type AuthResult = 'ok' | 'unauthorized' | 'misconfigured'

/**
 * Same key as every other admin route (ADMIN_API_KEY via x-admin-key or Bearer), but stricter:
 * in production the route refuses to work while ADMIN_API_KEY is unset or still a well-known default.
 */
export function checkAdminKey(provided: string, env: Env): AuthResult {
  const configured = env.ADMIN_API_KEY?.trim()
  if (env.NODE_ENV === 'production' && (!configured || DEFAULT_KEYS.has(configured))) return 'misconfigured'
  if (!provided) return 'unauthorized'
  const accepted = configured || 'admin123'
  return safeEqual(provided, accepted) ? 'ok' : 'unauthorized'
}

export function extractKey(headers: { get(name: string): string | null }): string {
  const h = headers.get('x-admin-key')
  if (h) return h
  const a = headers.get('authorization') || ''
  return a.startsWith('Bearer ') ? a.slice(7) : ''
}

function authReply(provided: string, env: Env): Reply | null {
  const r = checkAdminKey(provided, env)
  if (r === 'ok') return null
  if (r === 'misconfigured') return { status: 503, body: { error: 'ADMIN_API_KEY is not configured on the server (still unset/default)' } }
  return { status: 401, body: { error: 'Unauthorized' } }
}

/** Error text that can never carry connection strings or tokens. */
export function safeError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m
    .replace(/postgres(ql)?:\/\/\S+/gi, '[db-url]')
    .replace(/vercel_blob_rw_\S+/gi, '[blob-token]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [x]')
    .slice(0, 200)
}

// ---- classification (server-side, one page of blobs) -----------------------------------------------

export async function classifyBlobs(
  deps: Pick<AdminApiDeps, 'q' | 'loadMedia' | 'now'>,
  blobs: BlobItem[],
  minAgeHours = MIN_ORPHAN_AGE_HOURS,
): Promise<{ rows: ClassifiedBlob[]; columnsScanned: number }> {
  const uuids = [...new Set(blobs.map((b) => parseBlobKey(b.pathname)?.mediaId).filter((x): x is string => !!x))]
  const scan = await scanDatabase(deps.q, uuids)
  const media = uuids.length ? await deps.loadMedia(uuids) : []
  const idx = buildRefIndex(scan.refs, media)
  const rows = classifyAll(blobs, idx, { now: deps.now(), minAgeHours })
  return { rows, columnsScanned: scan.columns.length }
}

const toIso = (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d))

// ---- GET inventory (one page per call; the client loops on nextCursor) -----------------------------

export async function handleInventory(
  deps: AdminApiDeps,
  req: { headers: { get(name: string): string | null }; query: URLSearchParams },
): Promise<Reply> {
  const denied = authReply(extractKey(req.headers), deps.env)
  if (denied) return denied
  try {
    const cursor = req.query.get('cursor') || undefined
    const requested = Number(req.query.get('limit') || DEFAULT_PAGE_SIZE)
    const limit = Math.max(MIN_PAGE_SIZE, Math.min(DEFAULT_PAGE_SIZE, Number.isFinite(requested) ? Math.floor(requested) : DEFAULT_PAGE_SIZE))
    const classify = req.query.get('classify') !== '0'

    const page = await deps.list({ cursor, limit })
    const blobs: BlobItem[] = page.blobs.map((b) => ({ pathname: b.pathname, url: b.url, size: b.size, uploadedAt: toIso(b.uploadedAt) }))
    const nextCursor = page.hasMore && page.cursor ? page.cursor : null

    if (!classify) return { status: 200, body: { ok: true, mode: 'list', rows: blobs, nextCursor, count: blobs.length } }

    const { rows, columnsScanned } = await classifyBlobs(deps, blobs)
    return {
      status: 200,
      body: {
        ok: true,
        mode: 'classified',
        rows: rows.map((r) => ({ ...r, refs: r.refs.slice(0, 3) })),
        nextCursor,
        count: rows.length,
        columnsScanned,
        note: 'WordPress içeriği bu rotada taranmaz; istemci (blob:inventory) kendi taramasıyla orphan’ları düşürür.',
      },
    }
  } catch (e) {
    return { status: 500, body: { error: 'inventory failed', detail: safeError(e) } }
  }
}

// ---- POST delete (max 20, server re-checks every item right before del) -----------------------------

export type DeleteItem = { pathname: string; url?: string; size?: number }
export type ItemResult = {
  pathname: string
  status: 'deleted' | 'would-delete' | 'skipped' | 'not-found' | 'failed'
  reason?: string
  classification?: string
}

function parseItems(raw: unknown): DeleteItem[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'items boş'
  if (raw.length > MAX_DELETE_BATCH) return 'en fazla ' + MAX_DELETE_BATCH + ' öğe'
  const out: DeleteItem[] = []
  const seen = new Set<string>()
  for (const it of raw) {
    let pathname = ''
    let url: string | undefined
    let size: number | undefined
    if (typeof it === 'string') {
      if (/^https?:\/\//i.test(it)) {
        url = it
        try {
          pathname = decodeURIComponent(new URL(it).pathname.replace(/^\/+/, ''))
        } catch {
          return 'geçersiz url'
        }
      } else pathname = it
    } else if (it && typeof it === 'object') {
      const o = it as Record<string, unknown>
      url = typeof o.url === 'string' ? o.url : undefined
      pathname = typeof o.pathname === 'string' ? o.pathname : ''
      if (!pathname && url) {
        try {
          pathname = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, ''))
        } catch {
          return 'geçersiz url'
        }
      }
      size = typeof o.size === 'number' ? o.size : undefined
    }
    if (!pathname) return 'pathname eksik'
    if (seen.has(pathname)) continue
    seen.add(pathname)
    out.push({ pathname, url, size })
  }
  return out
}

export async function handleDelete(
  deps: AdminApiDeps,
  req: { headers: { get(name: string): string | null }; body: unknown },
): Promise<Reply> {
  const denied = authReply(extractKey(req.headers), deps.env)
  if (denied) return denied
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
  const items = parseItems(body.items)
  if (typeof items === 'string') return { status: 400, body: { error: items } }
  // Deleting needs an explicit confirm:true; anything else (or dryRun:true) only reports what would happen.
  const dryRun = body.dryRun === true || body.confirm !== true

  const ownHost = ownBlobHost(deps.env)
  if (!ownHost) return { status: 500, body: { error: 'own blob host unknown (BLOB_STORE_ID / token)' } }

  try {
    const results = new Map<string, ItemResult>()
    const heads: BlobItem[] = []

    await Promise.all(
      items.map(async (it) => {
        const skip = (reason: string, status: ItemResult['status'] = 'skipped') => void results.set(it.pathname, { pathname: it.pathname, status, reason })
        if (!parseBlobKey(it.pathname)) return skip('anahtar biçimi videos|audio|images/{uuid}.ext değil')
        if (it.url) {
          let host = ''
          try {
            host = new URL(it.url).hostname.toLowerCase()
          } catch {
            return skip('geçersiz url')
          }
          if (host !== ownHost) return skip('url bizim Blob host’umuzda değil')
        }
        const url = 'https://' + ownHost + '/' + it.pathname
        let h: Awaited<ReturnType<AdminApiDeps['head']>>
        try {
          h = await deps.head(url)
        } catch (e) {
          // already deleted / never existed → per-item result, never a 500 for the whole batch
          if (isBlobMissingError(e)) return skip('blob artık yok (daha önce silinmiş)', 'not-found')
          throw e
        }
        if (!h) return skip('blob bulunamadı', 'not-found')
        if (h.pathname !== it.pathname) return skip('pathname uyuşmuyor')
        if (typeof it.size === 'number' && it.size !== h.size) return skip('boyut farklı (' + it.size + ' ≠ ' + h.size + ')')
        heads.push({ pathname: h.pathname, url: h.url, size: h.size, uploadedAt: toIso(h.uploadedAt) })
      }),
    )

    const eligible: ClassifiedBlob[] = []
    if (heads.length) {
      const { rows } = await classifyBlobs(deps, heads)
      for (const r of rows) {
        if (r.classification === 'orphan') eligible.push(r)
        else
          results.set(r.pathname, {
            pathname: r.pathname,
            status: 'skipped',
            classification: r.classification,
            reason: 'artık orphan değil: ' + r.reasons.join(' | ').slice(0, 200),
          })
      }
    }

    if (dryRun) {
      for (const r of eligible) results.set(r.pathname, { pathname: r.pathname, status: 'would-delete', classification: 'orphan' })
    } else if (eligible.length) {
      try {
        await deps.del(eligible.map((r) => r.url))
        for (const r of eligible) results.set(r.pathname, { pathname: r.pathname, status: 'deleted', classification: 'orphan' })
      } catch (e) {
        if (!isBlobMissingError(e)) {
          for (const r of eligible) results.set(r.pathname, { pathname: r.pathname, status: 'failed', reason: safeError(e) })
        } else {
          // A blob vanished between head() and del(): find out per item which ones are gone; delete the rest one by one.
          for (const r of eligible) {
            let gone = false
            try {
              gone = (await deps.head(r.url)) === null
            } catch (e2) {
              if (isBlobMissingError(e2)) gone = true
              else {
                results.set(r.pathname, { pathname: r.pathname, status: 'failed', reason: safeError(e2) })
                continue
              }
            }
            if (gone) {
              results.set(r.pathname, { pathname: r.pathname, status: 'not-found', reason: 'blob artık yok (daha önce silinmiş)' })
              continue
            }
            try {
              await deps.del([r.url])
              results.set(r.pathname, { pathname: r.pathname, status: 'deleted', classification: 'orphan' })
            } catch (e3) {
              if (isBlobMissingError(e3)) results.set(r.pathname, { pathname: r.pathname, status: 'not-found', reason: 'blob artık yok (daha önce silinmiş)' })
              else results.set(r.pathname, { pathname: r.pathname, status: 'failed', reason: safeError(e3) })
            }
          }
        }
      }
    }

    const ordered = items.map((i) => results.get(i.pathname) ?? { pathname: i.pathname, status: 'skipped' as const, reason: 'işlenmedi' })
    const okStatus = dryRun ? 'would-delete' : 'deleted'
    const okRows = ordered.filter((r) => r.status === okStatus)
    const sizeOf = new Map(eligible.map((r) => [r.pathname, r.size]))
    return {
      status: 200,
      body: {
        ok: true,
        dryRun,
        results: ordered,
        deleted: dryRun ? 0 : okRows.length,
        wouldDelete: dryRun ? okRows.length : 0,
        bytes: okRows.reduce((a, r) => a + (sizeOf.get(r.pathname) ?? 0), 0),
      },
    }
  } catch (e) {
    return { status: 500, body: { error: 'delete failed', detail: safeError(e) } }
  }
}
