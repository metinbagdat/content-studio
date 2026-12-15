import { describe, expect, it } from 'vitest'
import {
  blobRefFromUrl,
  buildRefIndex,
  classifyBlob,
  extractRefsFromText,
  parseBlobKey,
  summarize,
  classifyAll,
  type BlobItem,
  type DbRef,
  type MediaRow,
} from './classify'

const HOST = 'abc123.public.blob.vercel-storage.com'
const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'
const ID3 = '33333333-3333-4333-8333-333333333333'
const NOW = Date.parse('2026-12-15T12:00:00Z')
const OLD = '2026-10-01T00:00:00.000Z'
const opts = { now: NOW, minAgeHours: 48 }

const blob = (pathname: string, uploadedAt = OLD, size = 1000): BlobItem => ({
  pathname,
  url: 'https://' + HOST + '/' + pathname,
  size,
  uploadedAt,
})
const ref = (value: string, kind: DbRef['kind'] = 'url', table = 'MediaFile', column = 'fileUrl'): DbRef => ({
  kind,
  value,
  table,
  column,
  rowId: 'r1',
})
const row = (id: string, fileUrl: string, status = 'COMPLETED'): MediaRow => ({
  id,
  mediaType: 'VIDEO',
  fileUrl,
  thumbnailUrl: null,
  processingStatus: status,
})

describe('parseBlobKey / blobRefFromUrl', () => {
  it('parses the three known layouts and rejects others', () => {
    expect(parseBlobKey('videos/' + ID1 + '.mp4')).toMatchObject({ prefix: 'videos', mediaId: ID1 })
    expect(parseBlobKey('audio/' + ID1 + '.mp3')?.prefix).toBe('audio')
    expect(parseBlobKey('images/' + ID1 + '.jpeg')?.ext).toBe('jpeg')
    expect(parseBlobKey('videos/' + ID1 + '-abc.mp4')).toBeNull()
    expect(parseBlobKey('misc/x.bin')).toBeNull()
  })
  it('extracts host + decoded path, strips query, rejects non-blob hosts', () => {
    expect(blobRefFromUrl('https://' + HOST + '/videos/a%20b.mp4?download=1')).toEqual({ host: HOST, pathname: 'videos/a b.mp4' })
    expect(blobRefFromUrl('https://example.com/videos/a.mp4')).toBeNull()
    expect(blobRefFromUrl('not a url')).toBeNull()
  })
})

describe('classifyBlob', () => {
  const b1 = blob('videos/' + ID1 + '.mp4')

  it('exact URL reference → referenced', () => {
    const idx = buildRefIndex([ref(b1.url)], [])
    expect(classifyBlob(b1, idx, opts).classification).toBe('referenced')
  })

  it('URL with query string still matches', () => {
    const idx = buildRefIndex([ref(b1.url + '?x=1')], [])
    expect(classifyBlob(b1, idx, opts).classification).toBe('referenced')
  })

  it('no reference anywhere, old enough, valid key → orphan', () => {
    const idx = buildRefIndex([], [])
    const c = classifyBlob(b1, idx, opts)
    expect(c.classification).toBe('orphan')
  })

  it('MediaFile row exists but fileUrl is empty → belirsiz (generation may be in flight)', () => {
    const idx = buildRefIndex([], [row(ID1, '', 'PROCESSING')])
    const c = classifyBlob(b1, idx, opts)
    expect(c.classification).toBe('belirsiz')
    expect(c.reasons.join(' ')).toMatch(/fileUrl boş/)
  })

  it('MediaFile row points somewhere else → belirsiz', () => {
    const idx = buildRefIndex([], [row(ID1, 'https://' + HOST + '/videos/' + ID2 + '.mp4')])
    expect(classifyBlob(b1, idx, opts).classification).toBe('belirsiz')
  })

  it('MediaFile.fileUrl equal to the blob counts as referenced even if the scan missed it', () => {
    const idx = buildRefIndex([], [row(ID1, b1.url)])
    expect(classifyBlob(b1, idx, opts).classification).toBe('referenced')
  })

  it('/api/media/{id} or bare uuid mention elsewhere → belirsiz', () => {
    const api = buildRefIndex([ref(ID1, 'apiMedia', 'SocialMediaPost', 'postContent')], [])
    expect(classifyBlob(b1, api, opts).classification).toBe('belirsiz')
    const uu = buildRefIndex([ref(ID1, 'uuid', 'QueueJob', 'payload')], [])
    expect(classifyBlob(b1, uu, opts).classification).toBe('belirsiz')
  })

  it('same path on a different blob host → belirsiz', () => {
    const idx = buildRefIndex([ref('https://other.public.blob.vercel-storage.com/videos/' + ID1 + '.mp4')], [])
    expect(classifyBlob(b1, idx, opts).classification).toBe('belirsiz')
  })

  it('unexpected key layout → belirsiz, never orphan', () => {
    const odd = blob('misc/random.bin')
    expect(classifyBlob(odd, buildRefIndex([], []), opts).classification).toBe('belirsiz')
  })

  it('very recent blob → belirsiz', () => {
    const fresh = blob('videos/' + ID3 + '.mp4', '2026-12-15T10:00:00.000Z')
    expect(classifyBlob(fresh, buildRefIndex([], []), opts).classification).toBe('belirsiz')
  })

  it('failed external (WordPress) scan downgrades orphans to belirsiz', () => {
    const c = classifyBlob(b1, buildRefIndex([], []), { ...opts, externalScanFailed: true })
    expect(c.classification).toBe('belirsiz')
  })
})

