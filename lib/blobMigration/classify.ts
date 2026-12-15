/**
 * Vercel Blob → R2 migration: pure classification of blobs against DB references.
 * No I/O here (unit-tested). A blob is an "orphan" ONLY when no DB reference of any
 * kind exists; anything doubtful is "belirsiz" (uncertain) and must never be auto-deleted.
 */

export type BlobItem = { pathname: string; url: string; size: number; uploadedAt: string }

export type RefKind = 'url' | 'apiMedia' | 'uuid'
export type DbRef = { kind: RefKind; value: string; table: string; column: string; rowId: string }

export type MediaRow = {
  id: string
  mediaType: string
  fileUrl: string
  thumbnailUrl: string | null
  processingStatus: string
}

export type Classification = 'referenced' | 'orphan' | 'belirsiz'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_RE = new RegExp(UUID, 'gi')
export const BLOB_KEY_RE = new RegExp('^(videos|audio|images)/(' + UUID + ')\\.(mp4|mp3|png|jpe?g)$', 'i')

/** Same three alternatives as the SQL scan (see dbScan.ts), for JS-side text (WordPress REST etc.). */
export const REF_TEXT_RE = new RegExp(
  String.raw`(https?://[a-z0-9.-]*blob\.vercel-storage\.com/[^\s"'<>)\\\]},]+|/api/media/${UUID}|${UUID})`,
  'gi',
)

/** Postgres (ARE) accepts the same pattern source as JS. */
export const REF_PATTERN_SOURCE = REF_TEXT_RE.source

export function parseBlobKey(pathname: string): { prefix: string; mediaId: string; ext: string } | null {
  const m = BLOB_KEY_RE.exec(pathname)
  if (!m) return null
  return { prefix: m[1].toLowerCase(), mediaId: m[2].toLowerCase(), ext: m[3].toLowerCase() }
}

/** host + decoded pathname of a blob URL, or null when it is not a Vercel Blob URL. */
export function blobRefFromUrl(raw: string): { host: string; pathname: string } | null {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  const host = u.hostname.toLowerCase()
  if (!/(^|\.)blob\.vercel-storage\.com$/.test(host)) return null
  let pathname = u.pathname.replace(/^\/+/, '')
  try {
    pathname = decodeURIComponent(pathname)
  } catch {
    /* keep raw */
  }
  return { host, pathname }
}

