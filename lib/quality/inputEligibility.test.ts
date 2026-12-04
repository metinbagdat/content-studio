import { describe, expect, it } from 'vitest'
import { podcastSourceEligibility } from './inputEligibility'

const article = 'TYT matematikte düzenli tekrar önemlidir. '.repeat(40)

describe('podcastSourceEligibility', () => {
  it('accepts a real article', () => {
    expect(podcastSourceEligibility(article)).toEqual({ ok: true })
  })

  it('rejects very short sources', () => {
    const r = podcastSourceEligibility('Kısa bir not.')
    expect(r.ok).toBe(false)
  })

  it('rejects Reels/video briefs even when above the minimum', () => {
    const brief = `Aci: Deneme bitince is bitmez.\nOutline:\n- Hook: x\n- Tip: y\n${'ek not '.repeat(200)}`
    const r = podcastSourceEligibility(brief)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/taslağı|kısa/)
  })

  it('does not flag a long article that merely mentions an outline', () => {
    const long = `${article.repeat(4)} Outline: bu makale bölümleri anlatır.`
    expect(podcastSourceEligibility(long)).toEqual({ ok: true })
  })
})
