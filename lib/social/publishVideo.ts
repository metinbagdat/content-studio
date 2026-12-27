import type { ContentType } from '@prisma/client'
import { prisma } from '../prisma'
import { formatForPlatform } from '@content-studio/core/platforms/formats'
import { youtubeDescriptionFooter } from '../content/canonicalUrl'
import { applyRoleLeadMagnetCta } from '../growth/roleLeadMagnetCta'
import { generateVideoVariants, generateTikTokVideo } from '../video/generateVideo'
import { generatePodcastVideo } from '../video/generatePodcastVideo'
import type { AspectRatio } from '../video/renderVideo'
import { isServerlessRuntime } from '../storage/writableRoot'
import {
  isDurableMediaUrl,
  publicMediaVideoUrl,
  videoDiskPath,
} from '../video/videoStorage'

export type YouTubeMetadata = {
  title: string
  description: string
  tags: string[]
  isShort: boolean
}

export type ResolvedVideoMedia = {
  mediaId: string
  publicUrl: string
  diskPath: string
  aspect: AspectRatio
}

function readMeta(metadata: unknown): Record<string, unknown> {
  return metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : {}
}

function unfenceJson(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim()
}

/** Infer 16:9 long-form vs 9:16 Shorts from derivative metadata / content type. */
export function inferVideoAspect(
  contentType: ContentType,
  metadata: unknown,
): AspectRatio {
  const meta = readMeta(metadata)
  const atomKind = String(meta.atomKind || '')
  if (contentType === 'SHORT_VIDEO_SCRIPT' || atomKind === 'youtube_short') return '9:16'
  return '16:9'
}

export function isShortFormVideo(contentType: ContentType, metadata: unknown): boolean {
  return inferVideoAspect(contentType, metadata) === '9:16'
}

