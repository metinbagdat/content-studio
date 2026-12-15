import { describe, expect, it } from 'vitest'
import { chunk, gateOnBackup, gateOnR2, isMarked, selectDeletionCandidates } from './deletePlan'

const HOST = 'abc.public.blob.vercel-storage.com'
const id = (n: number) => '0000000' + n + '-0000-4000-8000-000000000000'
const mk = (n: number, cls: string, sil: string, size = '10') => ({
  pathname: 'videos/' + id(n) + '.mp4',
  url: 'https://' + HOST + '/videos/' + id(n) + '.mp4',
  size,
  classification: cls,
  sil,
})

describe('selectDeletionCandidates', () => {
  it('only deletes marked orphan rows', () => {
    const rows = [mk(1, 'orphan', 'evet'), mk(2, 'orphan', ''), mk(3, 'referenced', 'x'), mk(4, 'belirsiz', '1')]
    const r = selectDeletionCandidates(rows)
    expect(r.marked).toBe(3)
    expect(r.eligible.map((c) => c.pathname)).toEqual([mk(1, '', '').pathname])
    expect(r.skipped.map((s) => s.reason).join('|')).toMatch(/referenced/)
    expect(r.skipped.map((s) => s.reason).join('|')).toMatch(/belirsiz/)
  })
  it('belirsiz only with includeBelirsiz; referenced never', () => {
    const rows = [mk(4, 'belirsiz', 'e'), mk(3, 'referenced', 'e')]
    const r = selectDeletionCandidates(rows, { includeBelirsiz: true })
    expect(r.eligible).toHaveLength(1)
    expect(r.eligible[0].classification).toBe('belirsiz')
  })
  it('rejects tampered rows (url/pathname mismatch, bad key, bad size)', () => {
    const bad1 = { ...mk(1, 'orphan', 'e'), url: 'https://' + HOST + '/videos/' + id(2) + '.mp4' }
    const bad2 = { ...mk(2, 'orphan', 'e'), pathname: 'secret/file.txt', url: 'https://' + HOST + '/secret/file.txt' }
    const bad3 = mk(3, 'orphan', 'e', 'abc')
    const bad4 = { ...mk(4, 'orphan', 'e'), url: 'https://evil.example.com/videos/' + id(4) + '.mp4' }
    const r = selectDeletionCandidates([bad1, bad2, bad3, bad4])
    expect(r.eligible).toHaveLength(0)
    expect(r.skipped).toHaveLength(4)
  })
  it('caps the number per run with max', () => {
    const rows = [1, 2, 3].map((n) => mk(n, 'orphan', 'e'))
    const r = selectDeletionCandidates(rows, { max: 2 })
    expect(r.eligible).toHaveLength(2)
    expect(r.skipped).toHaveLength(1)
  })
  it('isMarked accepts common yes values', () => {
    for (const v of ['e', 'E', 'evet', 'x', '1', 'yes']) expect(isMarked(v)).toBe(true)
    for (const v of ['', 'hayır', '0', undefined]) expect(isMarked(v)).toBe(false)
  })
})

describe('gateOnR2', () => {
  const c = (n: number, size: number) => ({ pathname: 'videos/' + id(n) + '.mp4', url: 'u', size, classification: 'orphan' })
  it('requires the key to exist in R2 with the same size', () => {
    const sizes = new Map<string, number | null>([
      [c(1, 10).pathname, 10],
      [c(2, 10).pathname, null],
      [c(3, 10).pathname, 9],
    ])
    const g = gateOnR2([c(1, 10), c(2, 10), c(3, 10), c(4, 10)], sizes)
    expect(g.ok.map((x) => x.pathname)).toEqual([c(1, 10).pathname])
    expect(g.skipped).toHaveLength(3)
  })
})

describe('gateOnBackup (local folder)', () => {
  it('uses the given wording and the same exact-size rule', () => {
    const cand = { pathname: 'videos/' + id(1) + '.mp4', url: 'u', size: 10, classification: 'orphan' }
    const ok = gateOnBackup([cand], new Map([[cand.pathname, 10]]), 'yerel yedekte')
    expect(ok.ok).toHaveLength(1)
    const miss = gateOnBackup([cand], new Map([[cand.pathname, null]]), 'yerel yedekte')
    expect(miss.skipped[0].reason).toMatch(/yerel yedekte yok/)
    const diff = gateOnBackup([cand], new Map([[cand.pathname, 3]]), 'yerel yedekte')
    expect(diff.skipped[0].reason).toMatch(/boyut farklı/)
  })
})

describe('chunk', () => {
  it('splits into small batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
  })
})
