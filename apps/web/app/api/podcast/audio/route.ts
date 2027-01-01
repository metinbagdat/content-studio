import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@content-studio/core/auth'
import { PodcastAudioError } from '@/lib/podcast/podcastAudio'
import { attachPodcastAudio, detachPodcastAudio, getPodcastAudio, listPodcastRecords } from '@/lib/podcast/podcastAudioDb'
import { blobClientUploadEnabled, podcastAudioMaxBytes, podcastAudioStorage, podcastFeedUrl } from '@/lib/podcast/feedConfig'

export const dynamic = 'force-dynamic'

function fail(err: unknown) {
  const status = err instanceof PodcastAudioError ? err.status : 400
  const message = err instanceof Error ? err.message : String(err)
  return NextResponse.json({ error: message }, { status })
}

/**
 * Admin: podcast kayıtları ve ses durumu.
 * GET /api/podcast/audio            → liste + depo ayarı
 * GET /api/podcast/audio?id=<uuid>  → tek kayıt
 */
export async function GET(req: NextRequest) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const id = req.nextUrl.searchParams.get('id')
    if (id) return NextResponse.json(await getPodcastAudio(id))
    return NextResponse.json({
      storage: podcastAudioStorage(),
      blobClientUpload: blobClientUploadEnabled(),
      maxBytes: podcastAudioMaxBytes(),
      feedUrl: podcastFeedUrl(),
      items: await listPodcastRecords(),
    })
  } catch (err) {
    return fail(err)
  }
}

/**
 * Admin: harici (veya önceden yüklenmiş) bir MP3 adresini kayda bağlar. Yükleme yapmaz.
 * POST /api/podcast/audio  { id, url, sizeBytes?, durationSeconds?, mimeType?, storage?, originalFilename? }
 * Kayıt durumu değişmez.
 */
export async function POST(req: NextRequest) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    const id = String(body.id || body.contentId || '')
    if (!id) throw new PodcastAudioError('id gerekli')
    const result = await attachPodcastAudio(id, {
      url: body.url,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      durationSeconds: body.durationSeconds,
      storage: body.storage,
      pathname: body.pathname,
      originalFilename: body.originalFilename,
    })
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return fail(err)
  }
}

/** Admin: ses bağlantısını kaldırır (Blob dosyası silinmez). DELETE /api/podcast/audio?id=<uuid> */
export async function DELETE(req: NextRequest) {
  if (!requireAdmin(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const id = req.nextUrl.searchParams.get('id') || ''
    if (!id) throw new PodcastAudioError('id gerekli')
    return NextResponse.json({ ok: true, ...(await detachPodcastAudio(id)) })
  } catch (err) {
    return fail(err)
  }
}
