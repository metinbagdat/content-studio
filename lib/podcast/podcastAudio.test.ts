import { describe, expect, it } from 'vitest'
import {
  blobPathnameBelongsTo,
  buildPodcastAudio,
  contentIdFromBlobPathname,
  parseDuration,
  podcastBlobPathname,
  readPodcastAudio,
  safeMp3Name,
  withPodcastAudio,
} from './podcastAudio'
import { blobClientUploadEnabled, podcastAudioMaxBytes, podcastAudioStorage, podcastFeedConfig } from './feedConfig'

const ID = 'e46e8903-1a32-48c3-86e4-414d23e698a8'

describe('podcastAudio', () => {
  it('parses durations', () => {
    expect(parseDuration('02:23')).toBe(143)
    expect(parseDuration('1:02:03')).toBe(3723)
    expect(parseDuration(55.4)).toBe(55)
    expect(parseDuration('abc')).toBeNull()
  })

  it('builds external audio and falls back to metadata duration', () => {
    const a = buildPodcastAudio({ url: 'https://cdn.example.com/01.mp3', sizeBytes: '2715415' }, '02:23', new Date('2027-01-01T00:00:00Z'))
    expect(a).toMatchObject({ storage: 'external', mimeType: 'audio/mpeg', sizeBytes: 2715415, durationSeconds: 143 })
  })

  it('detects vercel blob storage from URL', () => {
    const a = buildPodcastAudio({ url: 'https://abc.public.blob.vercel-storage.com/podcast-audio/x.mp3' }, null)
    expect(a.storage).toBe('vercel-blob')
  })

  it('rejects non-https and non-mp3', () => {
    expect(() => buildPodcastAudio({ url: 'http://x.com/a.mp3' }, null)).toThrow()
    expect(() => buildPodcastAudio({ url: 'https://x.com/a.wav', mimeType: 'audio/wav' }, null)).toThrow()
    expect(() => buildPodcastAudio({ url: 'https://x.com/a.mp3', storage: 'vercel-blob' }, null)).toThrow()
  })

  it('merges metadata without losing other keys', () => {
    const meta = { series: 's', duration: '02:23', audioUploaded: false }
    const a = buildPodcastAudio({ url: 'https://x.com/a.mp3' }, meta.duration)
    const next = withPodcastAudio(meta, a)
    expect(next.series).toBe('s')
    expect(next.duration).toBe('02:23')
    expect(next.audioUploaded).toBe(true)
    expect(readPodcastAudio(next)?.url).toBe('https://x.com/a.mp3')
    const cleared = withPodcastAudio(next, null)
    expect(cleared.podcastAudio).toBeUndefined()
    expect(cleared.audioUploaded).toBe(false)
    expect(readPodcastAudio({ podcastAudio: { url: 'http://insecure/a.mp3' } })).toBeNull()
  })

  it('builds safe blob pathnames bound to the record', () => {
    expect(safeMp3Name('C:\\ses\\01 Öğrenci Rehberi.MP3')).toBe('01-ogrenci-rehberi.mp3')
    const p = podcastBlobPathname(ID, '01-ogrenci-rehberi.mp3')
    expect(p).toBe('podcast-audio/' + ID + '/01-ogrenci-rehberi.mp3')
    expect(blobPathnameBelongsTo(p, ID)).toBe(true)
    expect(blobPathnameBelongsTo(p + '.exe', ID)).toBe(false)
    expect(blobPathnameBelongsTo('podcast-audio/other/a.mp3', ID)).toBe(false)
    expect(contentIdFromBlobPathname(p + '-x1y2.mp3')).toBe(ID)
  })
})

describe('feedConfig', () => {
  it('defaults to vercel-blob and supports external', () => {
    expect(podcastAudioStorage({})).toBe('vercel-blob')
    expect(podcastAudioStorage({ PODCAST_AUDIO_STORAGE: 'external' })).toBe('external')
    expect(blobClientUploadEnabled({ BLOB_READ_WRITE_TOKEN: 't' })).toBe(true)
    expect(blobClientUploadEnabled({ BLOB_READ_WRITE_TOKEN: 't', PODCAST_AUDIO_STORAGE: 'external' })).toBe(false)
    expect(blobClientUploadEnabled({})).toBe(false)
    expect(podcastAudioMaxBytes({})).toBe(50 * 1024 * 1024)
  })

  it('feed image is configurable', () => {
    expect(podcastFeedConfig({}).imageIsDefault).toBe(true)
    const c = podcastFeedConfig({ PODCAST_FEED_IMAGE_URL: 'https://example.com/cover.jpg' })
    expect(c.imageUrl).toBe('https://example.com/cover.jpg')
    expect(c.imageIsDefault).toBe(false)
    expect(podcastFeedConfig({ PODCAST_FEED_IMAGE_URL: 'http://insecure/c.jpg' }).imageIsDefault).toBe(true)
    expect(c.author).toBe('egitim.today')
  })
})
