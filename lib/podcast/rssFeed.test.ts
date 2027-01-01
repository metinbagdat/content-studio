import { describe, expect, it } from 'vitest'
import { buildPodcastRss, formatItunesDuration, rfc822, selectFeedItems, type PodcastFeedRecord } from './rssFeed'
import { podcastFeedConfig } from './feedConfig'

function rec(over: Partial<PodcastFeedRecord> & { metadata?: unknown }): PodcastFeedRecord {
  return {
    id: 'e46e8903-1a32-48c3-86e4-414d23e698a8',
    title: 'Podcast: egitim.today Öğrenci Rehberi',
    content: 'içerik',
    status: 'PUBLISHED',
    contentType: 'PODCAST_SCRIPT',
    publishedAt: new Date('2027-01-01T10:00:00Z'),
    createdAt: new Date('2026-12-31T10:00:00Z'),
    metadata: {
      seriesOrder: 1,
      duration: '02:23',
      showNotes: 'Notlar & <b>x</b> ]]> son',
      podcastAudio: {
        url: 'https://abc.public.blob.vercel-storage.com/podcast-audio/a.mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: 2715415,
        durationSeconds: 143,
        storage: 'vercel-blob',
      },
    },
    ...over,
  }
}

describe('rssFeed', () => {
  it('includes only published podcasts with audio and size', () => {
    const items = selectFeedItems([
      rec({}),
      rec({ id: 'draft', status: 'DRAFT' }),
      rec({ id: 'approved', status: 'APPROVED' }),
      rec({ id: 'video', contentType: 'VIDEO_SCRIPT' }),
      rec({ id: 'noaudio', metadata: { duration: '02:23' } }),
      rec({ id: 'nosize', metadata: { podcastAudio: { url: 'https://x.com/a.mp3' } } }),
    ])
    expect(items.map((i) => i.id)).toEqual(['e46e8903-1a32-48c3-86e4-414d23e698a8'])
    expect(items[0].title).toBe('egitim.today Öğrenci Rehberi')
  })

  it('renders Apple/Spotify compatible RSS', () => {
    const xml = buildPodcastRss(selectFeedItems([rec({})]), podcastFeedConfig({}))
    expect(xml).toContain('<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"')
    expect(xml).toContain('<language>tr</language>')
    expect(xml).toContain('<itunes:author>egitim.today</itunes:author>')
    expect(xml).toContain('<itunes:category text="Education"/>')
    expect(xml).toContain('<itunes:explicit>false</itunes:explicit>')
    expect(xml).toContain('<itunes:image href="https://www.egitim.today/icons/icon-512x512.png"/>')
    expect(xml).toContain('length="2715415" type="audio/mpeg"/>')
    expect(xml).toContain('<guid isPermaLink="false">content-studio:podcast:e46e8903-1a32-48c3-86e4-414d23e698a8</guid>')
    expect(xml).toContain('<pubDate>Fri, 01 Jan 2027 10:00:00 GMT</pubDate>')
    expect(xml).toContain('<itunes:duration>00:02:23</itunes:duration>')
    expect(xml).toContain('Notlar & <b>x</b> ]]]]><![CDATA[> son')
    expect(xml).toContain('<title>egitim.today Öğrenci Rehberi</title>')
  })

  it('renders an empty channel when nothing is published', () => {
    const xml = buildPodcastRss([], podcastFeedConfig({ PODCAST_FEED_IMAGE_URL: 'https://e.com/c.jpg' }), new Date('2027-01-02T00:00:00Z'))
    expect(xml).not.toContain('<item>')
    expect(xml).toContain('href="https://e.com/c.jpg"')
  })

  it('formats helpers', () => {
    expect(formatItunesDuration(3723)).toBe('01:02:03')
    expect(formatItunesDuration(null)).toBeNull()
    expect(rfc822(new Date('2027-01-03T07:05:09Z'))).toBe('Sun, 03 Jan 2027 07:05:09 GMT')
  })
})
