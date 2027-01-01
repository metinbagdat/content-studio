import { getAudienceByRole, type DistributionAudienceRole } from '../audiences'
import {
  ORGANIC_CHANNEL_IDS,
  type ChannelAccountSummary,
  type ChannelConfigValidation,
  type ChannelContentMode,
  type ChannelPreviewInput,
  type ChannelPreviewResult,
  type ChannelStatusCard,
  type DistributionChannelConnector,
  type OrganicChannelId,
} from './types'

function hasEnv(env: NodeJS.ProcessEnv, key: string): boolean {
  return Boolean(env[key]?.trim())
}

function missingFrom(env: NodeJS.ProcessEnv, keys: string[]): string[] {
  return keys.filter((k) => !hasEnv(env, k))
}

function isMetaConfigured(env: NodeJS.ProcessEnv): { configured: boolean; missing: string[] } {
  const hasId = hasEnv(env, 'META_APP_ID') || hasEnv(env, 'FACEBOOK_APP_ID')
  const hasSecret = hasEnv(env, 'META_APP_SECRET') || hasEnv(env, 'FACEBOOK_APP_SECRET')
  const missing: string[] = []
  if (!hasId) missing.push('META_APP_ID')
  if (!hasSecret) missing.push('META_APP_SECRET')
  return { configured: hasId && hasSecret, missing }
}

export function buildAudienceLandingUrl(
  baseUrl: string,
  audienceRole: DistributionAudienceRole,
  channel: OrganicChannelId,
): string {
  const def = getAudienceByRole(audienceRole)
  const slug = def?.slug || 'ogrenci'
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const utmSource = channel.toLowerCase()
  return (
    cleanBase +
    '/katil/' +
    slug +
    '?utm_source=' +
    utmSource +
    '&utm_medium=organic&utm_campaign=content_studio'
  )
}

function roleHashtags(role: DistributionAudienceRole): string {
  switch (role) {
    case 'OGRENCI':
      return '#egitimtoday #ogrenci #YKS #LGS'
    case 'VELI':
      return '#egitimtoday #veli #egitim'
    case 'OGRETMEN':
      return '#egitimtoday #ogretmen #egitim'
    case 'KURUM':
      return '#egitimtoday #okul #kurumsalegitim'
    case 'UNIVERSITE':
      return '#egitimtoday #universite #egitim'
  }
}

function composeTextWithLimit(params: {
  title: string
  body: string
  landingUrl: string | null
  hashtags: string
  maxChars: number
}): { text: string; truncated: boolean } {
  const suffixParts: string[] = []
  if (params.landingUrl) suffixParts.push(params.landingUrl)
  if (params.hashtags) suffixParts.push(params.hashtags)
  const suffix = suffixParts.length ? '\n\n' + suffixParts.join('\n') : ''

  const cleanTitle = params.title.trim()
  const cleanBody = params.body.trim()
  const base =
    cleanTitle && !cleanBody.startsWith(cleanTitle)
      ? cleanTitle + '\n\n' + cleanBody
      : cleanBody || cleanTitle

  const combined = (base + suffix).trim()
  if (combined.length <= params.maxChars) {
    return { text: combined, truncated: false }
  }

  const budget = Math.max(0, params.maxChars - suffix.length - 1)
  if (budget <= 12) {
    return { text: combined.slice(0, Math.max(0, params.maxChars - 1)).trimEnd() + '…', truncated: true }
  }
  const trimmedBase = base.slice(0, budget).trimEnd() + '…'
  return { text: (trimmedBase + suffix).trim(), truncated: true }
}

interface ConnectorSpec {
  id: OrganicChannelId
  label: string
  requiresOAuth: boolean
  contentModes: ChannelContentMode[]
  maxTextLength: number
  requiredEnvVars: string[]
  optionalEnvVars: string[]
  oauthConnectPath: string | null
  requiresVideoForPublish?: boolean
  requiresAnyMediaForPublish?: boolean
  validateConfig: (env: NodeJS.ProcessEnv) => ChannelConfigValidation
  isDraftMode?: (env: NodeJS.ProcessEnv) => boolean
}

