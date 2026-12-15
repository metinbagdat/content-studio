import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  mediaFile: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  },
}))
vi.mock('../prisma', () => ({ prisma: prismaMock }))

import {
  blobUrlsForRows,
  cleanupBlobUrls,
  deleteMediaFileWithBlob,
  ownBlobHost,
  planBlobCleanup,
  referenceNeedle,
  replaceMediaFileUrl,
  storeIdToHost,
  withBlobCleanup,
  type CleanupDeps,
} from './blobCleanup'

const HOST = 'xonzotkx0udnb0xo.public.blob.vercel-storage.com'
const ID = (n: number) => '0000000' + n + '-0000-4000-8000-000000000000'
const url = (n: number, p = 'videos', ext = 'mp4') => 'https://' + HOST + '/' + p + '/' + ID(n) + '.' + ext

function deps(over: Partial<CleanupDeps> = {}): CleanupDeps & { deleted: string[][] } {
  const deleted: string[][] = []
  return {
    ownHost: () => HOST,
    skipReason: () => null,
    findReferenced: async () => new Set<string>(),
    del: async (u) => {
      deleted.push(u)
    },
    log: () => {},
    ...over,
    deleted,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.BLOB_CLEANUP_ALLOW_LOCAL = '1' // default deps in tests must not be blocked by a local DATABASE_URL
})

