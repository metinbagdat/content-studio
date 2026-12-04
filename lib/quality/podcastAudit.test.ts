import { describe, expect, it } from 'vitest'
import { auditPodcast, findDuplicateGroups, summarizeAudit, type AuditRow } from './podcastAudit'

const sentence = 'Düzenli tekrar ve kısa deneme sınavları net artışını güvenilir biçimde destekler. '
const long = JSON.stringify({
  welcome: 'Merhaba, hoş geldin.',
  segments: [1, 2, 3].map((n) => ({ title: `B${n}`, script: sentence.repeat(30) })),
  cta: 'egitim.today',
})
const short = JSON.stringify({ welcome: 'Merhaba.', segments: [{ title: 'a', script: 'kısa' }], cta: 'x' })

const row = (id: string, content: string, t = 0, title = 'Podcast: A'): AuditRow => ({
  id,
  title,
  content,
  status: 'IN_REVIEW',
  sourceId: 's1',
  createdAt: new Date(1_700_000_000_000 + t),
})

describe('auditPodcast', () => {
  it('classifies ok / short / invalid', () => {
    expect(auditPodcast(row('a', long), 480).bucket).toBe('ok')
    expect(auditPodcast(row('b', short), 480).bucket).toBe('short')
    expect(auditPodcast(row('c', 'düz metin'), 480).bucket).toBe('invalid')
  })

  it('a lower calibrated gate lets a shorter script pass', () => {
    expect(auditPodcast(row('a', long), 2000).bucket).toBe('short')
    expect(auditPodcast(row('a', long), 60).bucket).toBe('ok')
  })
})

describe('findDuplicateGroups', () => {
  it('groups identical episodes oldest-first and ignores distinct ones', () => {
    const groups = findDuplicateGroups([row('new', long, 50), row('old', long, 10), row('other', short, 20, 'Podcast: B')])
    expect(groups).toHaveLength(1)
    expect(groups[0].map((r) => r.id)).toEqual(['old', 'new'])
  })
})

describe('summarizeAudit', () => {
  it('counts buckets', () => {
    const s = summarizeAudit([auditPodcast(row('a', long), 480), auditPodcast(row('b', short), 480)])
    expect(s).toMatchObject({ total: 2, ok: 1, short: 1, invalid: 0 })
  })
})
