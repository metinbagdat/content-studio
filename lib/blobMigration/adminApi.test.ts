import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./dbScan', () => ({ scanDatabase: vi.fn() }))

import { scanDatabase } from './dbScan'
import {
  checkAdminKey,
  extractKey,
  handleDelete,
  handleInventory,
  safeEqual,
  safeError,
  isBlobMissingError,
  type AdminApiDeps,
} from './adminApi'

const HOST = 'abc123.public.blob.vercel-storage.com'
const NOW = Date.parse('2026-12-15T12:00:00Z')
const OLD = '2026-10-01T00:00:00Z'
const FRESH = '2026-12-15T10:00:00Z'
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const key = (n: number, ext = 'mp4') => 'videos/' + id(n) + '.' + ext
const url = (k: string) => 'https://' + HOST + '/' + k
const SECRET = 'very-secret-admin-key'
const headers = (k?: string, bearer = false) => ({
  get: (n: string) => (k && n.toLowerCase() === (bearer ? 'authorization' : 'x-admin-key') ? (bearer ? 'Bearer ' + k : k) : null),
})
const noKey = headers()

type Blob = { pathname: string; uploadedAt: string; size: number }
function makeDeps(opts: { blobs?: Blob[]; pages?: Record<string, { blobs: Blob[]; cursor?: string; hasMore: boolean }>; env?: Record<string, string> } = {}) {
  const blobs = opts.blobs ?? []
  const del = vi.fn(async (_u: string[]) => {})
  const list = vi.fn(async (o: { cursor?: string; limit: number }) => {
    const p = opts.pages?.[o.cursor ?? 'first']
    const src = p?.blobs ?? blobs
    return { blobs: src.map((b) => ({ url: url(b.pathname), ...b })), cursor: p?.cursor, hasMore: p?.hasMore ?? false }
  })
  const head = vi.fn(async (u: string) => {
    const b = blobs.find((x) => url(x.pathname) === u)
    return b ? { url: u, pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt } : null
  })
  const deps: AdminApiDeps = {
    env: { ADMIN_API_KEY: SECRET, BLOB_STORE_ID: 'store_abc123', NODE_ENV: 'production', ...(opts.env ?? {}) },
    now: () => NOW,
    list,
    head,
    del,
    q: (async () => []) as never,
    loadMedia: async () => [],
  }
  return { deps, del, list, head }
}
const noRefs = () => vi.mocked(scanDatabase).mockResolvedValue({ refs: [], columns: [{ table: 'T', column: 'c', type: 'text' }] })

beforeEach(() => {
  vi.mocked(scanDatabase).mockReset()
  noRefs()
})

describe('auth', () => {
  it('safeEqual compares in constant time and handles different lengths', () => {
    expect(safeEqual('a', 'a')).toBe(true)
    expect(safeEqual('a', 'ab')).toBe(false)
    expect(safeEqual('', 'x')).toBe(false)
  })
  it('extracts x-admin-key or Bearer', () => {
    expect(extractKey(headers('k'))).toBe('k')
    expect(extractKey(headers('k', true))).toBe('k')
    expect(extractKey(noKey)).toBe('')
  })
  it('checkAdminKey: ok / unauthorized / misconfigured', () => {
    const prod = { NODE_ENV: 'production', ADMIN_API_KEY: SECRET }
    expect(checkAdminKey(SECRET, prod)).toBe('ok')
    expect(checkAdminKey('nope', prod)).toBe('unauthorized')
    expect(checkAdminKey('', prod)).toBe('unauthorized')
    expect(checkAdminKey('admin123', { NODE_ENV: 'production' })).toBe('misconfigured')
    expect(checkAdminKey('admin123', { NODE_ENV: 'production', ADMIN_API_KEY: 'admin123' })).toBe('misconfigured')
    expect(checkAdminKey('admin123', { NODE_ENV: 'development' })).toBe('ok')
  })
  it('inventory + delete reject missing/wrong keys without touching Blob or DB', async () => {
    const { deps, list, del, head } = makeDeps({ blobs: [{ pathname: key(1), uploadedAt: OLD, size: 1 }] })
    for (const h of [noKey, headers('wrong')]) {
      const a = await handleInventory(deps, { headers: h, query: new URLSearchParams() })
      const b = await handleDelete(deps, { headers: h, body: { items: [key(1)], confirm: true } })
      expect([a.status, b.status]).toEqual([401, 401])
      expect(JSON.stringify([a.body, b.body])).not.toContain(SECRET)
    }
    expect(list).not.toHaveBeenCalled()
    expect(head).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    expect(scanDatabase).not.toHaveBeenCalled()
  })
  it('production with the default/unset key answers 503 even for the default key', async () => {
    const { deps } = makeDeps({ env: { ADMIN_API_KEY: 'admin123' } })
    const r = await handleInventory(deps, { headers: headers('admin123'), query: new URLSearchParams() })
    expect(r.status).toBe(503)
  })
})

