/**
 * Client side of the admin Blob routes, used by the local scripts when BLOB_READ_WRITE_TOKEN is absent or [SENSITIVE]
 * (Vercel "sensitive" env vars cannot be pulled). Needs only the admin key (same ADMIN_API_KEY as every admin route).
 */
import type { BlobItem, ClassifiedBlob } from './classify'
import { buildRefIndex, classifyBlob, type DbRef } from './classify'

type Env = Record<string, string | undefined>
export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean
  status: number
  text(): Promise<string>
}>

export const DEFAULT_STUDIO_URL = 'https://studio.egitim.today'

export function isTokenUsable(t: string | undefined): boolean {
  const v = t?.trim()
  return !!v && !/SENSITIVE/i.test(v) && v.length > 10
}

/** Remote (route) mode when the token is unusable, or when forced with --remote. */
export function shouldUseRemote(env: Env, forced = false): boolean {
  return forced || !isTokenUsable(env.BLOB_READ_WRITE_TOKEN)
}

export type RemoteConfig = { baseUrl: string; key: string }

/** Key name: ADMIN_API_KEY (repo convention); CONTENT_STUDIO_ADMIN_API_KEY is accepted as an alias. URL: CONTENT_STUDIO_URL | PROD_URL. */
export function remoteConfigFromEnv(env: Env): RemoteConfig {
  const key = (env.ADMIN_API_KEY || env.CONTENT_STUDIO_ADMIN_API_KEY || '').trim()
  if (!key) {
    throw new Error(
      'BLOB_READ_WRITE_TOKEN yok/[SENSITIVE] → sunucu rotası kullanılacak ama admin anahtarı yok. .env içine ADMIN_API_KEY=<Vercel prod değeri> ekleyin (değeri paylaşmayın).',
    )
  }
  const baseUrl = (env.CONTENT_STUDIO_URL || env.PROD_URL || DEFAULT_STUDIO_URL).trim().replace(/\/+$/, '')
  return { baseUrl, key }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function callJson<T>(cfg: RemoteConfig, doFetch: FetchFn, method: 'GET' | 'POST', pathAndQuery: string, body?: unknown, retries = 3): Promise<T> {
  let last = ''
  for (let i = 1; i <= retries; i++) {
    try {
      const res = await doFetch(cfg.baseUrl + pathAndQuery, {
        method,
        headers: { 'x-admin-key': cfg.key, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      const text = await res.text()
      if (res.status === 401) throw Object.assign(new Error('401 Yetkisiz — ADMIN_API_KEY Vercel production değeriyle aynı olmalı (yerel .env’deki anahtar farklı olabilir).'), { fatal: true })
      if (res.status === 404) throw Object.assign(new Error('404 — rota canlıda yok. PR main’e birleşip Vercel production deploy’u bitmeden çalışmaz.'), { fatal: true })
      if (res.status === 503) throw Object.assign(new Error('503 — sunucuda ADMIN_API_KEY ayarlı değil/varsayılan: ' + text.slice(0, 120)), { fatal: true })
      if (res.status === 400) throw Object.assign(new Error('400 — ' + text.slice(0, 200)), { fatal: true })
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 160))
      return JSON.parse(text) as T
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal) throw e
      last = e instanceof Error ? e.message : String(e)
      if (i < retries) await sleep(1000 * i * i)
    }
  }
  throw new Error('İstek başarısız (' + pathAndQuery.split('?')[0] + '): ' + last)
}

export type InventoryPage = { ok: boolean; mode: 'list' | 'classified'; rows: (BlobItem & Partial<ClassifiedBlob>)[]; nextCursor: string | null; count: number; columnsScanned?: number }

/** Loops the paged inventory route until nextCursor is null. */
export async function fetchAllPages(
  cfg: RemoteConfig,
  opts: { classify: boolean; doFetch?: FetchFn; limit?: number; maxPages?: number; onPage?: (page: InventoryPage, n: number) => void },
): Promise<{ rows: InventoryPage['rows']; pages: number; columnsScanned: number }> {
  const doFetch = opts.doFetch ?? ((u, i) => fetch(u, i as never) as never)
  const maxPages = opts.maxPages ?? 100
  const rows: InventoryPage['rows'] = []
  const seenCursors = new Set<string>()
  let cursor: string | null = null
  let pages = 0
  let columnsScanned = 0
  do {
    const qs = new URLSearchParams()
    if (cursor) qs.set('cursor', cursor)
    if (opts.limit) qs.set('limit', String(opts.limit))
    if (!opts.classify) qs.set('classify', '0')
    const page: InventoryPage = await callJson<InventoryPage>(cfg, doFetch, 'GET', '/api/admin/blob-inventory?' + qs.toString())
    pages++
    rows.push(...page.rows)
    columnsScanned = Math.max(columnsScanned, page.columnsScanned ?? 0)
    opts.onPage?.(page, pages)
    cursor = page.nextCursor
    if (cursor) {
      if (seenCursors.has(cursor)) throw new Error('Sayfalama döngüsü: aynı cursor tekrar geldi')
      seenCursors.add(cursor)
    }
    if (pages >= maxPages && cursor) throw new Error('Sayfa sınırı aşıldı (' + maxPages + ')')
  } while (cursor)
  return { rows, pages, columnsScanned }
}

export type DeleteReply = {
  ok: boolean
  dryRun: boolean
  results: { pathname: string; status: string; reason?: string; classification?: string }[]
  deleted: number
  wouldDelete: number
  bytes: number
}

export async function requestDelete(
  cfg: RemoteConfig,
  items: { pathname: string; url?: string; size?: number }[],
  o: { confirm: boolean; doFetch?: FetchFn },
): Promise<DeleteReply> {
  if (items.length > 20) throw new Error('en fazla 20 öğe')
  const doFetch = o.doFetch ?? ((u, i) => fetch(u, i as never) as never)
  // dryRun is sent explicitly so a dry run can never be turned into a delete by accident
  return callJson<DeleteReply>(cfg, doFetch, 'POST', '/api/admin/blob-delete', { items, confirm: o.confirm, dryRun: !o.confirm }, o.confirm ? 1 : 3)
}

/**
 * The route cannot see WordPress. Re-check the orphans it returned against refs found in published WordPress content
 * (or, when that scan failed, downgrade every orphan to belirsiz).
 */
export function applyExternalRefs(
  rows: ClassifiedBlob[],
  wpRefs: DbRef[],
  o: { failed: boolean; now: number; minAgeHours: number },
): ClassifiedBlob[] {
  const idx = buildRefIndex(wpRefs, [])
  return rows.map((r) => {
    if (r.classification !== 'orphan') return r
    const again = classifyBlob(r, idx, { now: o.now, minAgeHours: o.minAgeHours, externalScanFailed: o.failed })
    return again.classification === 'orphan' ? r : { ...r, classification: again.classification, reasons: again.reasons, refs: again.refs }
  })
}
