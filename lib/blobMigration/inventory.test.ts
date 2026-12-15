import { describe, expect, it } from 'vitest'
import { healthLines } from './inventory'
import type { Summary } from './classify'

const summary = {
  total: { count: 10, bytes: 900 * 1024 * 1024 },
  byClass: { referenced: { count: 6, bytes: 500 * 1024 * 1024 }, orphan: { count: 3, bytes: 300 * 1024 * 1024 }, belirsiz: { count: 1, bytes: 100 * 1024 * 1024 } },
  byPrefix: {},
  largestOrphans: [{ pathname: 'videos/a.mp4', size: 200 * 1024 * 1024, uploadedAt: '2026-01-01T00:00:00Z' }],
} as unknown as Summary

describe('healthLines', () => {
  it('prints totals, class split, top orphan and the approximate-count caveat', () => {
    const lines = healthLines({ summary, listCalls: 2, wpNote: 'WordPress taraması yapılmadı' })
    expect(lines.every((l) => l.startsWith('[blob]'))).toBe(true)
    expect(lines.join('\n')).toMatch(/10 nesne/)
    expect(lines.join('\n')).toMatch(/sahipsiz=3/)
    expect(lines.join('\n')).toMatch(/videos\/a\.mp4/)
    expect(lines.join('\n')).toMatch(/blob:inventory/)
  })
  it('omits the largest-orphans line when there are none', () => {
    const s = { ...summary, largestOrphans: [] } as Summary
    expect(healthLines({ summary: s, listCalls: 1, wpNote: 'x' })).toHaveLength(3)
  })
})
