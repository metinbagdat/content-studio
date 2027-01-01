/**
 * lib/podcast/rssFeed.ts — podcast RSS 2.0 (iTunes/Apple + Spotify uyumlu) üretimi. Saf mantık: DB/ağ yok.
 */

import { asRecord, readPodcastAudio } from './podcastAudio'
import type { PodcastFeedConfig } from './feedConfig'

export type PodcastFeedRecord = {
  id: string
  title: string
  content: string
  metadata: unknown
  status: string
  contentType: string
  publishedAt: Date | string | null
  createdAt: Date | string
}

export type PodcastFeedItem = {
  id: string
  title: string
  description: string
  audioUrl: string
  mimeType: string
  sizeBytes: number
  durationSeconds: number | null
  pubDate: Date
  episode: number | null
  imageUrl: string | null
  link: string | null
}

export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function cdata(value: string): string {
  return '<![CDATA[' + value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\]\]>/g, ']]]]><![CDATA[>') + ']]>'
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** RFC 822 tarihi (RSS pubDate), GMT. */
export function rfc822(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    DAYS[date.getUTCDay()] + ', ' + p(date.getUTCDate()) + ' ' + MONTHS[date.getUTCMonth()] + ' ' + date.getUTCFullYear() +
    ' ' + p(date.getUTCHours()) + ':' + p(date.getUTCMinutes()) + ':' + p(date.getUTCSeconds()) + ' GMT'
  )
}

/** itunes:duration — HH:MM:SS */
export function formatItunesDuration(seconds: number | null): string | null {
  if (!seconds || seconds <= 0) return null
  const s = Math.round(seconds)
  const p = (n: number) => String(n).padStart(2, '0')
  return p(Math.floor(s / 3600)) + ':' + p(Math.floor((s % 3600) / 60)) + ':' + p(s % 60)
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function intOrNull(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(n) ? Math.round(n) : null
}

/**
 * Feed'e girecek kayıtlar: yalnız PUBLISHED + PODCAST_SCRIPT + https ses adresi + bilinen boyut.
 * (enclosure length zorunlu; boyutu bilinmeyen kayıt atlanır.)
 */
export function selectFeedItems(records: PodcastFeedRecord[]): PodcastFeedItem[] {
  const items: PodcastFeedItem[] = []
  for (const r of records) {
    if (r.status !== 'PUBLISHED' || r.contentType !== 'PODCAST_SCRIPT') continue
    const audio = readPodcastAudio(r.metadata)
    if (!audio || !audio.sizeBytes) continue
    const meta = asRecord(r.metadata)
    const description = str(meta.showNotes) || r.content || ''
    const thumb = str(meta.podcastImageUrl)
    const video = str(meta.videoUrl)
    items.push({
      id: r.id,
      title: r.title.replace(/^Podcast:\s*/i, '').trim() || r.title,
      description,
      audioUrl: audio.url,
      mimeType: audio.mimeType,
      sizeBytes: audio.sizeBytes,
      durationSeconds: audio.durationSeconds,
      pubDate: toDate(r.publishedAt) || toDate(r.createdAt) || new Date(0),
      episode: intOrNull(meta.seriesOrder) ?? intOrNull(meta.episodeIndex),
      imageUrl: thumb && /^https:\/\//i.test(thumb) ? thumb : null,
      link: video && /^https:\/\//i.test(video) ? video : null,
    })
  }
  return items.sort((a, b) => b.pubDate.getTime() - a.pubDate.getTime())
}

export function buildPodcastRss(items: PodcastFeedItem[], config: PodcastFeedConfig, now = new Date()): string {
  const feedUrl = config.siteUrl.replace(/\/$/, '') + '/podcast.xml'
  const lastBuild = items.length ? items[0].pubDate : now
  const lines: string[] = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push(
    '<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">',
  )
  lines.push('  <channel>')
  lines.push('    <title>' + escapeXml(config.title) + '</title>')
  lines.push('    <link>' + escapeXml(config.link) + '</link>')
  lines.push('    <atom:link href="' + escapeXml(feedUrl) + '" rel="self" type="application/rss+xml"/>')
  lines.push('    <description>' + escapeXml(config.description) + '</description>')
  lines.push('    <language>' + escapeXml(config.language) + '</language>')
  lines.push('    <lastBuildDate>' + rfc822(lastBuild) + '</lastBuildDate>')
  lines.push('    <generator>content-studio</generator>')
  lines.push('    <itunes:author>' + escapeXml(config.author) + '</itunes:author>')
  lines.push('    <itunes:summary>' + escapeXml(config.description) + '</itunes:summary>')
  lines.push('    <itunes:type>episodic</itunes:type>')
  lines.push('    <itunes:image href="' + escapeXml(config.imageUrl) + '"/>')
  lines.push('    <image>')
  lines.push('      <url>' + escapeXml(config.imageUrl) + '</url>')
  lines.push('      <title>' + escapeXml(config.title) + '</title>')
  lines.push('      <link>' + escapeXml(config.link) + '</link>')
  lines.push('    </image>')
  if (config.ownerEmail) {
    lines.push('    <itunes:owner>')
    lines.push('      <itunes:name>' + escapeXml(config.author) + '</itunes:name>')
    lines.push('      <itunes:email>' + escapeXml(config.ownerEmail) + '</itunes:email>')
    lines.push('    </itunes:owner>')
  }
  lines.push('    <itunes:category text="' + escapeXml(config.category) + '"/>')
  lines.push('    <itunes:explicit>false</itunes:explicit>')

  for (const item of items) {
    lines.push('    <item>')
    lines.push('      <title>' + escapeXml(item.title) + '</title>')
    lines.push('      <description>' + cdata(item.description) + '</description>')
    lines.push('      <content:encoded>' + cdata(item.description.replace(/\n/g, '<br/>\n')) + '</content:encoded>')
    if (item.link) lines.push('      <link>' + escapeXml(item.link) + '</link>')
    lines.push(
      '      <enclosure url="' + escapeXml(item.audioUrl) + '" length="' + item.sizeBytes + '" type="' + escapeXml(item.mimeType) + '"/>',
    )
    lines.push('      <guid isPermaLink="false">content-studio:podcast:' + escapeXml(item.id) + '</guid>')
    lines.push('      <pubDate>' + rfc822(item.pubDate) + '</pubDate>')
    const dur = formatItunesDuration(item.durationSeconds)
    if (dur) lines.push('      <itunes:duration>' + dur + '</itunes:duration>')
    if (item.episode !== null) lines.push('      <itunes:episode>' + item.episode + '</itunes:episode>')
    lines.push('      <itunes:author>' + escapeXml(config.author) + '</itunes:author>')
    if (item.imageUrl) lines.push('      <itunes:image href="' + escapeXml(item.imageUrl) + '"/>')
    lines.push('      <itunes:explicit>false</itunes:explicit>')
    lines.push('    </item>')
  }

  lines.push('  </channel>')
  lines.push('</rss>')
  return lines.join('\n') + '\n'
}
