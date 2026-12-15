import { describe, expect, it, vi } from 'vitest'
import { applyExternalRefs, fetchAllPages, isTokenUsable, remoteConfigFromEnv, requestDelete, shouldUseRemote, type FetchFn } from './adminClient'
import type { ClassifiedBlob } from './classify'

const cfg = { baseUrl: 'https://studio.example', key: 'k' }
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })

describe('remote mode selection', () => {
  it('token missing, [SENSITIVE] or empty → remote; real token → local unless forced', () => {
    expect(isTokenUsable('[SENSITIVE]')).toBe(false)
    expect(isTokenUsable('')).toBe(false)
    expect(isTokenUsable(undefined)).toBe(false)
    expect(isTokenUsable('vercel_blob_rw_abc_defghijk')).toBe(true)
    expect(shouldUseRemote({})).toBe(true)
    expect(shouldUseRemote({ BLOB_READ_WRITE_TOKEN: '[SENSITIVE]' })).toBe(true)
    expect(shouldUseRemote({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_abc_defghijk' })).toBe(false)
    expect(shouldUseRemote({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_abc_defghijk' }, true)).toBe(true)
  })
  it('config: ADMIN_API_KEY or alias, URL default, trailing slash trimmed, missing key errors without values', () => {
    expect(remoteConfigFromEnv({ ADMIN_API_KEY: 'a' })).toEqual({ baseUrl: 'https://studio.egitim.today', key: 'a' })
    expect(remoteConfigFromEnv({ CONTENT_STUDIO_ADMIN_API_KEY: 'b', CONTENT_STUDIO_URL: 'https://x.test/' })).toEqual({ baseUrl: 'https://x.test', key: 'b' })
    expect(remoteConfigFromEnv({ ADMIN_API_KEY: 'a', PROD_URL: 'https://p.test' }).baseUrl).toBe('https://p.test')
    expect(() => remoteConfigFromEnv({})).toThrow(/ADMIN_API_KEY/)
  })
})

describe('fetchAllPages', () => {
  it('follows nextCursor until null, sends the key, and collects rows', async () => {
    const calls: { url: string; key?: string }[] = []
    const f: FetchFn = async (u, init) => {
      calls.push({ url: u, key: init?.headers?.['x-admin-key'] })
      const cursor = new URL(u).searchParams.get('cursor')
      if (!cursor) return reply(200, { ok: true, mode: 'classified', rows: [{ pathname: 'a' }, { pathname: 'b' }], nextCursor: 'c2', count: 2 })
      return reply(200, { ok: true, mode: 'classified', rows: [{ pathname: 'c' }], nextCursor: null, count: 1 })
    }
    const seen: number[] = []
    const r = await fetchAllPages(cfg, { classify: true, doFetch: f, onPage: (_p, n) => seen.push(n) })
    expect(r.rows.map((x) => x.pathname)).toEqual(['a', 'b', 'c'])
    expect(r.pages).toBe(2)
    expect(seen).toEqual([1, 2])
    expect(calls.every((c) => c.key === 'k')).toBe(true)
    expect(calls[0].url).toBe('https://studio.example/api/admin/blob-inventory?')
    expect(calls[1].url).toContain('cursor=c2')
  })
  it('classify:false adds classify=0', async () => {
    const f = vi.fn(async (..._a: unknown[]) => reply(200, { rows: [], nextCursor: null, count: 0 }))
    await fetchAllPages(cfg, { classify: false, doFetch: f as never })
    expect(f.mock.calls[0][0]).toContain('classify=0')
  })
  it('stops on a cursor loop and on the page cap', async () => {
    const loop: FetchFn = async () => reply(200, { rows: [], nextCursor: 'same', count: 0 })
    await expect(fetchAllPages(cfg, { classify: false, doFetch: loop })).rejects.toThrow(/döngü/)
    let n = 0
    const endless: FetchFn = async () => reply(200, { rows: [], nextCursor: 'c' + n++, count: 0 })
    await expect(fetchAllPages(cfg, { classify: false, doFetch: endless, maxPages: 3 })).rejects.toThrow(/sınırı/)
  })
  it('401 / 404 / 503 fail fast with helpful messages (no retry)', async () => {
    for (const [status, re] of [[401, /Yetkisiz/], [404, /rota canlıda yok/], [503, /ADMIN_API_KEY/]] as const) {
      const f = vi.fn(async () => reply(status, 'x'))
      await expect(fetchAllPages(cfg, { classify: true, doFetch: f as never })).rejects.toThrow(re)
      expect(f).toHaveBeenCalledTimes(1)
    }
  })
  it('retries a transient 500 and then succeeds', async () => {
    vi.useFakeTimers()
    let n = 0
    const f: FetchFn = async () => (n++ === 0 ? reply(500, 'oops') : reply(200, { rows: [], nextCursor: null, count: 0 }))
    const p = fetchAllPages(cfg, { classify: true, doFetch: f })
    await vi.runAllTimersAsync()
    await expect(p).resolves.toMatchObject({ pages: 1 })
    expect(n).toBe(2)
    vi.useRealTimers()
  })
})

describe('requestDelete', () => {
  it('sends confirm and dryRun explicitly; dry run is the default shape', async () => {
    const bodies: Record<string, unknown>[] = []
    const f: FetchFn = async (_u, init) => {
      bodies.push(JSON.parse(init!.body!))
      return reply(200, { ok: true, dryRun: true, results: [], deleted: 0, wouldDelete: 0, bytes: 0 })
    }
    await requestDelete(cfg, [{ pathname: 'videos/x.mp4' }], { confirm: false, doFetch: f })
    await requestDelete(cfg, [{ pathname: 'videos/x.mp4' }], { confirm: true, doFetch: f })
    expect(bodies[0]).toMatchObject({ confirm: false, dryRun: true })
    expect(bodies[1]).toMatchObject({ confirm: true, dryRun: false })
  })
  it('rejects more than 20 items before any request', async () => {
    const f = vi.fn()
    await expect(requestDelete(cfg, Array.from({ length: 21 }, (_, i) => ({ pathname: 'p' + i })), { confirm: true, doFetch: f as never })).rejects.toThrow(/20/)
    expect(f).not.toHaveBeenCalled()
  })
  it('a confirmed delete is never retried automatically', async () => {
    const f = vi.fn(async () => reply(500, 'x'))
    await expect(requestDelete(cfg, [{ pathname: 'p' }], { confirm: true, doFetch: f as never })).rejects.toThrow()
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('applyExternalRefs (WordPress runs client-side in remote mode)', () => {
  const U = '11111111-1111-4111-8111-111111111111'
  const row = (over: Partial<ClassifiedBlob> = {}): ClassifiedBlob => ({
    pathname: 'videos/' + U + '.mp4',
    url: 'https://abc.public.blob.vercel-storage.com/videos/' + U + '.mp4',
    size: 5,
    uploadedAt: '2026-01-01T00:00:00Z',
    prefix: 'videos',
    classification: 'orphan',
    reasons: ['hiçbir referans yok'],
    refs: [],
    ...over,
  })
  const o = { failed: false, now: Date.parse('2026-12-15T00:00:00Z'), minAgeHours: 48 }
  it('keeps orphans when WordPress has no mention', () => {
    expect(applyExternalRefs([row()], [], o)[0].classification).toBe('orphan')
  })
  it('demotes an orphan whose URL appears in WordPress to referenced', () => {
    const r = row()
    const out = applyExternalRefs([r], [{ kind: 'url', value: r.url, table: 'wp:posts', column: 'content', rowId: '7' }], o)
    expect(out[0].classification).toBe('referenced')
  })
  it('demotes to belirsiz when only the uuid is mentioned, and when the WP scan failed', () => {
    const a = applyExternalRefs([row()], [{ kind: 'uuid', value: U, table: 'wp:posts', column: 'content', rowId: '7' }], o)
    expect(a[0].classification).toBe('belirsiz')
    expect(applyExternalRefs([row()], [], { ...o, failed: true })[0].classification).toBe('belirsiz')
  })
  it('does not touch non-orphans', () => {
    const r = row({ classification: 'referenced', reasons: ['url-ref'] })
    expect(applyExternalRefs([r], [], { ...o, failed: true })[0]).toBe(r)
  })
})
