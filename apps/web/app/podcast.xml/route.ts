import { NextResponse } from 'next/server'
import { listPublishedPodcastRecords } from '@/lib/podcast/podcastAudioDb'
import { buildPodcastRss, selectFeedItems } from '@/lib/podcast/rssFeed'
import { podcastFeedConfig } from '@/lib/podcast/feedConfig'

export const dynamic = 'force-dynamic'

/**
 * Herkese açık podcast RSS 2.0 feed'i: https://studio.egitim.today/podcast.xml
 * Yalnız PUBLISHED + PODCAST_SCRIPT + sesi bağlı kayıtlar. Yeni cron yok; her istekte DB'den okunur (CDN 5 dk önbellek).
 */
export async function GET() {
  try {
    const records = await listPublishedPodcastRecords()
    const xml = buildPodcastRss(selectFeedItems(records), podcastFeedConfig())
    return new NextResponse(xml, {
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600',
      },
    })
  } catch (err) {
    console.error('[podcast.xml]', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Feed oluşturulamadı' }, { status: 500 })
  }
}
