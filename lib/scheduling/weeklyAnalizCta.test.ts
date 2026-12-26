import { describe, expect, it } from 'vitest'
import {
  hasAnalizUtmCta,
  istanbulWeekRange,
  summarizeWeeklyAnalizCta,
  weeklyAnalizMinimumFromEnv,
} from './weeklyAnalizCta'

const cta = (src: string) =>
  `Kanca\n\n→ Ücretsiz analiz: https://egitim.today/analiz?utm_source=${src}&utm_medium=social&utm_campaign=sm_analiz`

describe('#2153 weekly SM → /analiz CTA', () => {
  it('detects /analiz links that carry utm_source and utm_medium', () => {
    expect(hasAnalizUtmCta(cta('tiktok'))).toBe(true)
    expect(hasAnalizUtmCta('https://www.egitim.today/analiz?utm_source=youtube&utm_medium=social')).toBe(true)
    expect(hasAnalizUtmCta('https://egitim.today/analiz')).toBe(false)
    expect(hasAnalizUtmCta('https://egitim.today/analiz?utm_source=tiktok')).toBe(false)
    expect(hasAnalizUtmCta('→ egitim.today: https://egitim.today')).toBe(false)
    expect(hasAnalizUtmCta(null)).toBe(false)
  })

  it('uses the Istanbul Monday-Sunday week', () => {
    // 2026-12-26 Saturday 20:00 Istanbul = 17:00 UTC
    const { start, end } = istanbulWeekRange(new Date('2026-12-26T17:00:00Z'))
    expect(start.toISOString()).toBe('2026-12-20T21:00:00.000Z') // Mon 2026-12-21 00:00 +03
    expect(end.toISOString()).toBe('2026-12-27T21:00:00.000Z')
    // Sunday 23:30 Istanbul still in the same week; Monday 00:10 next week
    expect(istanbulWeekRange(new Date('2026-12-27T20:30:00Z')).start.toISOString()).toBe(start.toISOString())
    expect(istanbulWeekRange(new Date('2026-12-27T21:10:00Z')).start.toISOString()).toBe(end.toISOString())
  })

  it('counts scheduled/published TikTok, IG, YT posts in the week and CTA coverage', () => {
    const now = new Date('2026-12-26T17:00:00Z')
    const summary = summarizeWeeklyAnalizCta(
      [
        { platform: 'TIKTOK', status: 'SCHEDULED', scheduledAt: '2026-12-22T10:00:00Z', postContent: cta('tiktok') },
        { platform: 'INSTAGRAM', status: 'PUBLISHED', publishedAt: '2026-12-23T10:00:00Z', postContent: cta('instagram') },
        { platform: 'YOUTUBE', status: 'PUBLISHED', publishedAt: '2026-12-24T10:00:00Z', postContent: 'eski açıklama https://egitim.today' },
        { platform: 'YOUTUBE', status: 'DRAFT', scheduledAt: '2026-12-24T10:00:00Z', postContent: cta('youtube') },
        { platform: 'LINKEDIN', status: 'PUBLISHED', publishedAt: '2026-12-24T10:00:00Z', postContent: cta('linkedin') },
        { platform: 'TIKTOK', status: 'PUBLISHED', publishedAt: '2026-12-15T10:00:00Z', postContent: cta('tiktok') },
      ],
      { now },
    )
    expect(summary.totalPosts).toBe(3)
    expect(summary.withAnalizCta).toBe(2)
    expect(summary.missingAnalizCta).toBe(1)
    expect(summary.minimum).toBeNull()
    expect(summary.meetsMinimum).toBeNull()
    expect(summary.rows.find((r) => r.platform === 'YOUTUBE')).toEqual({ platform: 'YOUTUBE', posts: 1, withAnalizCta: 0 })

    const withMin = summarizeWeeklyAnalizCta(
      [{ platform: 'TIKTOK', status: 'SCHEDULED', scheduledAt: '2026-12-22T10:00:00Z', postContent: cta('tiktok') }],
      { now, minimum: 2 },
    )
    expect(withMin.meetsMinimum).toBe(false)
  })

  it('reads the optional weekly minimum from env', () => {
    expect(weeklyAnalizMinimumFromEnv('3')).toBe(3)
    expect(weeklyAnalizMinimumFromEnv('')).toBeNull()
    expect(weeklyAnalizMinimumFromEnv('0')).toBeNull()
    expect(weeklyAnalizMinimumFromEnv(undefined)).toBeNull()
  })
})
