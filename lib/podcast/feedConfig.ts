/**
 * lib/podcast/feedConfig.ts — podcast ses deposu ve RSS feed ayarları (saf; DB/ağ yok).
 *
 * Ortam değişkenleri:
 * - PODCAST_AUDIO_STORAGE: "vercel-blob" (varsayılan) | "external" (yalnız harici URL; Blob'a yazılmaz)
 * - PODCAST_AUDIO_MAX_MB: istemci yüklemesi üst sınırı (varsayılan 50)
 * - PODCAST_FEED_IMAGE_URL: kanal kapağı (kare JPG/PNG, 1400–3000 px). Varsayılan: egitim.today 512 px ikon (geçici).
 * - PODCAST_FEED_TITLE, PODCAST_FEED_DESCRIPTION, PODCAST_FEED_LINK, PODCAST_FEED_OWNER_EMAIL, PODCAST_FEED_SITE_URL
 */

export type PodcastAudioStorage = 'vercel-blob' | 'external'

export const PODCAST_AUDIO_STORAGES: readonly PodcastAudioStorage[] = ['vercel-blob', 'external']

export const DEFAULT_PODCAST_AUDIO_MAX_MB = 50

/** Geçici varsayılan kapak: kare ama 512 px (Apple 1400–3000 px ister). Kapak barındırılınca PODCAST_FEED_IMAGE_URL ayarlanmalı. */
export const DEFAULT_PODCAST_FEED_IMAGE_URL = 'https://www.egitim.today/icons/icon-512x512.png'

export const PODCAST_AUDIO_MIME = 'audio/mpeg'
export const PODCAST_AUDIO_ALLOWED_MIME = ['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mpeg-3'] as const
export const PODCAST_BLOB_PREFIX = 'podcast-audio/'

type Env = Record<string, string | undefined>

export function podcastAudioStorage(env: Env = process.env): PodcastAudioStorage {
  const raw = (env.PODCAST_AUDIO_STORAGE ?? '').trim().toLowerCase()
  return raw === 'external' ? 'external' : 'vercel-blob'
}

export function podcastAudioMaxBytes(env: Env = process.env): number {
  const mb = Number((env.PODCAST_AUDIO_MAX_MB ?? '').trim())
  const value = Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_PODCAST_AUDIO_MAX_MB
  return Math.round(value * 1024 * 1024)
}

export function blobConfigured(env: Env = process.env): boolean {
  return Boolean(env.BLOB_READ_WRITE_TOKEN?.trim())
}

/** İstemci tarafı Blob yüklemesi açık mı? */
export function blobClientUploadEnabled(env: Env = process.env): boolean {
  return podcastAudioStorage(env) === 'vercel-blob' && blobConfigured(env)
}

function httpsUrl(value: string | undefined): string | null {
  const v = (value ?? '').trim()
  return /^https:\/\/[^\s"'<>]+$/i.test(v) ? v : null
}

export type PodcastFeedConfig = {
  title: string
  description: string
  link: string
  siteUrl: string
  imageUrl: string
  imageIsDefault: boolean
  author: string
  ownerEmail: string | null
  language: string
  category: string
}

export function podcastFeedConfig(env: Env = process.env): PodcastFeedConfig {
  const customImage = httpsUrl(env.PODCAST_FEED_IMAGE_URL)
  const siteUrl = (httpsUrl(env.PODCAST_FEED_SITE_URL) || httpsUrl(env.NEXT_PUBLIC_APP_URL) || 'https://studio.egitim.today').replace(/\/$/, '')
  return {
    title: env.PODCAST_FEED_TITLE?.trim() || 'egitim.today Kullanım Rehberi (Podcast)',
    description:
      env.PODCAST_FEED_DESCRIPTION?.trim() ||
      'egitim.today platformunu öğrenci, veli, öğretmen ve kurum olarak nasıl kullanacağınızı anlatan kısa Türkçe podcast bölümleri.',
    link: httpsUrl(env.PODCAST_FEED_LINK) || 'https://www.egitim.today/kullanim-videolari',
    siteUrl: siteUrl.includes('localhost') ? 'https://studio.egitim.today' : siteUrl,
    imageUrl: customImage || DEFAULT_PODCAST_FEED_IMAGE_URL,
    imageIsDefault: !customImage,
    author: 'egitim.today',
    ownerEmail: (env.PODCAST_FEED_OWNER_EMAIL ?? '').trim() || null,
    language: 'tr',
    category: 'Education',
  }
}

export function podcastFeedUrl(env: Env = process.env): string {
  return podcastFeedConfig(env).siteUrl + '/podcast.xml'
}