describe('inventory paging + classification', () => {
  const pages = {
    first: { blobs: [{ pathname: key(1), uploadedAt: OLD, size: 10 }, { pathname: key(2), uploadedAt: OLD, size: 20 }], cursor: 'c2', hasMore: true },
    c2: { blobs: [{ pathname: key(3), uploadedAt: FRESH, size: 30 }], hasMore: false },
  }
  it('returns one page per call with nextCursor, then null on the last page', async () => {
    const { deps, list } = makeDeps({ pages })
    const p1 = await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams() })
    expect(p1.status).toBe(200)
    expect(p1.body.nextCursor).toBe('c2')
    expect((p1.body.rows as unknown[]).length).toBe(2)
    const p2 = await handleInventory(deps, { headers: headers(SECRET, true), query: new URLSearchParams('cursor=c2') })
    expect(p2.body.nextCursor).toBeNull()
    expect(list).toHaveBeenNthCalledWith(1, { cursor: undefined, limit: 1000 })
    expect(list).toHaveBeenNthCalledWith(2, { cursor: 'c2', limit: 1000 })
  })
  it('clamps limit to 50..1000', async () => {
    const { deps, list } = makeDeps({ pages })
    await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams('limit=5') })
    await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams('limit=99999') })
    await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams('limit=abc') })
    expect(list.mock.calls.map((c) => c[0].limit)).toEqual([50, 1000, 1000])
  })
  it('classify=0 only lists (no DB scan)', async () => {
    const { deps } = makeDeps({ pages })
    const r = await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams('classify=0') })
    expect(r.body.mode).toBe('list')
    expect(scanDatabase).not.toHaveBeenCalled()
  })
  it('classifies referenced / orphan / belirsiz (too young)', async () => {
    const { deps } = makeDeps({ pages })
    vi.mocked(scanDatabase).mockResolvedValue({
      refs: [{ kind: 'url', value: url(key(1)), table: 'MediaFile', column: 'fileUrl', rowId: 'r1' }],
      columns: [],
    })
    const r = await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams() })
    const rows = r.body.rows as { pathname: string; classification: string }[]
    expect(Object.fromEntries(rows.map((x) => [x.pathname, x.classification]))).toEqual({ [key(1)]: 'referenced', [key(2)]: 'orphan' })
    const r2 = await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams('cursor=c2') })
    expect((r2.body.rows as { classification: string }[])[0].classification).toBe('belirsiz')
  })
  it('never leaks connection strings in errors', async () => {
    const { deps } = makeDeps({ pages })
    vi.mocked(scanDatabase).mockRejectedValue(new Error('connect failed postgresql://user:pw@db.host:5432/x'))
    const r = await handleInventory(deps, { headers: headers(SECRET), query: new URLSearchParams() })
    expect(r.status).toBe(500)
    expect(JSON.stringify(r.body)).not.toMatch(/pw@|postgresql:\/\//)
    expect(safeError(new Error('vercel_blob_rw_abc_secret Bearer zzz'))).toBe('[blob-token] Bearer [x]')
  })
})