function makeConnector(spec: ConnectorSpec): DistributionChannelConnector {
  return {
    id: spec.id,
    label: spec.label,
    requiresOAuth: spec.requiresOAuth,
    contentModes: spec.contentModes,
    maxTextLength: spec.maxTextLength,
    requiredEnvVars: spec.requiredEnvVars,
    optionalEnvVars: spec.optionalEnvVars,
    oauthConnectPath: spec.oauthConnectPath,
    validateConfig(env = process.env) {
      return spec.validateConfig(env)
    },
    resolveStatus(env = process.env, account = null) {
      const cfg = spec.validateConfig(env)
      const now = Date.now()
      const tokenExpired = Boolean(
        account?.tokenExpiry && account.tokenExpiry.getTime() < now,
      )
      const usableAccount = account && account.isActive && !account.isDryRun ? account : null

      let state: ChannelStatusCard['state']
      if (!cfg.configured) {
        state = 'unconfigured'
      } else if (spec.requiresOAuth && !usableAccount) {
        state = 'needs_oauth'
      } else if (spec.isDraftMode && spec.isDraftMode(env)) {
        state = 'draft_mode'
      } else {
        state = 'ready'
      }

      return {
        channel: spec.id,
        label: spec.label,
        state,
        configured: cfg.configured,
        requiresOAuth: spec.requiresOAuth,
        contentModes: spec.contentModes,
        maxTextLength: spec.maxTextLength,
        connectedAccountId: usableAccount?.id ?? null,
        connectedAccountName: usableAccount?.accountName ?? null,
        tokenExpired,
        missingEnvVars: cfg.missingEnvVars,
        requiredEnvVars: spec.requiredEnvVars,
        optionalEnvVars: spec.optionalEnvVars,
        oauthConnectPath: spec.oauthConnectPath,
        warnings: cfg.warnings,
        modeNote: cfg.modeNote,
        freeTierLimit: cfg.freeTierLimit,
        approvalRequirement: cfg.approvalRequirement,
      }
    },
    buildPreview(input: ChannelPreviewInput): ChannelPreviewResult {
      const env = input.env ?? process.env
      const cfg = spec.validateConfig(env)
      const landingPageUrl =
        input.appendLandingLink === false
          ? null
          : buildAudienceLandingUrl(input.baseUrl, input.audienceRole, spec.id)
      const composed = composeTextWithLimit({
        title: input.title,
        body: input.body,
        landingUrl: landingPageUrl,
        hashtags: roleHashtags(input.audienceRole),
        maxChars: spec.maxTextLength,
      })

      const warnings = [...cfg.warnings]
      const blockingReasons: string[] = []

      if (!cfg.configured) {
        blockingReasons.push(
          'Kanal kimlik bilgileri eksik: ' + cfg.missingEnvVars.join(', '),
        )
      }
      if (composed.truncated) {
        warnings.push(
          'Metin ' + spec.maxTextLength + ' karakter sınırına göre otomatik kısaltıldı.',
        )
      }
      if (spec.requiresVideoForPublish && !input.hasVideoMedia) {
        blockingReasons.push(
          spec.label + ' yayını için içeriğe bağlı bir VIDEO medya dosyası gerekir.',
        )
      }
      if (
        spec.requiresAnyMediaForPublish &&
        !input.hasVideoMedia &&
        !(input.mediaUrls && input.mediaUrls.length > 0)
      ) {
        blockingReasons.push(
          spec.label + ' yayını için en az bir görsel veya video URL gerekir.',
        )
      }

      return {
        channel: spec.id,
        label: spec.label,
        text: composed.text,
        charCount: composed.text.length,
        maxChars: spec.maxTextLength,
        truncated: composed.truncated,
        landingPageUrl,
        mediaMode: input.hasVideoMedia ? 'video' : 'text_link',
        warnings,
        canPublish: blockingReasons.length === 0,
        blockingReasons,
      }
    },
  }
}