describe('host + planning', () => {
  it('derives our host from BLOB_STORE_ID or the RW token, never from anything else', () => {
    expect(storeIdToHost('store_xOnZOtkx0uDNB0xO')).toBe(HOST)
    expect(ownBlobHost({ BLOB_STORE_ID: 'store_xOnZOtkx0uDNB0xO' })).toBe(HOST)
    expect(ownBlobHost({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_xOnZOtkx0uDNB0xO_secretpart' })).toBe(HOST)
    expect(ownBlobHost({ BLOB_READ_WRITE_TOKEN: '[SENSITIVE]' })).toBeNull()
    expect(ownBlobHost({})).toBeNull()
  })
  it('separates own and foreign urls', () => {
    const plan = planBlobCleanup([url(1), 'https://other.public.blob.vercel-storage.com/videos/x.mp4', '/api/media/x/video', ''], HOST)
    expect(plan.own.map((o) => o.key)).toEqual(['videos/' + ID(1) + '.mp4'])
    expect(plan.foreign).toHaveLength(2)
  })
  it('with no known host nothing is ours', () => {
    expect(planBlobCleanup([url(1)], null).own).toHaveLength(0)
  })
  it('needle is the media uuid, else the whole key', () => {
    expect(referenceNeedle('videos/' + ID(1).toUpperCase() + '.mp4')).toBe(ID(1))
    expect(referenceNeedle('misc/file.bin')).toBe('misc/file.bin')
  })
})

describe('blobUrlsForRows', () => {
  it('collects fileUrl, thumbnailUrl and deterministic keys of the row id', () => {
    const urls = blobUrlsForRows(
      [
        { id: ID(1), mediaType: 'VIDEO', fileUrl: url(1), thumbnailUrl: url(9, 'images', 'png') },
        { id: ID(2), mediaType: 'AUDIO', fileUrl: '', thumbnailUrl: null },
        { id: ID(3), mediaType: 'IMAGE', fileUrl: '', thumbnailUrl: null },
      ],
      HOST,
    )
    expect(urls).toContain(url(1))
    expect(urls).toContain(url(9, 'images', 'png'))
    expect(urls).toContain(url(2, 'audio', 'mp3'))
    expect(urls).toContain(url(3, 'images', 'png'))
    expect(urls).toContain(url(3, 'images', 'jpeg'))
    expect(urls.filter((u) => u === url(1))).toHaveLength(1) // deduped with the deterministic key
  })
  it('without a host only the stored urls are returned', () => {
    expect(blobUrlsForRows([{ id: ID(2), mediaType: 'AUDIO', fileUrl: '', thumbnailUrl: null }], null)).toEqual([])
  })
})

describe('cleanupBlobUrls', () => {
  it('deletes only our unreferenced blobs', async () => {
    const d = deps({ findReferenced: async () => new Set([ID(2)]) })
    const r = await cleanupBlobUrls([url(1), url(2), 'https://foreign.public.blob.vercel-storage.com/videos/z.mp4'], d)
    expect(r.deleted).toEqual([url(1)])
    expect(r.keptReferenced).toEqual([url(2)])
    expect(r.skippedForeign).toHaveLength(1)
    expect(d.deleted).toEqual([[url(1)]])
  })
  it('deletes in batches of 20', async () => {
    const urls = Array.from({ length: 45 }, (_, i) => 'https://' + HOST + '/videos/0000' + String(i).padStart(4, '0') + '-0000-4000-8000-000000000000.mp4')
    const d = deps()
    const r = await cleanupBlobUrls(urls, d)
    expect(d.deleted.map((g) => g.length)).toEqual([20, 20, 5])
    expect(r.deleted).toHaveLength(45)
  })
  it('a failing delete is logged, not thrown', async () => {
    const log = vi.fn()
    const d = deps({ del: async () => { throw new Error('boom') }, log })
    const r = await cleanupBlobUrls([url(1)], d)
    expect(r.failed).toEqual([url(1)])
    expect(r.deleted).toEqual([])
    expect(log).toHaveBeenCalled()
  })
  it('if references cannot be verified nothing is deleted and nothing throws', async () => {
    const d = deps({ findReferenced: async () => { throw new Error('db down') } })
    const r = await cleanupBlobUrls([url(1)], d)
    expect(r.deleted).toEqual([])
    expect(d.deleted).toEqual([])
  })
  it('respects skipReason (kill switch / local DB)', async () => {
    const d = deps({ skipReason: () => 'BLOB_CLEANUP_DISABLED=1' })
    const r = await cleanupBlobUrls([url(1)], d)
    expect(r.skipped).toBe('BLOB_CLEANUP_DISABLED=1')
    expect(d.deleted).toEqual([])
  })
  it('does nothing when our host is unknown', async () => {
    const d = deps({ ownHost: () => null })
    await cleanupBlobUrls([url(1)], d)
    expect(d.deleted).toEqual([])
  })
})

describe('withBlobCleanup ordering', () => {
  it('deletes blobs only AFTER the DB change succeeded', async () => {
    const order: string[] = []
    const d = deps({ del: async () => { order.push('blob') } })
    const res = await withBlobCleanup(async () => [url(1)], async () => { order.push('db'); return 42 }, d)
    expect(res).toBe(42)
    expect(order).toEqual(['db', 'blob'])
  })
  it('a failed DB change propagates and leaves blobs alone', async () => {
    const d = deps()
    await expect(withBlobCleanup(async () => [url(1)], async () => { throw new Error('fk') }, d)).rejects.toThrow('fk')
    expect(d.deleted).toEqual([])
  })
  it('a failing URL collection does not stop the DB change', async () => {
    const d = deps()
    const res = await withBlobCleanup(async () => { throw new Error('read fail') }, async () => 'done', d)
    expect(res).toBe('done')
    expect(d.deleted).toEqual([])
  })
})

describe('wrappers (prisma mocked)', () => {
  it('deleteMediaFileWithBlob returns false and keeps blobs when the DB delete fails', async () => {
    prismaMock.mediaFile.findMany.mockResolvedValue([{ id: ID(1), mediaType: 'VIDEO', fileUrl: url(1), thumbnailUrl: null }])
    prismaMock.mediaFile.delete.mockRejectedValue(new Error('gone'))
    const d = deps()
    expect(await deleteMediaFileWithBlob(ID(1), d)).toBe(false)
    expect(d.deleted).toEqual([])
  })
  it('deleteMediaFileWithBlob deletes row then blob', async () => {
    process.env.BLOB_STORE_ID = 'store_xOnZOtkx0uDNB0xO'
    prismaMock.mediaFile.findMany.mockResolvedValue([{ id: ID(1), mediaType: 'VIDEO', fileUrl: url(1), thumbnailUrl: null }])
    prismaMock.mediaFile.delete.mockResolvedValue({})
    const d = deps()
    expect(await deleteMediaFileWithBlob(ID(1), d)).toBe(true)
    expect(d.deleted.flat()).toContain(url(1))
    delete process.env.BLOB_STORE_ID
  })
  it('replaceMediaFileUrl removes the previous blob only when the url changed', async () => {
    prismaMock.mediaFile.findUnique.mockResolvedValue({ fileUrl: url(1), thumbnailUrl: null })
    prismaMock.mediaFile.update.mockResolvedValue({ fileUrl: url(5), thumbnailUrl: null })
    const d = deps()
    await replaceMediaFileUrl(ID(1), { fileUrl: url(5) }, d)
    expect(d.deleted.flat()).toEqual([url(1)])

    prismaMock.mediaFile.update.mockResolvedValue({ fileUrl: url(1), thumbnailUrl: null })
    const d2 = deps()
    await replaceMediaFileUrl(ID(1), { fileUrl: url(1) }, d2)
    expect(d2.deleted).toEqual([])
  })
})