describe('extractRefsFromText', () => {
  it('finds blob urls (also JSON-escaped), /api/media ids and uuids', () => {
    const text = JSON.stringify({
      a: 'img https://' + HOST + '/images/' + ID1 + '.png ok',
      b: '/api/media/' + ID2 + '/video',
      c: 'x ' + ID3,
    })
    const refs = extractRefsFromText(text, { table: 't', column: 'c', rowId: '1' })
    expect(refs.map((r) => r.kind).sort()).toEqual(['apiMedia', 'url', 'uuid'])
    expect(refs.find((r) => r.kind === 'url')?.value).toBe('https://' + HOST + '/images/' + ID1 + '.png')
  })
  it('handles \\/ escaped slashes of raw json columns', () => {
    const raw = '{"u":"https:\\/\\/' + HOST + '\\/audio\\/' + ID1 + '.mp3"}'
    const refs = extractRefsFromText(raw, { table: 't', column: 'c', rowId: '1' })
    expect(refs.some((r) => r.kind === 'url' && r.value.endsWith('/audio/' + ID1 + '.mp3'))).toBe(true)
  })
})

describe('postgres array / odd delimiters (fail-safe)', () => {
  it('url followed by } or , is not swallowed', () => {
    const refs = extractRefsFromText('{https://' + HOST + '/images/' + ID1 + '.png,https://' + HOST + '/images/' + ID2 + '.png}', { table: 't', column: 'c', rowId: '1' })
    expect(refs.filter((r) => r.kind === 'url').map((r) => r.value.slice(-8))).toEqual([ID1.slice(-4) + '.png', ID2.slice(-4) + '.png'])
  })
  it('a url that does not match the blob exactly still protects the blob through its uuid', () => {
    const odd = ref('https://' + HOST + '/images/' + ID1 + '.png%7D')
    const idx = buildRefIndex([odd], [])
    const c = classifyBlob(blob('images/' + ID1 + '.png'), idx, opts)
    expect(c.classification).not.toBe('orphan')
  })
})

describe('summarize', () => {
  it('totals by prefix/class and lists the largest orphans first', () => {
    const blobs = [
      blob('videos/' + ID1 + '.mp4', OLD, 500),
      blob('videos/' + ID2 + '.mp4', OLD, 900),
      blob('audio/' + ID3 + '.mp3', OLD, 100),
      blob('misc/x.bin', OLD, 7),
    ]
    const idx = buildRefIndex([ref(blobs[0].url)], [])
    const rows = classifyAll(blobs, idx, opts)
    const s = summarize(rows)
    expect(s.total).toEqual({ count: 4, bytes: 1507 })
    expect(s.byClass.referenced).toEqual({ count: 1, bytes: 500 })
    expect(s.byClass.orphan).toEqual({ count: 2, bytes: 1000 })
    expect(s.byClass.belirsiz).toEqual({ count: 1, bytes: 7 })
    expect(s.byPrefix.videos.total.count).toBe(2)
    expect(s.largestOrphans.map((o) => o.size)).toEqual([900, 100])
  })
})