describe('delete: server re-check', () => {
  const blobs: Blob[] = [
    { pathname: key(1), uploadedAt: OLD, size: 10 },
    { pathname: key(2), uploadedAt: OLD, size: 20 },
    { pathname: key(3), uploadedAt: FRESH, size: 30 },
  ]
  const call = (deps: AdminApiDeps, body: unknown) => handleDelete(deps, { headers: headers(SECRET), body })
  const statuses = (r: { body: Record<string, unknown> }) =>
    Object.fromEntries((r.body.results as { pathname: string; status: string }[]).map((x) => [x.pathname, x.status]))

  it('validates the body (empty, more than 20)', async () => {
    const { deps } = makeDeps({ blobs })
    expect((await call(deps, {})).status).toBe(400)
    expect((await call(deps, { items: [] })).status).toBe(400)
    const many = Array.from({ length: 21 }, (_, i) => key(i + 1))
    expect((await call(deps, { items: many, confirm: true })).status).toBe(400)
  })
  it('without confirm it is a dry run and never deletes', async () => {
    const { deps, del } = makeDeps({ blobs })
    const r = await call(deps, { items: [key(1), key(2)] })
    expect(r.body.dryRun).toBe(true)
    expect(statuses(r)).toEqual({ [key(1)]: 'would-delete', [key(2)]: 'would-delete' })
    expect(del).not.toHaveBeenCalled()
  })
  it('dryRun:true wins over confirm:true', async () => {
    const { deps, del } = makeDeps({ blobs })
    const r = await call(deps, { items: [key(1)], confirm: true, dryRun: true })
    expect(r.body.dryRun).toBe(true)
    expect(del).not.toHaveBeenCalled()
  })
  it('confirm:true deletes still-orphan items in ONE del() call and reports bytes', async () => {
    const { deps, del } = makeDeps({ blobs })
    const r = await call(deps, { items: [{ pathname: key(1), url: url(key(1)), size: 10 }, key(2)], confirm: true })
    expect(del).toHaveBeenCalledTimes(1)
    expect(del).toHaveBeenCalledWith([url(key(1)), url(key(2))])
    expect(statuses(r)).toEqual({ [key(1)]: 'deleted', [key(2)]: 'deleted' })
    expect(r.body.deleted).toBe(2)
    expect(r.body.bytes).toBe(30)
  })
  it('skips an item that became referenced since the CSV review', async () => {
    const { deps, del } = makeDeps({ blobs })
    vi.mocked(scanDatabase).mockResolvedValue({ refs: [{ kind: 'url', value: url(key(2)), table: 'SocialMediaPost', column: 'mediaUrls', rowId: 'p1' }], columns: [] })
    const r = await call(deps, { items: [key(1), key(2)], confirm: true })
    expect(statuses(r)).toEqual({ [key(1)]: 'deleted', [key(2)]: 'skipped' })
    expect(del).toHaveBeenCalledWith([url(key(1))])
  })
  it('skips blobs younger than 48 h', async () => {
    const { deps, del } = makeDeps({ blobs })
    const r = await call(deps, { items: [key(3)], confirm: true })
    expect(statuses(r)).toEqual({ [key(3)]: 'skipped' })
    expect(del).not.toHaveBeenCalled()
  })
  it('skips foreign host, bad key shape, missing blob and size mismatch', async () => {
    const { deps, del } = makeDeps({ blobs })
    const r = await call(deps, {
      items: [
        { pathname: key(1), url: 'https://evil.public.blob.vercel-storage.com/' + key(1) },
        'videos/not-a-uuid.mp4',
        key(9),
        { pathname: key(2), size: 999 },
      ],
      confirm: true,
    })
    expect(statuses(r)).toEqual({ [key(1)]: 'skipped', 'videos/not-a-uuid.mp4': 'skipped', [key(9)]: 'not-found', [key(2)]: 'skipped' })
    expect(del).not.toHaveBeenCalled()
  })
  it('reports failed items when del() throws, without leaking secrets', async () => {
    const { deps, del } = makeDeps({ blobs })
    del.mockRejectedValue(new Error('boom vercel_blob_rw_abc_TOPSECRET'))
    const r = await call(deps, { items: [key(1)], confirm: true })
    expect(statuses(r)).toEqual({ [key(1)]: 'failed' })
    expect(JSON.stringify(r.body)).not.toContain('TOPSECRET')
  })
  it('answers 500 when the own blob host is unknown', async () => {
    const { deps } = makeDeps({ blobs, env: { BLOB_STORE_ID: '' } })
    expect((await call(deps, { items: [key(1)], confirm: true })).status).toBe(500)
  })
})