/** Turn raw regex matches (from SQL or JS) into DbRef objects. */
export function refFromMatch(match: string, where: { table: string; column: string; rowId: string }): DbRef {
  const m = match.trim()
  if (/^https?:\/\//i.test(m)) return { kind: 'url', value: m, ...where }
  const api = /^\/api\/media\/([0-9a-f-]{36})/i.exec(m)
  if (api) return { kind: 'apiMedia', value: api[1].toLowerCase(), ...where }
  return { kind: 'uuid', value: m.toLowerCase(), ...where }
}

export function extractRefsFromText(
  text: string,
  where: { table: string; column: string; rowId: string },
): DbRef[] {
  const out: DbRef[] = []
  const cleaned = text.replace(/\\\//g, '/')
  for (const m of cleaned.matchAll(REF_TEXT_RE)) out.push(refFromMatch(m[0], where))
  return out
}

export type RefIndex = {
  urlRefs: Map<string, DbRef[]> // key: host/pathname
  urlRefsByPath: Map<string, DbRef[]> // key: pathname only (other store host)
  apiMedia: Map<string, DbRef[]>
  uuidMentions: Map<string, DbRef[]>
  media: Map<string, MediaRow>
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const a = m.get(k)
  if (a) a.push(v)
  else m.set(k, [v])
}

export function buildRefIndex(refs: DbRef[], media: MediaRow[]): RefIndex {
  const idx: RefIndex = {
    urlRefs: new Map(),
    urlRefsByPath: new Map(),
    apiMedia: new Map(),
    uuidMentions: new Map(),
    media: new Map(media.map((m) => [m.id.toLowerCase(), m])),
  }
  for (const r of refs) {
    if (r.kind === 'url') {
      const b = blobRefFromUrl(r.value)
      if (!b) continue
      push(idx.urlRefs, b.host + '/' + b.pathname, r)
      push(idx.urlRefsByPath, b.pathname, r)
      // Fail-safe: any uuid inside a blob URL also counts as a mention, so a URL we failed to
      // parse exactly (odd delimiters, encodings) can never turn its blob into an orphan.
      for (const u of r.value.matchAll(UUID_RE)) push(idx.uuidMentions, u[0].toLowerCase(), r)
    } else if (r.kind === 'apiMedia') push(idx.apiMedia, r.value, r)
    else push(idx.uuidMentions, r.value, r)
  }
  return idx
}

export type ClassifyOptions = {
  now: number
  /** Blobs younger than this are never orphans (generation may still be writing the DB row). */
  minAgeHours: number
  /** True when an external scan (e.g. WordPress) was requested but failed → orphans become belirsiz. */
  externalScanFailed?: boolean
}

export type ClassifiedBlob = BlobItem & {
  prefix: string
  classification: Classification
  reasons: string[]
  refs: DbRef[]
}

export function classifyBlob(blob: BlobItem, idx: RefIndex, opts: ClassifyOptions): ClassifiedBlob {
  const key = parseBlobKey(blob.pathname)
  const prefix = key?.prefix ?? (blob.pathname.split('/')[0] || 'other')
  const base = { ...blob, prefix }
  const self = blobRefFromUrl(blob.url)
  const selfKey = self ? self.host + '/' + self.pathname : null

  // 1) An exact URL reference (same host + path) anywhere in the DB → referenced.
  const exact = selfKey ? idx.urlRefs.get(selfKey) : undefined
  if (exact?.length) return { ...base, classification: 'referenced', reasons: ['url-ref'], refs: exact.slice(0, 5) }
  if (key) {
    const row = idx.media.get(key.mediaId)
    const rowUrl = row?.fileUrl ? blobRefFromUrl(row.fileUrl) : null
    const rowThumb = row?.thumbnailUrl ? blobRefFromUrl(row.thumbnailUrl) : null
    for (const u of [rowUrl, rowThumb]) {
      if (u && selfKey && u.host + '/' + u.pathname === selfKey) {
        return { ...base, classification: 'referenced', reasons: ['mediafile-url'], refs: [] }
      }
    }
  }

  // 2) Anything doubtful → belirsiz.
  const reasons: string[] = []
  let refs: DbRef[] = []
  if (!key) reasons.push('beklenmeyen anahtar biçimi (videos|audio|images/{uuid}.ext değil)')
  const samePath = idx.urlRefsByPath.get(blob.pathname)
  if (samePath?.length) {
    reasons.push('aynı yol başka blob host adresiyle referanslı')
    refs = refs.concat(samePath.slice(0, 3))
  }
  if (key) {
    const row = idx.media.get(key.mediaId)
    if (row) {
      reasons.push(
        row.fileUrl
          ? 'MediaFile satırı var ama fileUrl bu blob’a işaret etmiyor (' + row.processingStatus + ')'
          : 'MediaFile satırı var, fileUrl boş (' + row.processingStatus + ')',
      )
    }
    const api = idx.apiMedia.get(key.mediaId)
    if (api?.length) {
      reasons.push('/api/media/{id} ile referanslı')
      refs = refs.concat(api.slice(0, 3))
    }
    const mention = idx.uuidMentions.get(key.mediaId)
    if (mention?.length) {
      reasons.push('uuid veritabanında başka yerde geçiyor')
      refs = refs.concat(mention.slice(0, 3))
    }
  }
  const uploaded = Date.parse(blob.uploadedAt)
  if (Number.isFinite(uploaded) && opts.now - uploaded < opts.minAgeHours * 3_600_000) {
    reasons.push('çok yeni (' + opts.minAgeHours + ' saatten az) — üretim sürüyor olabilir')
  }
  if (opts.externalScanFailed) reasons.push('WordPress taraması başarısız — harici referanslar bilinmiyor')

  if (reasons.length) return { ...base, classification: 'belirsiz', reasons, refs }
  return { ...base, classification: 'orphan', reasons: ['hiçbir referans yok'], refs: [] }
}

export function classifyAll(blobs: BlobItem[], idx: RefIndex, opts: ClassifyOptions): ClassifiedBlob[] {
  return blobs.map((b) => classifyBlob(b, idx, opts))
}

export type Bucket = { count: number; bytes: number }
export type Summary = {
  total: Bucket
  byPrefix: Record<string, Record<Classification | 'total', Bucket>>
  byClass: Record<Classification, Bucket>
  largestOrphans: { pathname: string; size: number; uploadedAt: string }[]
}

const empty = (): Bucket => ({ count: 0, bytes: 0 })

export function summarize(rows: ClassifiedBlob[], topN = 20): Summary {
  const byClass: Summary['byClass'] = { referenced: empty(), orphan: empty(), belirsiz: empty() }
  const byPrefix: Summary['byPrefix'] = {}
  const total = empty()
  for (const r of rows) {
    total.count++
    total.bytes += r.size
    byClass[r.classification].count++
    byClass[r.classification].bytes += r.size
    const p = (byPrefix[r.prefix] ??= {
      referenced: empty(),
      orphan: empty(),
      belirsiz: empty(),
      total: empty(),
    })
    for (const b of [p[r.classification], p.total]) {
      b.count++
      b.bytes += r.size
    }
  }
  const largestOrphans = rows
    .filter((r) => r.classification === 'orphan')
    .sort((a, b) => b.size - a.size)
    .slice(0, topN)
    .map((r) => ({ pathname: r.pathname, size: r.size, uploadedAt: r.uploadedAt }))
  return { total, byPrefix, byClass, largestOrphans }
}

export function formatBytes(n: number): string {
  if (n < 1024) return n + ' B'
  const u = ['KB', 'MB', 'GB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return v.toFixed(2) + ' ' + u[i]
}
