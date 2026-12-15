import { describe, expect, it } from 'vitest'
import { planCopy, verifyBackup } from './copyPlan'

const src = [
  { pathname: 'videos/a.mp4', size: 100 },
  { pathname: 'audio/b.mp3', size: 50 },
  { pathname: 'images/c.png', size: 10 },
]

describe('planCopy (idempotent skip)', () => {
  it('copies everything into an empty bucket', () => {
    const p = planCopy(src, [])
    expect(p.toCopy.map((x) => x.pathname)).toEqual(['videos/a.mp4', 'audio/b.mp3', 'images/c.png'])
    expect(p.skipped).toHaveLength(0)
  })
  it('skips same key + same size, re-copies on size mismatch, copies missing', () => {
    const p = planCopy(src, [
      { key: 'videos/a.mp4', size: 100 },
      { key: 'audio/b.mp3', size: 49 },
    ])
    expect(p.skipped.map((x) => x.pathname)).toEqual(['videos/a.mp4'])
    expect(p.toCopy).toEqual([
      { pathname: 'audio/b.mp3', size: 50, reason: 'size-mismatch' },
      { pathname: 'images/c.png', size: 10, reason: 'missing' },
    ])
  })
  it('a second run after a complete copy has nothing to do', () => {
    const p = planCopy(src, src.map((s) => ({ key: s.pathname, size: s.size })))
    expect(p.toCopy).toHaveLength(0)
    expect(p.skipped).toHaveLength(3)
  })
  it('ignores extra R2 keys', () => {
    const p = planCopy(src, [{ key: 'other/x', size: 1 }])
    expect(p.toCopy).toHaveLength(3)
  })
})

describe('verifyBackup', () => {
  it('ok when every key exists with the same size', () => {
    const v = verifyBackup(src, [...src.map((s) => ({ key: s.pathname, size: s.size })), { key: 'extra', size: 1 }])
    expect(v.ok).toBe(true)
    expect(v.r2MatchCount).toBe(3)
    expect(v.r2MatchBytes).toBe(160)
    expect(v.blobBytes).toBe(160)
    expect(v.extra).toBe(1)
  })
  it('reports missing and size mismatches', () => {
    const v = verifyBackup(src, [
      { key: 'videos/a.mp4', size: 99 },
      { key: 'audio/b.mp3', size: 50 },
    ])
    expect(v.ok).toBe(false)
    expect(v.missing).toEqual(['images/c.png'])
    expect(v.sizeMismatch).toEqual([{ key: 'videos/a.mp4', blob: 100, r2: 99 }])
    expect(v.r2MatchCount).toBe(1)
  })
})