describe('missing blobs are reported per item, never HTTP 500', () => {
  const blobs: Blob[] = [
    { pathname: key(1), uploadedAt: OLD, size: 10 },
    { pathname: key(2), uploadedAt: OLD, size: 20 },
  ]
  const missingErr = () => Object.assign(new Error('Vercel Blob: The requested blob does not exist'), { name: 'Error' })
  const namedErr = () => Object.assign(new Error('gone'), { name: 'BlobNotFoundError' })
  const call = (deps: AdminApiDeps, body: unknown) => handleDelete(deps, { headers: headers(SECRET), body })
  const statuses = (r: { body: Record<string, unknown> }) =>
    Object.fromEntries((r.body.results as { pathname: string; status: string }[]).map((x) => [x.pathname, x.status]))

  it('isBlobMissingError matches the SDK message/name but not store errors or other failures', () => {
    expect(isBlobMissingError(missingErr())).toBe(true)
    expect(isBlobMissingError(namedErr())).toBe(true)
    expect(isBlobMissingError(new Error('Vercel Blob: This store does not exist.'))).toBe(false)
    expect(isBlobMissingError(new Error('network down'))).toBe(false)
    expect(isBlobMissingError(null)).toBe(false)
  })

  for (const [label, mk] of [['message', missingErr], ['BlobNotFoundError name', namedErr]] as const) {
    for (const dry of [true, false]) {
      it('head() throws (' + label + '), dryRun=' + dry + ' → 200 and per-item not-found, others still processed', async () => {
        const { deps, del, head } = makeDeps({ blobs })
        head.mockImplementation(async (u: string) => {
          if (u.endsWith(key(1))) throw mk()
          const b = blobs.find((x) => url(x.pathname) === u)
          return b ? { url: u, pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt } : null
        })
        const r = await call(deps, { items: [key(1), key(2)], confirm: !dry, dryRun: dry })
        expect(r.status).toBe(200)
        expect(statuses(r)).toEqual({ [key(1)]: 'not-found', [key(2)]: dry ? 'would-delete' : 'deleted' })
        expect((r.body.results as { reason?: string }[])[0].reason).toMatch(/artık yok/)
        if (dry) expect(del).not.toHaveBeenCalled()
        else expect(del).toHaveBeenCalledWith([url(key(2))])
      })
    }
  }

  it('head() throwing some other error still surfaces as 500 (not silently skipped)', async () => {
    const { deps, head } = makeDeps({ blobs })
    head.mockRejectedValue(new Error('Vercel Blob: Access denied'))
    const r = await call(deps, { items: [key(1)], confirm: true })
    expect(r.status).toBe(500)
  })

  it('del() throws "does not exist": gone items become not-found, the rest are deleted one by one', async () => {
    const { deps, del, head } = makeDeps({ blobs })
    let batchCalls = 0
    del.mockImplementation(async (urls: string[]) => {
      if (urls.length > 1 && batchCalls++ === 0) throw missingErr()
    })
    let firstRound = true
    head.mockImplementation(async (u: string) => {
      const b = blobs.find((x) => url(x.pathname) === u)
      if (firstRound && u.endsWith(key(1))) {
        // present during the pre-check; gone by the time del() runs
        firstRound = false
        return b ? { url: u, pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt } : null
      }
      if (u.endsWith(key(1))) return null
      return b ? { url: u, pathname: b.pathname, size: b.size, uploadedAt: b.uploadedAt } : null
    })
    const r = await call(deps, { items: [key(1), key(2)], confirm: true })
    expect(r.status).toBe(200)
    expect(statuses(r)).toEqual({ [key(1)]: 'not-found', [key(2)]: 'deleted' })
    expect(r.body.deleted).toBe(1)
  })

  it('del() throwing a non-missing error still marks items failed', async () => {
    const { deps, del } = makeDeps({ blobs })
    del.mockRejectedValue(new Error('boom'))
    const r = await call(deps, { items: [key(1)], confirm: true })
    expect(r.status).toBe(200)
    expect(statuses(r)).toEqual({ [key(1)]: 'failed' })
  })
})
