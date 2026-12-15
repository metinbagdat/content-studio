import { describe, expect, it } from 'vitest'
import { encodeKey, parseListXml, R2Client, r2ConfigFromEnv } from './r2'
import { listAllBlobs } from './blobList'
import { parseCsv, toCsv } from './csv'
import { dbFingerprint, isLocalDb, parseEnvFile } from './envFile'
import { exitIfBlobUploadsPaused, isBlobUploadsPaused } from '../media/blobUploadsPaused'

describe('r2 config + xml', () => {
  it('requires all four variables', () => {
    expect(() => r2ConfigFromEnv({ R2_ACCOUNT_ID: 'a' })).toThrow(/R2_ACCESS_KEY_ID/)
    expect(r2ConfigFromEnv({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', R2_BUCKET: 'd' }).bucket).toBe('d')
    expect(() => r2ConfigFromEnv({ R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'b', R2_SECRET_ACCESS_KEY: 'c', R2_BUCKET: 'd', R2_JURISDICTION: 'mars' })).toThrow()
  })
  it('parses ListObjectsV2 pages', () => {
    const xml =
      '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok&amp;1</NextContinuationToken>' +
      '<Contents><Key>videos/a b.mp4</Key><Size>12</Size></Contents><Contents><Key>x&amp;y.png</Key><Size>3</Size></Contents></ListBucketResult>'
    expect(parseListXml(xml)).toEqual({
      objects: [{ key: 'videos/a b.mp4', size: 12 }, { key: 'x&y.png', size: 3 }],
      truncated: true,
      nextToken: 'tok&1',
    })
  })
  it('encodes keys per segment', () => {
    expect(encodeKey('videos/a b+c.mp4')).toBe('videos/a%20b%2Bc.mp4')
  })
  it('lists with continuation tokens (1 Class A op per page) via an injected fetch', async () => {
    const calls: string[] = []
    const client = new R2Client(
      { accountId: 'acc', accessKeyId: 'AK', secretAccessKey: 'SK', bucket: 'bk' },
      async (req) => {
        calls.push(req.url)
        const first = !req.url.includes('continuation-token')
        const xml = first
          ? '<R><IsTruncated>true</IsTruncated><NextContinuationToken>T2</NextContinuationToken><Contents><Key>a</Key><Size>1</Size></Contents></R>'
          : '<R><IsTruncated>false</IsTruncated><Contents><Key>b</Key><Size>2</Size></Contents></R>'
        return new Response(xml, { status: 200 })
      },
    )
    const all = await client.listAll()
    expect(all).toEqual([{ key: 'a', size: 1 }, { key: 'b', size: 2 }])
    expect(client.classA).toBe(2)
    expect(calls[0]).toMatch(/^https:\/\/acc\.r2\.cloudflarestorage\.com\/bk\?/)
  })
})

describe('listAllBlobs pagination', () => {
  it('uses limit=1000 and one call per page', async () => {
    const seen: number[] = []
    const res = await listAllBlobs('t', async ({ cursor, limit }) => {
      seen.push(limit)
      return cursor
        ? { blobs: [{ url: 'u2', pathname: 'p2', size: 2, uploadedAt: '2026-01-01T00:00:00Z' }], hasMore: false }
        : { blobs: [{ url: 'u1', pathname: 'p1', size: 1, uploadedAt: new Date('2026-01-01T00:00:00Z') }], cursor: 'c', hasMore: true }
    })
    expect(res.listCalls).toBe(2)
    expect(seen).toEqual([1000, 1000])
    expect(res.blobs.map((b) => b.pathname)).toEqual(['p1', 'p2'])
    expect(res.blobs[0].uploadedAt).toBe('2026-01-01T00:00:00.000Z')
  })
})

describe('csv', () => {
  it('round-trips quotes, delimiters and newlines (both ; and ,)', () => {
    const rows = [['a;b', 'say "hi"', 'x\ny'], ['1', '', '3']]
    for (const d of [';', ',']) {
      const parsed = parseCsv(toCsv(['c1', 'c2', 'c3'], rows, d))
      expect(parsed[0]).toEqual({ c1: 'a;b', c2: 'say "hi"', c3: 'x\ny' })
      expect(parsed[1]).toEqual({ c1: '1', c2: '', c3: '3' })
    }
  })
})

describe('env helpers', () => {
  it('parses env files and never exposes credentials in the fingerprint', () => {
    expect(parseEnvFile('# c\nexport A="x y"\nB=2\n')).toEqual({ A: 'x y', B: '2' })
    expect(dbFingerprint('postgresql://user:pw@db.example.supabase.co:5432/postgres?x=1')).toBe('db.example.supabase.co:5432/postgres')
    expect(isLocalDb('postgresql://u:p@localhost:5434/cs')).toBe(true)
    expect(isLocalDb('postgresql://u:p@db.example.supabase.co:5432/postgres')).toBe(false)
  })
})

describe('BLOB_UPLOADS_PAUSED guard', () => {
  it('detects the flag', () => {
    expect(isBlobUploadsPaused({ BLOB_UPLOADS_PAUSED: '1' })).toBe(true)
    expect(isBlobUploadsPaused({ BLOB_UPLOADS_PAUSED: 'TRUE' })).toBe(true)
    expect(isBlobUploadsPaused({ BLOB_UPLOADS_PAUSED: '0' })).toBe(false)
    expect(isBlobUploadsPaused({})).toBe(false)
  })
  it('exits 0 with a message only when paused', () => {
    const codes: number[] = []
    expect(exitIfBlobUploadsPaused('x', {}, (c) => codes.push(c))).toBe(false)
    expect(codes).toEqual([])
    expect(exitIfBlobUploadsPaused('x', { BLOB_UPLOADS_PAUSED: '1' }, (c) => codes.push(c))).toBe(true)
    expect(codes).toEqual([0])
  })
})
