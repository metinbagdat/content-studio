import { describe, expect, it } from 'vitest'
import { calibrateGate, type GateSample } from './adaptiveGate'

const opts = { target: 480, floor: 180, ceil: 600 }
const mk = (vals: number[], accepted: boolean): GateSample[] => vals.map((value) => ({ value, accepted }))

describe('calibrateGate', () => {
  it('uses the default target when there is too little evidence', () => {
    const d = calibrateGate([...mk([500, 520], true), ...mk([60], false)], opts)
    expect(d.basis).toBe('default')
    expect(d.value).toBe(480)
  })

  it('learns the cut that separates approvals from rejections', () => {
    const accepted = mk([300, 320, 340, 360, 380, 400, 420, 440, 460], true)
    const rejected = mk([40, 60, 80, 100, 120, 140, 160, 180, 200], false)
    const d = calibrateGate([...accepted, ...rejected], opts)
    expect(d.basis).toBe('learned')
    expect(d.value).toBeGreaterThanOrEqual(180)
    expect(d.value).toBeLessThanOrEqual(300)
    expect(d.separation).toBeGreaterThan(0.95)
  })

  it('never goes below the floor even if reviewers approved very short items', () => {
    const accepted = mk([30, 40, 50, 60, 70, 80, 90, 100, 110], true)
    const rejected = mk([1, 2, 3, 4, 5, 6, 7, 8, 9], false)
    const d = calibrateGate([...accepted, ...rejected], opts)
    expect(d.value).toBe(180)
    expect(d.reason).toMatch(/sınıra çekildi/)
  })

  it('falls back when the metric does not explain decisions', () => {
    const vals = [100, 200, 300, 400, 500, 600, 700, 800]
    const d = calibrateGate([...mk(vals, true), ...mk(vals, false)], opts)
    expect(d.basis).toBe('default')
    expect(d.value).toBe(480)
  })

  it('ignores invalid samples', () => {
    const d = calibrateGate([{ value: NaN, accepted: true }, { value: -5, accepted: false }], opts)
    expect(d.basis).toBe('default')
  })
})
