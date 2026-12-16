/**
 * Production wiring of AdminApiDeps (server only). This is the ONLY place besides lib/media/blobCleanup.ts
 * and scripts/blob-delete-orphans.ts that may call @vercel/blob del() (see blobCleanup.guard.test.ts).
 */
import { del, head, list } from '@vercel/blob'
import type { MediaRow } from './classify'
import type { AdminApiDeps } from './adminApi'
import type { RawQuery } from './dbScan'

function isNotFound(e: unknown): boolean {
  const n = e instanceof Error ? e.name + ' ' + e.message : ''
  return /BlobNotFound|not\s*found|404/i.test(n)
}

export async function productionAdminApiDeps(): Promise<AdminApiDeps> {
  const { prisma } = await import('../prisma')
  const q: RawQuery = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params) as never
  return {
    env: process.env,
    now: () => Date.now(),
    list: async ({ cursor, limit }) => {
      const r = await list({ cursor, limit })
      return { blobs: r.blobs, cursor: r.cursor, hasMore: r.hasMore }
    },
    head: async (url) => {
      try {
        const h = await head(url)
        return { url: h.url, pathname: h.pathname, size: h.size, uploadedAt: h.uploadedAt }
      } catch (e) {
        if (isNotFound(e)) return null
        throw e
      }
    },
    del: async (urls) => {
      await del(urls)
    },
    q,
    loadMedia: async (ids) => {
      const raw = await prisma.mediaFile.findMany({
        where: { id: { in: ids } },
        select: { id: true, mediaType: true, fileUrl: true, thumbnailUrl: true, processingStatus: true },
      })
      return raw.map((m) => ({ ...m, mediaType: String(m.mediaType), processingStatus: String(m.processingStatus) })) as MediaRow[]
    },
  }
}
