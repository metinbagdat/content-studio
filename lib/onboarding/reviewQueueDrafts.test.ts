import { describe, expect, it } from 'vitest'
import { loadOnboardingSeries } from './onboardingSeries'
import { buildReviewQueueDrafts, validateReviewQueueDrafts } from './reviewQueueDrafts'

const series = loadOnboardingSeries()
const drafts = buildReviewQueueDrafts(series)

describe('learncon #2805 onay kuyruğu taslakları', () => {
  it('8 senaryonun her biri için bir taslak üretir', () => {
    expect(drafts).toHaveLength(series.videos.length)
    expect(drafts.length).toBeGreaterThanOrEqual(8)
    expect(validateReviewQueueDrafts(drafts)).toEqual([])
  })

  it('taslaklar yalnız IN_REVIEW olur, otomatik yayın kapalıdır', () => {
    for (const d of drafts) {
      expect(d.status).toBe('IN_REVIEW')
      expect(d.metadata.autoPublish).toBe(false)
      expect(d.metadata.humanReviewRequired).toBe(true)
      expect(d.metadata.youtubePrivacy).toBe('public')
    }
  })

  it('kısa videolar SHORT_VIDEO_SCRIPT, rehberler VIDEO_SCRIPT olur', () => {
    for (const d of drafts) {
      expect(d.contentType).toBe(d.metadata.kind === 'short' ? 'SHORT_VIDEO_SCRIPT' : 'VIDEO_SCRIPT')
    }
  })

  it('senaryolar artık üründe olan özellikleri planlanan olarak anlatmaz', () => {
    const text = series.videos.map((v) => v.narrationFull).join(' ')
    expect(text).not.toContain('planlanıyor ve aşamalı olarak açılacak')
    expect(text).not.toContain('aşamalı şekilde açılacaktır')
  })
})
