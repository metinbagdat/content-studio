import { NextRequest, NextResponse } from 'next/server'
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client'
import { requireAdmin } from '@content-studio/core/auth'
import { prisma } from '@/lib/prisma'
import {
  blobClientUploadEnabled,
  podcastAudioMaxBytes,
  podcastAudioStorage,
  PODCAST_AUDIO_ALLOWED_MIME,
  PODCAST_BLOB_PREFIX,
} from '@/lib/podcast/feedConfig'
import {
  PodcastAudioError,
  blobPathnameBelongsTo,
  contentIdFromBlobPathname,
  isUuid,
  parseDuration,
} from '@/lib/podcast/podcastAudio'
import { attachPodcastAudio } from '@/lib/podcast/podcastAudioDb'

export const dynamic = 'force-dynamic'

type ClientPayload = {
  contentId?: string
  sizeBytes?: number
  durationSeconds?: number
  originalFilename?: string
}

function parsePayload(raw: string | null | undefined): ClientPayload {
  if (!raw) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? (v as ClientPayload) : {}
  } catch {
    return {}
  }
}

async function assertPodcastRecord(contentId: unknown) {
  if (!isUuid(contentId)) throw new PodcastAudioError('contentId geçerli bir UUID olmalı')
  const record = await prisma.derivedContent.findUnique({ where: { id: contentId }, select: { contentType: true } })
  if (!record) throw new PodcastAudioError('Kayıt bulunamadı', 404)
  if (record.contentType !== 'PODCAST_SCRIPT') throw new PodcastAudioError('Yalnız PODCAST_SCRIPT kayıtlarına ses yüklenebilir')
  return contentId
}

/**
 * Admin: tarayıcıdan Vercel Blob'a doğrudan MP3 yükleme (client upload).
 * Dosya Next.js fonksiyonundan geçmez → Vercel ~4.5 MB gövde sınırı geçerli değil.
 *
 * 1) Tarayıcı @vercel/blob/client upload() ile buraya token ister (x-admin-key başlığı gerekir).
 * 2) Tarayıcı dosyayı doğrudan Blob'a yükler (yol: podcast-audio/{contentId}/{dosya}.mp3).
 * 3) Tarayıcı sonucu POST /api/podcast/audio ile kayda bağlar (yerelde callback gelmediği için).
 *    Prod'da Vercel Blob ayrıca blob.upload-completed callback'i gönderir; o da kayda bağlar (idempotent).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null
  if (!body || typeof body !== 'object' || !('type' in body)) {
    return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 })
  }

  if (body.type === 'blob.generate-client-token') {
    if (!requireAdmin(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (podcastAudioStorage() !== 'vercel-blob') {
      return NextResponse.json(
        { error: 'PODCAST_AUDIO_STORAGE=external — Blob yüklemesi kapalı; harici URL bağlayın (POST /api/podcast/audio)' },
        { status: 409 },
      )
    }
    if (!blobClientUploadEnabled()) {
      return NextResponse.json({ error: 'BLOB_READ_WRITE_TOKEN sunucuda yok' }, { status: 500 })
    }
  }

  try {
    const json = await handleUpload({
      request: req,
      body,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const payload = parsePayload(clientPayload)
        const contentId = await assertPodcastRecord(payload.contentId)
        if (!pathname.startsWith(PODCAST_BLOB_PREFIX) || !blobPathnameBelongsTo(pathname, contentId)) {
          throw new PodcastAudioError('Yol podcast-audio/{contentId}/...mp3 olmalı')
        }
        return {
          allowedContentTypes: [...PODCAST_AUDIO_ALLOWED_MIME],
          maximumSizeInBytes: podcastAudioMaxBytes(),
          addRandomSuffix: true,
          allowOverwrite: false,
          validUntil: Date.now() + 30 * 60 * 1000,
          tokenPayload: JSON.stringify({
            contentId,
            sizeBytes: payload.sizeBytes ?? null,
            durationSeconds: payload.durationSeconds ?? null,
            originalFilename: payload.originalFilename ?? null,
          }),
        }
      },
      onUploadCompleted: async ({ blob, tokenPayload }) => {
        // Vercel Blob tarafından imzalı olarak çağrılır (admin başlığı yoktur).
        const payload = parsePayload(tokenPayload)
        const contentId = payload.contentId || contentIdFromBlobPathname(blob.pathname)
        if (!contentId || !blobPathnameBelongsTo(blob.pathname, contentId)) return
        await attachPodcastAudio(contentId, {
          url: blob.url,
          mimeType: blob.contentType || 'audio/mpeg',
          sizeBytes: payload.sizeBytes ?? undefined,
          durationSeconds: parseDuration(payload.durationSeconds) ?? undefined,
          storage: 'vercel-blob',
          pathname: blob.pathname,
          originalFilename: payload.originalFilename ?? undefined,
        })
      },
    })
    return NextResponse.json(json)
  } catch (err) {
    const status = err instanceof PodcastAudioError ? err.status : 400
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status })
  }
}
