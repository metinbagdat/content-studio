import type { SocialPlatform } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { publishPost } from '@/lib/social/publish'
import type { DistributionAudienceRole } from '../audiences'
import { hashEvidence, resolveAppBaseUrl } from '../tokens'
import {
  getAllChannelStatusCards,
  ORGANIC_CHANNEL_CONNECTORS,
} from './connectors'
import type { ChannelAccountSummary, OrganicChannelId } from './types'

function isDryRunAccount(account: { accountId: string; config: unknown }): boolean {
  if (account.accountId.startsWith('dryrun_')) return true
  if (account.config && typeof account.config === 'object' && 'dryRun' in account.config) {
    const v = (account.config as { dryRun?: unknown }).dryRun
    return v === true || v === 'true' || v === '1'
  }
  return false
}

export async function getOrganicDistributionOverview() {
  const [rawAccounts, recentContents, auditLogs] = await Promise.all([
    prisma.socialMediaAccount.findMany({
      where: { isActive: true },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        platform: true,
        accountName: true,
        accountId: true,
        isActive: true,
        tokenExpiry: true,
        config: true,
      },
    }),
    prisma.derivedContent.findMany({
      orderBy: { createdAt: 'desc' },
      take: 40,
      include: {
        source: { select: { id: true, title: true, tags: true } },
        mediaFiles: {
          select: { id: true, mediaType: true, fileUrl: true, processingStatus: true },
        },
      },
    }),
    prisma.distributionAuditLog.findMany({
      where: {
        action: {
          in: [
            'organic_publish_succeeded',
            'organic_publish_failed',
            'organic_publish_queued',
            'organic_publish_blocked',
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
  ])

  const accounts: ChannelAccountSummary[] = rawAccounts.map((a) => ({
    id: a.id,
    platform: a.platform,
    accountName: a.accountName,
    accountId: a.accountId,
    isActive: a.isActive,
    tokenExpiry: a.tokenExpiry,
    isDryRun: isDryRunAccount(a),
  }))

  const channels = getAllChannelStatusCards(process.env, accounts)

  return {
    channels,
    contents: recentContents.map((c) => ({
      id: c.id,
      title: c.title,
      contentType: c.contentType,
      status: c.status,
      excerpt: c.content.slice(0, 260),
      sourceTitle: c.source.title,
      sourceTags: c.source.tags,
      hasVideoMedia: c.mediaFiles.some(
        (m) => m.mediaType === 'VIDEO' && Boolean(m.fileUrl),
      ),
      mediaUrls: c.mediaFiles.map((m) => m.fileUrl).filter(Boolean),
      createdAt: c.createdAt.toISOString(),
    })),
    auditLogs: auditLogs.map((l) => ({
      id: l.id,
      action: l.action,
      actor: l.actor,
      metadata: l.metadata,
      createdAt: l.createdAt.toISOString(),
    })),
  }
}

export async function previewOrganicDistribution(params: {
  derivedContentId: string
  channel: OrganicChannelId
  audienceRole: DistributionAudienceRole
  customText?: string
  appendLandingLink?: boolean
}) {
  const content = await prisma.derivedContent.findUnique({
    where: { id: params.derivedContentId },
    include: { mediaFiles: true },
  })
  if (!content) {
    return { ok: false as const, error: 'İçerik kaydı bulunamadı.' }
  }

  const connector = ORGANIC_CHANNEL_CONNECTORS[params.channel]
  const mediaUrls = content.mediaFiles.map((m) => m.fileUrl).filter(Boolean)
  const hasVideoMedia = content.mediaFiles.some(
    (m) => m.mediaType === 'VIDEO' && Boolean(m.fileUrl),
  )

  const preview = connector.buildPreview({
    title: content.title,
    body: params.customText?.trim() || content.content,
    audienceRole: params.audienceRole,
    baseUrl: resolveAppBaseUrl(),
    appendLandingLink: params.appendLandingLink !== false,
    mediaUrls,
    hasVideoMedia,
    env: process.env,
  })

  return { ok: true as const, preview, mediaUrls, hasVideoMedia }
}

export async function executeOrganicDistribution(params: {
  derivedContentId: string
  channel: OrganicChannelId
  audienceRole: DistributionAudienceRole
  mode: 'publish_now' | 'queue'
  customText?: string
  appendLandingLink?: boolean
  ip?: string | null
}) {
  const salt = process.env.DISTRIBUTION_EVIDENCE_SALT || 'egitim-today-kvkk'
  const ipHash = hashEvidence(params.ip, salt)

  const previewResult = await previewOrganicDistribution({
    derivedContentId: params.derivedContentId,
    channel: params.channel,
    audienceRole: params.audienceRole,
    customText: params.customText,
    appendLandingLink: params.appendLandingLink,
  })
  if (!previewResult.ok) {
    return { ok: false as const, status: 404, error: previewResult.error }
  }

  const { preview, mediaUrls } = previewResult
  if (!preview.canPublish) {
    await prisma.distributionAuditLog.create({
      data: {
        action: 'organic_publish_blocked',
        actor: 'admin',
        ipHash,
        metadata: {
          channel: params.channel,
          derivedContentId: params.derivedContentId,
          audienceRole: params.audienceRole,
          mode: params.mode,
          reasons: preview.blockingReasons,
        },
      },
    })
    return {
      ok: false as const,
      status: 400,
      error: preview.blockingReasons.join(' '),
      blockingReasons: preview.blockingReasons,
    }
  }

  const platform = params.channel as SocialPlatform
  let account = await prisma.socialMediaAccount.findFirst({
    where: { platform, isActive: true },
    orderBy: { updatedAt: 'desc' },
  })

  // Telegram uses bot token + channel id from env; create/reuse a SocialMediaAccount record automatically
  if (!account && params.channel === 'TELEGRAM') {
    const channelId = process.env.TELEGRAM_CHANNEL_ID?.trim() || '@telegram_channel'
    account = await prisma.socialMediaAccount.upsert({
      where: { platform_accountId: { platform: 'TELEGRAM', accountId: channelId } },
      update: { isActive: true, accountName: 'Telegram ' + channelId },
      create: {
        platform: 'TELEGRAM',
        accountId: channelId,
        accountName: 'Telegram ' + channelId,
        accessToken: 'env:TELEGRAM_BOT_TOKEN',
        isActive: true,
        config: { oauth: false, source: 'env' },
      },
    })
  }

  if (!account || isDryRunAccount(account)) {
    const msg =
      params.channel +
      ' için bağlı gerçek bir OAuth hesabı yok. Önce /admin/social sayfasından kendi hesabınızı bağlayın.'
    await prisma.distributionAuditLog.create({
      data: {
        action: 'organic_publish_blocked',
        actor: 'admin',
        ipHash,
        metadata: {
          channel: params.channel,
          derivedContentId: params.derivedContentId,
          audienceRole: params.audienceRole,
          mode: params.mode,
          reasons: [msg],
        },
      },
    })
    return { ok: false as const, status: 400, error: msg }
  }

  const post = await prisma.socialMediaPost.create({
    data: {
      derivedContentId: params.derivedContentId,
      accountId: account.id,
      platform,
      postContent: preview.text,
      mediaUrls,
      status: params.mode === 'queue' ? 'SCHEDULED' : 'DRAFT',
      scheduledAt: params.mode === 'queue' ? new Date() : null,
      metrics: {
        organicDistribution: true,
        audienceRole: params.audienceRole,
        landingPageUrl: preview.landingPageUrl,
      },
    },
  })

  if (params.mode === 'queue') {
    const job = await prisma.queueJob.create({
      data: {
        jobType: 'PUBLISH_SOCIAL_POST',
        payload: {
          postId: post.id,
          channel: params.channel,
          audienceRole: params.audienceRole,
        },
        status: 'PENDING',
      },
    })
    await prisma.distributionAuditLog.create({
      data: {
        action: 'organic_publish_queued',
        actor: 'admin',
        ipHash,
        metadata: {
          channel: params.channel,
          derivedContentId: params.derivedContentId,
          socialPostId: post.id,
          queueJobId: job.id,
          audienceRole: params.audienceRole,
        },
      },
    })
    return {
      ok: true as const,
      mode: 'queue' as const,
      socialPostId: post.id,
      queueJobId: job.id,
      message: 'Gönderi kuyruğa alındı (yeni Vercel cron yok; manuel worker veya ops:daily ile işlenir).',
    }
  }

  try {
    const result = await publishPost(post.id)
    await prisma.distributionAuditLog.create({
      data: {
        action: result.success ? 'organic_publish_succeeded' : 'organic_publish_failed',
        actor: 'admin',
        ipHash,
        metadata: {
          channel: params.channel,
          derivedContentId: params.derivedContentId,
          socialPostId: post.id,
          audienceRole: params.audienceRole,
          platformPostId: result.platformPostId ?? null,
          error: result.reason ?? result.videoError ?? result.imageError ?? null,
        },
      },
    })
    if (!result.success) {
      return {
        ok: false as const,
        status: 502,
        error: result.reason || result.videoError || result.imageError || 'Platform yayını başarısız oldu.',
        socialPostId: post.id,
      }
    }
    return {
      ok: true as const,
      mode: 'publish_now' as const,
      socialPostId: post.id,
      platformPostId: result.platformPostId ?? null,
      message: preview.label + ' hesabına organik gönderi yayınlandı.',
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    await prisma.distributionAuditLog.create({
      data: {
        action: 'organic_publish_failed',
        actor: 'admin',
        ipHash,
        metadata: {
          channel: params.channel,
          derivedContentId: params.derivedContentId,
          socialPostId: post.id,
          audienceRole: params.audienceRole,
          error,
        },
      },
    })
    return { ok: false as const, status: 502, error, socialPostId: post.id }
  }
}