export const ORGANIC_CHANNEL_CONNECTORS: Record<OrganicChannelId, DistributionChannelConnector> = {
  TELEGRAM: makeConnector({
    id: 'TELEGRAM',
    label: 'Telegram Kanalı',
    requiresOAuth: false,
    contentModes: ['text_link', 'image'],
    maxTextLength: 4096,
    requiredEnvVars: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHANNEL_ID'],
    optionalEnvVars: [],
    oauthConnectPath: null,
    validateConfig(env) {
      const missing = missingFrom(env, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHANNEL_ID'])
      return {
        configured: missing.length === 0,
        missingEnvVars: missing,
        warnings: [],
        modeNote: 'Botun @kanal_adi kanalında yönetici olması gerekir; kişisel DM gönderilmez.',
        freeTierLimit: 'Ücretsiz (~30 mesaj/sn Telegram Bot API)',
        approvalRequirement: 'App Review gerekmez (@BotFather ile hemen açılır)',
      }
    },
  }),

  TWITTER: makeConnector({
    id: 'TWITTER',
    label: 'X (Twitter)',
    requiresOAuth: true,
    contentModes: ['text_link', 'image'],
    maxTextLength: 280,
    requiredEnvVars: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
    optionalEnvVars: ['X_CALLBACK_URL'],
    oauthConnectPath: '/admin/social',
    validateConfig(env) {
      const missing = missingFrom(env, ['X_CLIENT_ID', 'X_CLIENT_SECRET'])
      return {
        configured: missing.length === 0,
        missingEnvVars: missing,
        warnings: ['X Free katmanı aylık ~500 gönderi ile sınırlıdır; 280 karakter sınırı uygulanır.'],
        modeNote: 'Yalnızca sahibin bağlı X hesabına organik tweet yayınlanır; DM atılmaz.',
        freeTierLimit: 'Ücretsiz: ~500 gönderi/ay (X API v2 Free)',
        approvalRequirement: 'X Developer Portal Free uygulama + OAuth 2.0 PKCE',
      }
    },
  }),

  LINKEDIN: makeConnector({
    id: 'LINKEDIN',
    label: 'LinkedIn',
    requiresOAuth: true,
    contentModes: ['text_link', 'image'],
    maxTextLength: 3000,
    requiredEnvVars: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    optionalEnvVars: ['LINKEDIN_CALLBACK_URL', 'LINKEDIN_ORGANIZATION_ID', 'LINKEDIN_ORG_POST'],
    oauthConnectPath: '/admin/social',
    validateConfig(env) {
      const missing = missingFrom(env, ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'])
      const warnings: string[] = []
      if (env.LINKEDIN_ORG_POST === 'true' && !hasEnv(env, 'LINKEDIN_ORGANIZATION_ID')) {
        warnings.push('LINKEDIN_ORG_POST=true ancak LINKEDIN_ORGANIZATION_ID boş.')
      }
      return {
        configured: missing.length === 0,
        missingEnvVars: missing,
        warnings,
        modeNote: 'Sahibin LinkedIn profili veya onaylı kurum sayfasına paylaşım yapar.',
        freeTierLimit: 'Ücretsiz (Share on LinkedIn OAuth API)',
        approvalRequirement: 'LinkedIn Developer App + Share on LinkedIn (kurum sayfası için Community Management API)',
      }
    },
  }),

  YOUTUBE: makeConnector({
    id: 'YOUTUBE',
    label: 'YouTube',
    requiresOAuth: true,
    contentModes: ['video'],
    maxTextLength: 5000,
    requiredEnvVars: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
    optionalEnvVars: ['YOUTUBE_CALLBACK_URL', 'YOUTUBE_OAUTH_SCOPES', 'YOUTUBE_VERIFIED_APP'],
    oauthConnectPath: '/admin/social',
    requiresVideoForPublish: true,
    isDraftMode: (env) => env.YOUTUBE_VERIFIED_APP !== 'true',
    validateConfig(env) {
      const missing = missingFrom(env, ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'])
      const warnings = ['YouTube Data API günlük kota: 10.000 birim (~6 video yükleme/gün).']
      if (env.YOUTUBE_VERIFIED_APP !== 'true') {
        warnings.push(
          'Google Cloud OAuth uygulaması doğrulanana kadar (YOUTUBE_VERIFIED_APP!=true) yüklenen videolar otomatik ÖZEL (private) kalır.',
        )
      }
      return {
        configured: missing.length === 0,
        missingEnvVars: missing,
        warnings,
        modeNote: 'Yalnızca sahibin kendi YouTube kanalına video yükler.',
        freeTierLimit: 'Ücretsiz: 10.000 kota birimi/gün (~6 video/gün)',
        approvalRequirement: 'Google Cloud OAuth Consent Screen doğrulaması (herkese açık yükleme için)',
      }
    },
  }),

  FACEBOOK: makeConnector({
    id: 'FACEBOOK',
    label: 'Facebook Page',
    requiresOAuth: true,
    contentModes: ['text_link', 'image', 'video'],
    maxTextLength: 63206,
    requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
    optionalEnvVars: ['META_PAGE_ID', 'META_LOGIN_CONFIG_ID_PUBLISH', 'META_OAUTH_PUBLISH'],
    oauthConnectPath: '/admin/social',
    validateConfig(env) {
      const meta = isMetaConfigured(env)
      const warnings = [
        'Facebook sayfasına canlı yayın için Meta App Review (pages_manage_posts, pages_show_list) onayı gerekir.',
      ]
      return {
        configured: meta.configured,
        missingEnvVars: meta.missing,
        warnings,
        modeNote: 'Yalnızca sahibin Facebook Sayfasına yayınlanır; kişisel profil veya Messenger DM yok.',
        freeTierLimit: 'Ücretsiz (Meta Graph API sayfa hız limitleri)',
        approvalRequirement: 'Meta App Review: pages_show_list, pages_manage_posts',
      }
    },
  }),

  INSTAGRAM: makeConnector({
    id: 'INSTAGRAM',
    label: 'Instagram Business',
    requiresOAuth: true,
    contentModes: ['image', 'video'],
    maxTextLength: 2200,
    requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
    optionalEnvVars: ['META_PAGE_ID', 'META_OAUTH_SCOPES'],
    oauthConnectPath: '/admin/social',
    requiresAnyMediaForPublish: true,
    validateConfig(env) {
      const meta = isMetaConfigured(env)
      const warnings = [
        'Instagram Business yayını için Meta App Review (instagram_basic, instagram_content_publish) ve FB Page bağlantısı gerekir.',
      ]
      return {
        configured: meta.configured,
        missingEnvVars: meta.missing,
        warnings,
        modeNote: 'Yalnızca sahibin Instagram Business hesabına görsel/video yayınlar; DM göndermez.',
        freeTierLimit: 'Ücretsiz (25–50 API gönderisi / 24 saat)',
        approvalRequirement: 'Meta App Review: instagram_basic, instagram_content_publish + FB Page bağı',
      }
    },
  }),

  TIKTOK: makeConnector({
    id: 'TIKTOK',
    label: 'TikTok',
    requiresOAuth: true,
    contentModes: ['video'],
    maxTextLength: 2200,
    requiredEnvVars: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
    optionalEnvVars: ['TIKTOK_CALLBACK_URL', 'TIKTOK_AUDITED', 'TIKTOK_PRIVACY_LEVEL'],
    oauthConnectPath: '/admin/social',
    requiresVideoForPublish: true,
    isDraftMode: (env) => env.TIKTOK_AUDITED !== 'true',
    validateConfig(env) {
      const missing = missingFrom(env, ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'])
      const warnings: string[] = []
      if (env.TIKTOK_AUDITED !== 'true') {
        warnings.push(
          'TIKTOK_AUDITED!=true: Videolar yalnızca TikTok Taslak / Inbox (video.upload) modunda gönderilir; doğrudan herkese açık yayın için TikTok App Review/audit gerekir.',
        )
      }
      return {
        configured: missing.length === 0,
        missingEnvVars: missing,
        warnings,
        modeNote: 'Sahibin TikTok hesabına video yükler (audit öncesi Taslak/Inbox modu).',
        freeTierLimit: 'Ücretsiz (TikTok Content Posting API günlük kota)',
        approvalRequirement: 'TikTok Developer App + doğrudan yayın için App Review / Audit (video.publish)',
      }
    },
  }),
}

export function getWhatsAppDisabledStatus(): ChannelStatusCard {
  return {
    channel: 'WHATSAPP',
    label: 'WhatsApp Business',
    state: 'disabled',
    configured: false,
    requiresOAuth: false,
    contentModes: ['text_link'],
    maxTextLength: 1024,
    connectedAccountId: null,
    connectedAccountName: null,
    tokenExpired: false,
    missingEnvVars: [],
    requiredEnvVars: [],
    optionalEnvVars: [],
    oauthConnectPath: null,
    warnings: [
      'Meta İşletme Doğrulaması (vergi no) ve konuşma başına ücretli pazarlama şablonları gerektirdiği için kapalı tutulur.',
    ],
    modeNote: 'KAPALI — şirket kuruluşu, işletme doğrulaması ve bütçe onayı olmadan açılmaz.',
    freeTierLimit: 'Pazarlama/duyuru mesajları konuşma başına ücretlidir (ücretsiz değil)',
    approvalRequirement: 'Meta Business Verification + onaylı şablonlar + ücretli bütçe onayı',
  }
}

export function isOrganicChannelId(value: unknown): value is OrganicChannelId {
  return typeof value === 'string' && (ORGANIC_CHANNEL_IDS as readonly string[]).includes(value)
}

export function getAllChannelStatusCards(
  env: NodeJS.ProcessEnv = process.env,
  accounts: ChannelAccountSummary[] = [],
): ChannelStatusCard[] {
  const cards = ORGANIC_CHANNEL_IDS.map((id) => {
    const match = accounts.find(
      (a) => a.platform === id && a.isActive && !a.isDryRun,
    )
    return ORGANIC_CHANNEL_CONNECTORS[id].resolveStatus(env, match ?? null)
  })
  cards.push(getWhatsAppDisabledStatus())
  return cards
}
