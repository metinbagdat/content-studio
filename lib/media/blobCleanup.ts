/**
 * Root-cause fix for Vercel Blob growth: every code path that deletes (or replaces the URL of) a
 * MediaFile / DerivedContent / ContentSource goes through THIS helper so the stored blob goes with it.
 *
 * Rules (all enforced here):
 *  - the DB change happens first; blobs are deleted only after it succeeded;
 *  - only URLs on OUR blob host (derived from BLOB_STORE_ID or the RW token) are ever deleted;
 *  - a blob is kept if ANY remaining DB row still mentions its media uuid (generic scan of all text/json columns);
 *  - a blob failure is logged and never breaks the main flow (cleanupBlobUrls never throws);
 *  - skipped on a local/Docker DB (it does not know what production references) unless BLOB_CLEANUP_ALLOW_LOCAL=1;
 *  - kill switch: BLOB_CLEANUP_DISABLED=1.
 * A guard test (blobCleanup.guard.test.ts) fails if code deletes these rows without going through withBlobCleanup().
 */
import type { Prisma } from '@prisma/client'
import { isLocalDb } from '../blobMigration/envFile'
import { listScannableColumns, type RawQuery, type ScannedColumn } from '../blobMigration/dbScan'

type Env = Record<string, string | undefined>

export type CleanupDeps = {
  ownHost: () => string | null
  skipReason: () => string | null
  /** Returns the subset of `needles` that still appears anywhere in the DB. */
  findReferenced: (needles: string[]) => Promise<Set<string>>
  del: (urls: string[]) => Promise<void>
  log: (msg: string) => void
}

export type BlobCleanupResult = {
  deleted: string[]
  keptReferenced: string[]
  skippedForeign: string[]
  failed: string[]
  skipped?: string
}

const SUFFIX = '.public.blob.vercel-storage.com'
const BATCH = 20

/** store_xOnZ... → xonz....public.blob.vercel-storage.com */
export function storeIdToHost(storeId: string): string {
  return storeId.trim().replace(/^store_/i, '').toLowerCase() + SUFFIX
}

export function ownBlobHost(env: Env = process.env): string | null {
  const store = env.BLOB_STORE_ID?.trim()
  if (store && /^store_[a-z0-9]+$/i.test(store)) return storeIdToHost(store)
  const token = env.BLOB_READ_WRITE_TOKEN?.trim()
  const m = token ? /^vercel_blob_rw_([a-z0-9]+)_/i.exec(token) : null
  return m ? m[1].toLowerCase() + SUFFIX : null
}

function parseUrl(raw: string): { host: string; key: string } | null {
  try {
    const u = new URL(raw.trim())
    let key = u.pathname.replace(/^\/+/, '')
    try {
      key = decodeURIComponent(key)
    } catch {
      /* keep */
    }
    return { host: u.hostname.toLowerCase(), key }
  } catch {
    return null
  }
}

/** Split URLs into ours (deletable candidates) and foreign (never touched). Pure. */
export function planBlobCleanup(urls: string[], ownHost: string | null): { own: { url: string; key: string }[]; foreign: string[] } {
  const own = new Map<string, { url: string; key: string }>()
  const foreign: string[] = []
  for (const url of urls) {
    if (!url) continue
    const p = parseUrl(url)
    if (!p || !ownHost || p.host !== ownHost.toLowerCase() || !p.key) {
      if (!foreign.includes(url)) foreign.push(url)
      continue
    }
    own.set(p.key, { url, key: p.key })
  }
  return { own: [...own.values()], foreign }
}

const UUID_IN_KEY = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

/** What we search for in the DB: the media uuid (covers every URL form), else the whole key. */
export function referenceNeedle(key: string): string {
  return (UUID_IN_KEY.exec(key)?.[1] ?? key).toLowerCase()
}

export type MediaUrlRow = { id: string; mediaType: string; fileUrl: string | null; thumbnailUrl: string | null }

/**
 * URLs to clean for rows about to be deleted: fileUrl + thumbnailUrl, plus the deterministic key of the
 * row's own id (a generation that uploaded to Blob but failed before saving fileUrl leaves exactly that blob).
 */
