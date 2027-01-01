import { describe, expect, it } from 'vitest'
import {
  buildAudienceLandingUrl,
  getAllChannelStatusCards,
  getWhatsAppDisabledStatus,
  isOrganicChannelId,
  ORGANIC_CHANNEL_CONNECTORS,
} from './connectors'
import { ORGANIC_CHANNEL_IDS } from './types'

describe('Phase 2 organic channel connectors', () => {
  it('registers all 7 organic channels and keeps every channel off when env is empty', () => {
    expect(ORGANIC_CHANNEL_IDS).toEqual([
      'TELEGRAM',
      'TWITTER',
      'LINKEDIN',
      'YOUTUBE',
      'FACEBOOK',
      'INSTAGRAM',
      'TIKTOK',
    ])

    const cards = getAllChannelStatusCards({}, [])
    expect(cards).toHaveLength(8) // 7 organic + WhatsApp disabled
    for (const id of ORGANIC_CHANNEL_IDS) {
      expect(isOrganicChannelId(id)).toBe(true)
      const card = cards.find((c) => c.channel === id)
      expect(card?.configured).toBe(false)
      expect(card?.state).toBe('unconfigured')
      expect(card?.missingEnvVars.length).toBeGreaterThan(0)
    }
    const wa = cards.find((c) => c.channel === 'WHATSAPP')
    expect(wa?.state).toBe('disabled')
    expect(getWhatsAppDisabledStatus().configured).toBe(false)
  })

  it('marks Telegram ready as soon as bot token + channel id are set (no OAuth required)', () => {
    const card = ORGANIC_CHANNEL_CONNECTORS.TELEGRAM.resolveStatus({
      TELEGRAM_BOT_TOKEN: '123:abc',
      TELEGRAM_CHANNEL_ID: '@egitimtoday',
    })
    expect(card.configured).toBe(true)
    expect(card.state).toBe('ready')
    expect(card.missingEnvVars).toEqual([])
  })

  it('requires OAuth account for X/LinkedIn/Meta/YouTube/TikTok even after env vars are set', () => {
    const xNeedsOauth = ORGANIC_CHANNEL_CONNECTORS.TWITTER.resolveStatus(
      { X_CLIENT_ID: 'cid', X_CLIENT_SECRET: 'csec' },
      null,
    )
    expect(xNeedsOauth.configured).toBe(true)
    expect(xNeedsOauth.state).toBe('needs_oauth')

    const xReady = ORGANIC_CHANNEL_CONNECTORS.TWITTER.resolveStatus(
      { X_CLIENT_ID: 'cid', X_CLIENT_SECRET: 'csec' },
      {
        id: 'acc1',
        platform: 'TWITTER',
        accountName: '@egitimtoday',
        accountId: '999',
        isActive: true,
        tokenExpiry: null,
        isDryRun: false,
      },
    )
    expect(xReady.state).toBe('ready')
    expect(xReady.connectedAccountName).toBe('@egitimtoday')
  })

  it('enforces X 280-char limit and appends UTM landing page URL', () => {
    const longBody = 'Eğitim rehberi '.repeat(40)
    const preview = ORGANIC_CHANNEL_CONNECTORS.TWITTER.buildPreview({
      title: 'Yeni Video',
      body: longBody,
      audienceRole: 'VELI',
      baseUrl: 'https://studio.egitim.today',
      env: { X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'sec' },
    })
    expect(preview.charCount).toBeLessThanOrEqual(280)
    expect(preview.truncated).toBe(true)
    expect(preview.landingPageUrl).toBe(
      'https://studio.egitim.today/katil/veli?utm_source=twitter&utm_medium=organic&utm_campaign=content_studio',
    )
    expect(preview.canPublish).toBe(true)
  })

  it('respects YouTube unverified=private mode, TikTok inbox/draft mode, and video requirements', () => {
    const ytCard = ORGANIC_CHANNEL_CONNECTORS.YOUTUBE.resolveStatus(
      { YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'sec' },
      { id: 'a', platform: 'YOUTUBE', accountName: 'egitim today', accountId: 'UC1', isActive: true, tokenExpiry: null },
    )
    expect(ytCard.state).toBe('draft_mode')
    expect(ytCard.warnings.some((w) => w.includes('ÖZEL'))).toBe(true)

    const ytNoVideo = ORGANIC_CHANNEL_CONNECTORS.YOUTUBE.buildPreview({
      title: 'Video',
      body: 'Açıklama',
      audienceRole: 'OGRENCI',
      baseUrl: 'https://studio.egitim.today',
      hasVideoMedia: false,
      env: { YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'sec' },
    })
    expect(ytNoVideo.canPublish).toBe(false)

    const ttCard = ORGANIC_CHANNEL_CONNECTORS.TIKTOK.resolveStatus(
      { TIKTOK_CLIENT_KEY: 'k', TIKTOK_CLIENT_SECRET: 's', TIKTOK_AUDITED: 'false' },
      { id: 't', platform: 'TIKTOK', accountName: 'egitimtoday', accountId: 'tt1', isActive: true, tokenExpiry: null },
    )
    expect(ttCard.state).toBe('draft_mode')
    expect(ttCard.warnings.some((w) => w.includes('Inbox'))).toBe(true)

    const igNoMedia = ORGANIC_CHANNEL_CONNECTORS.INSTAGRAM.buildPreview({
      title: 'Post',
      body: 'Metin',
      audienceRole: 'OGRETMEN',
      baseUrl: 'https://studio.egitim.today',
      mediaUrls: [],
      env: { META_APP_ID: 'm', META_APP_SECRET: 's' },
    })
    expect(igNoMedia.canPublish).toBe(false)
    expect(buildAudienceLandingUrl('https://studio.egitim.today/', 'KURUM', 'LINKEDIN')).toContain('/katil/kurum?')
  })
})