/** Build YouTube title/description/tags from script JSON or plain text. */
export function buildYouTubeMetadata(input: {
  title: string
  content: string
  contentType: ContentType
  metadata?: unknown
  sourceTitle?: string
  articleUrl?: string
}): YouTubeMetadata {
  const isShort = isShortFormVideo(input.contentType, input.metadata)
  const meta = readMeta(input.metadata)
  const articleUrl =
    input.articleUrl ||
    (typeof meta.articleUrl === 'string' ? meta.articleUrl : undefined)
  // learncon #2171: segment metadata varsa rol landing'i + audience; yoksa /analiz + audience=student.
  const footer = applyRoleLeadMagnetCta(
    youtubeDescriptionFooter(articleUrl),
    typeof meta.segment === 'string' ? meta.segment : null,
    'YOUTUBE',
  )
  const baseTitle = input.title || input.sourceTitle || 'egitim.today'
  const tags = ['egitim', 'education', 'learnconnect', 'egitimtoday']
  if (isShort) tags.push('Shorts')
  if (input.contentType === 'PODCAST_SCRIPT') tags.push('podcast')
  const topic = (input.sourceTitle || baseTitle)
    .toLocaleLowerCase('tr-TR')
    .replace(/[^a-z0-9çğıöşü\s]/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .slice(0, 3)
  for (const w of topic) {
    if (!tags.includes(w)) tags.push(w)
  }

  const raw = unfenceJson(input.content)
  try {
    const data = JSON.parse(raw) as {
      hook?: string
      caption?: string
      callToAction?: string
      welcome?: string
      cta?: string
      segments?: Array<{ title?: string; narration?: string; voice?: string; script?: string; visuals?: string; visual?: string }>
      scenes?: Array<{ title?: string; narration?: string; voice?: string; script?: string; visuals?: string; visual?: string }>
    }
    const hook = data.hook?.trim() || data.welcome?.trim() || ''
    const title = (hook || baseTitle.replace(/^Podcast:\s*/i, '').replace(/^PODCAST_SCRIPT:\s*/i, '')).slice(0, 100)
    const parts: string[] = []
    if (hook) parts.push(hook)
    const segs = data.segments || data.scenes || []
    for (const scene of segs) {
      const line = scene.script || scene.narration || scene.voice
      if (line?.trim()) parts.push(line.trim())
    }
    if (data.callToAction?.trim()) parts.push(data.callToAction.trim())
    if (data.cta?.trim()) parts.push(data.cta.trim())
    if (data.caption?.trim()) parts.push(data.caption.trim())
    parts.push(footer)
    if (isShort) parts.push('\n#Shorts')
    if (input.contentType === 'PODCAST_SCRIPT') parts.push('\n#Podcast')

    return {
      title,
      description: formatForPlatform(parts.join('\n\n'), 'YOUTUBE'),
      tags,
      isShort,
    }
  } catch {
    return {
      title: baseTitle.replace(/^Podcast:\s*/i, '').slice(0, 100),
      description: formatForPlatform(`${raw}${footer}`, 'YOUTUBE'),
      tags,
      isShort,
    }
  }
}

/** Post body stored on SocialMediaPost — description for YouTube upload. */
export function buildYouTubePostContent(input: {
  title: string
  content: string
  contentType: ContentType
  metadata?: unknown
  sourceTitle?: string
  articleUrl?: string
}): string {
  const meta = buildYouTubeMetadata(input)
  return meta.description
}

async function findCompletedVideo(derivedContentId: string, aspect: AspectRatio) {
  const files = await prisma.mediaFile.findMany({
    where: { derivedContentId, mediaType: 'VIDEO', processingStatus: 'COMPLETED' },
    orderBy: { createdAt: 'desc' },
  })
  if (!files.length) return null

  const derived = await prisma.derivedContent.findUnique({ where: { id: derivedContentId } })
  const meta = readMeta(derived?.metadata)
  const variants =
    (meta.videoVariants as Array<{ mediaId: string; aspect: AspectRatio }> | undefined) ||
    (meta.videoVariantsEn as Array<{ mediaId: string; aspect: AspectRatio }> | undefined)

  if (variants?.length) {
    const match = variants.find((v) => v.aspect === aspect)
    if (match) {
      const file = files.find((f) => f.id === match.mediaId)
      if (file) return file
    }
  }

  return files[0]
}

/** Ensure a watermarked MP4 exists (disk and/or durable Blob URL). */
export async function ensureGeneratedVideo(derivedContentId: string): Promise<ResolvedVideoMedia> {
  const derived = await prisma.derivedContent.findUnique({
    where: { id: derivedContentId },
    include: { source: true },
  })
  if (!derived) throw new Error('Derived content not found')

  const isPodcast = derived.contentType === 'PODCAST_SCRIPT'
  const isVideoScript = ['VIDEO_SCRIPT', 'SHORT_VIDEO_SCRIPT'].includes(derived.contentType)
  if (!isVideoScript && !isPodcast) {
    throw new Error(`${derived.contentType} video üretimi desteklenmiyor`)
  }

  const aspect = isPodcast ? '16:9' : inferVideoAspect(derived.contentType, derived.metadata)
  const existing = await findCompletedVideo(derivedContentId, aspect)

  const finish = async (result: ResolvedVideoMedia) => {
    const { clearReviewFault } = await import('../review/fault')
    await clearReviewFault(derivedContentId).catch(() => {})
    return result
  }

  if (existing?.fileUrl) {
    const durable = isDurableMediaUrl(existing.fileUrl)
    if (isServerlessRuntime() && !durable) {
      throw new Error(
        'Video Blob URL yok — yerelde ffmpeg ile üretip BLOB_READ_WRITE_TOKEN ile videos/ altına yükleyin (CS-SM-SEO-02)',
      )
    }
    return finish({
      mediaId: existing.id,
      publicUrl: durable ? existing.fileUrl : existing.fileUrl || publicMediaVideoUrl(existing.id),
      diskPath: videoDiskPath(`${existing.id}.mp4`),
      aspect,
    })
  }

  if (isServerlessRuntime()) {
    throw new Error(
      "Video üretimi Vercel'de yok — yerel npm run dev ile üretin; Blob URL oluşunca prod yayınlar",
    )
  }

  if (isPodcast) {
    const variants = await generatePodcastVideo(derivedContentId, [aspect])
    const variant = variants[0]
    if (!variant) throw new Error('Podcast video üretilemedi')
    return finish({
      mediaId: variant.mediaId,
      publicUrl: variant.publicUrl,
      diskPath: videoDiskPath(`${variant.mediaId}.mp4`),
      aspect,
    })
  }

  const variants =
    aspect === '9:16'
      ? await generateTikTokVideo(derivedContentId)
      : await generateVideoVariants(derivedContentId, [aspect])

  const variant = variants.find((v) => v.aspect === aspect) || variants[0]
  if (!variant) throw new Error('Video üretilemedi — ffmpeg/provider hatası')

  return finish({
    mediaId: variant.mediaId,
    publicUrl: variant.publicUrl,
    diskPath: videoDiskPath(`${variant.mediaId}.mp4`),
    aspect,
  })
}

export async function resolveVideoMediaUrls(derivedContentId: string): Promise<string[]> {
  try {
    const video = await ensureGeneratedVideo(derivedContentId)
    return [video.publicUrl]
  } catch (err) {
    console.warn('[resolveVideoMediaUrls]', derivedContentId, err)
    return []
  }
}