export function blobUrlsForRows(rows: MediaUrlRow[], host: string | null): string[] {
  const out = new Set<string>()
  for (const r of rows) {
    if (r.fileUrl) out.add(r.fileUrl)
    if (r.thumbnailUrl) out.add(r.thumbnailUrl)
    if (!host) continue
    const id = r.id.toLowerCase()
    const keys =
      r.mediaType === 'VIDEO'
        ? ['videos/' + id + '.mp4']
        : r.mediaType === 'AUDIO'
          ? ['audio/' + id + '.mp3']
          : r.mediaType === 'IMAGE'
            ? ['images/' + id + '.png', 'images/' + id + '.jpeg']
            : []
    for (const k of keys) out.add('https://' + host + '/' + k)
  }
  return [...out]
}

let columnCache: ScannedColumn[] | null = null

function defaultDeps(env: Env = process.env): CleanupDeps {
  return {
    ownHost: () => ownBlobHost(env),
    skipReason: () => {
      if (env.BLOB_CLEANUP_DISABLED === '1') return 'BLOB_CLEANUP_DISABLED=1'
      if (isLocalDb(env.DATABASE_URL) && env.BLOB_CLEANUP_ALLOW_LOCAL !== '1') {
        return 'yerel DB: üretimin neyi referans ettiği bilinmiyor (BLOB_CLEANUP_ALLOW_LOCAL=1 ile açılır)'
      }
      return null
    },
    findReferenced: async (needles) => {
      const { prisma } = await import('../prisma')
      const q: RawQuery = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params) as never
      columnCache ??= (await listScannableColumns(q)).columns
      const found = new Set<string>()
      for (let off = 0; off < needles.length; off += 100) {
        const slice = needles.slice(off, off + 100)
        for (const c of columnCache) {
          const rows = await q<{ p: string }[]>(
            'SELECT m.p AS p FROM unnest($1::text[]) AS m(p) WHERE EXISTS (SELECT 1 FROM "public"."' +
              c.table.replace(/"/g, '""') + '" t WHERE position(m.p in lower(t."' + c.column.replace(/"/g, '""') + '"::text)) > 0)',
            slice,
          )
          for (const r of rows) found.add(r.p)
          if (slice.every((n) => found.has(n))) break
        }
      }
      return found
    },
    del: async (urls) => {
      const { del } = await import('@vercel/blob')
      const token = env.BLOB_READ_WRITE_TOKEN?.trim()
      await del(urls, token && !/SENSITIVE/i.test(token) ? { token } : undefined)
    },
    log: (m) => console.warn('[blob-cleanup] ' + m),
  }
}

/** Deletes the given blob URLs when safe. NEVER throws. Call it only after the DB change succeeded. */
export async function cleanupBlobUrls(urls: string[], overrides: Partial<CleanupDeps> = {}): Promise<BlobCleanupResult> {
  const deps = { ...defaultDeps(), ...overrides }
  const res: BlobCleanupResult = { deleted: [], keptReferenced: [], skippedForeign: [], failed: [] }
  try {
    const unique = [...new Set(urls.filter(Boolean))]
    if (!unique.length) return res
    const why = deps.skipReason()
    if (why) {
      res.skipped = why
      deps.log('atlandı — ' + why)
      return res
    }
    const plan = planBlobCleanup(unique, deps.ownHost())
    res.skippedForeign = plan.foreign
    if (!plan.own.length) return res

    const needleOf = new Map(plan.own.map((o) => [o.url, referenceNeedle(o.key)]))
    const referenced = await deps.findReferenced([...new Set(needleOf.values())])
    const safe: string[] = []
    for (const o of plan.own) {
      if (referenced.has(needleOf.get(o.url)!)) res.keptReferenced.push(o.url)
      else safe.push(o.url)
    }
    for (let i = 0; i < safe.length; i += BATCH) {
      const group = safe.slice(i, i + BATCH)
      try {
        await deps.del(group)
        res.deleted.push(...group)
      } catch (e) {
        res.failed.push(...group)
        deps.log('silinemedi (' + group.length + ' blob): ' + (e instanceof Error ? e.message : String(e)).slice(0, 200))
      }
    }
  } catch (e) {
    deps.log('temizlik atlandı: ' + (e instanceof Error ? e.message : String(e)).slice(0, 200))
  }
  return res
}

/**
 * Run a DB change that removes/replaces media rows and clean the blobs afterwards.
 * - collect(): URLs of what is about to disappear (read BEFORE the change; a failure here only disables cleanup);
 * - dbChange(): the actual delete/update (its errors propagate unchanged);
 * - blobs are deleted only after dbChange succeeded.
 */
export async function withBlobCleanup<T>(
  collect: () => Promise<string[]>,
  dbChange: () => Promise<T>,
  overrides: Partial<CleanupDeps> = {},
): Promise<T> {
  let urls: string[] = []
  try {
    urls = await collect()
  } catch (e) {
    console.warn('[blob-cleanup] URL toplama başarısız, blob temizliği atlanacak: ' + (e instanceof Error ? e.message : String(e)).slice(0, 160))
  }
  const result = await dbChange()
  if (urls.length) await cleanupBlobUrls(urls, overrides)
  return result
}

// ---- collectors (read-only) -------------------------------------------------------------------

async function urlsForMediaWhere(where: Prisma.MediaFileWhereInput): Promise<string[]> {
  const { prisma } = await import('../prisma')
  const rows = await prisma.mediaFile.findMany({
    where,
    select: { id: true, mediaType: true, fileUrl: true, thumbnailUrl: true },
  })
  return blobUrlsForRows(rows.map((r) => ({ ...r, mediaType: String(r.mediaType) })), ownBlobHost())
}

export const collectBlobUrlsForMedia = (where: Prisma.MediaFileWhereInput) => urlsForMediaWhere(where)
/** MediaFiles that will cascade away when these DerivedContent rows are deleted. */
export const collectBlobUrlsForDerived = (where: Prisma.DerivedContentWhereInput) => urlsForMediaWhere({ derivedContent: where })
/** MediaFiles that will cascade away when these ContentSource rows are deleted. */
export const collectBlobUrlsForSource = (where: Prisma.ContentSourceWhereInput) =>
  urlsForMediaWhere({ derivedContent: { source: where } })

// ---- ready-made wrappers ----------------------------------------------------------------------

/** Delete one MediaFile (+ its blobs). Returns false (never throws) when the DB delete failed. */
export async function deleteMediaFileWithBlob(id: string, overrides: Partial<CleanupDeps> = {}): Promise<boolean> {
  const { prisma } = await import('../prisma')
  try {
    await withBlobCleanup(
      () => collectBlobUrlsForMedia({ id }),
      () => prisma.mediaFile.delete({ where: { id } }),
      overrides,
    )
    return true
  } catch {
    return false
  }
}

/** deleteMany for MediaFile (+ blobs). */
export async function deleteMediaFilesWithBlobs(where: Prisma.MediaFileWhereInput, overrides: Partial<CleanupDeps> = {}) {
  const { prisma } = await import('../prisma')
  return withBlobCleanup(
    () => collectBlobUrlsForMedia(where),
    () => prisma.mediaFile.deleteMany({ where }),
    overrides,
  )
}

/** Update a MediaFile and remove its previous blob(s) when the URL actually changed. */
export async function replaceMediaFileUrl(
  id: string,
  data: Prisma.MediaFileUncheckedUpdateInput,
  overrides: Partial<CleanupDeps> = {},
) {
  const { prisma } = await import('../prisma')
  let before: { fileUrl: string | null; thumbnailUrl: string | null } | null = null
  try {
    before = await prisma.mediaFile.findUnique({ where: { id }, select: { fileUrl: true, thumbnailUrl: true } })
  } catch {
    before = null
  }
  const updated = await prisma.mediaFile.update({ where: { id }, data })
  const keep = new Set([updated.fileUrl, updated.thumbnailUrl].filter(Boolean) as string[])
  const old = [before?.fileUrl, before?.thumbnailUrl].filter((u): u is string => !!u && !keep.has(u))
  if (old.length) await cleanupBlobUrls(old, overrides)
  return updated
}
