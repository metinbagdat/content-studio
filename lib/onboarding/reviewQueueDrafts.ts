/**
 * lib/onboarding/reviewQueueDrafts.ts — rol bazlı kullanım videosu senaryolarını
 * content-studio onay kuyruğu (/admin/review) için taslak yüklerine çevirir.
 *
 * Saf mantık: DB'ye yazmaz, render etmez, hiçbir şey yayınlamaz. Üretilen her taslak
 * status "IN_REVIEW" taşır; onay ve yayın yalnız insan tarafından yapılır.
 */
import { renderMarkdown, renderSrt, renderYouTubeMetadata, type LoadedSeries, type OnboardingVideo } from './onboardingSeries'

export const REVIEW_SOURCE_TITLE = 'Rol bazlı kullanım videosu serisi (learncon #2805)'
export const REVIEW_SERIES_KEY = 'rol-bazli-kullanim-videolari'
export const LEARNCON_USAGE_VIDEO_PAGE = 'https://www.egitim.today/kullanim-videolari'

export type ReviewQueueDraft = {
  sourceTitle: string
  sourceTags: string[]
  contentType: 'VIDEO_SCRIPT' | 'SHORT_VIDEO_SCRIPT'
  title: string
  content: string
  status: 'IN_REVIEW'
  metadata: {
    platform: 'YOUTUBE'
    series: string
    seriesVideoId: string
    role: string
    kind: string
    issue: string
    humanReviewRequired: true
    autoPublish: false
    youtubePrivacy: string
    estimatedDurationSec: number
    srt: string
    youtubeMetadata: string
    learnconPage: string
  }
}

const ROLE_SEGMENT_TAG: Record<string, string> = {
  student: 'seg:genel',
  parent: 'seg:veli',
  teacher: 'seg:egitimci',
  institution: 'seg:egitimci',
}

export function buildReviewQueueDraft(v: OnboardingVideo): ReviewQueueDraft {
  return {
    sourceTitle: REVIEW_SOURCE_TITLE,
    sourceTags: ['onboarding-series', 'rol:' + v.role, ROLE_SEGMENT_TAG[v.role] || 'seg:genel'],
    contentType: v.kind === 'short' ? 'SHORT_VIDEO_SCRIPT' : 'VIDEO_SCRIPT',
    title: v.youtube.title,
    content: renderMarkdown(v),
    status: 'IN_REVIEW',
    metadata: {
      platform: 'YOUTUBE',
      series: REVIEW_SERIES_KEY,
      seriesVideoId: v.id,
      role: v.role,
      kind: v.kind,
      issue: 'metinbagdat/learncon#2805',
      humanReviewRequired: true,
      autoPublish: false,
      youtubePrivacy: v.youtube.privacy,
      estimatedDurationSec: v.estimatedDurationSec,
      srt: renderSrt(v),
      youtubeMetadata: renderYouTubeMetadata(v),
      learnconPage: LEARNCON_USAGE_VIDEO_PAGE + '#' + v.id,
    },
  }
}

export function buildReviewQueueDrafts(series: LoadedSeries): ReviewQueueDraft[] {
  return [...series.videos].sort((a, b) => a.order - b.order).map(buildReviewQueueDraft)
}

/** Taslakların kuyruk kurallarına uyduğunu denetler: yalnız IN_REVIEW, public gizlilik, otomatik yayın kapalı. */
export function validateReviewQueueDrafts(drafts: ReviewQueueDraft[]): string[] {
  const e: string[] = []
  if (drafts.length < 8) e.push('en az 8 taslak bekleniyor, bulunan: ' + drafts.length)
  const ids = new Set<string>()
  for (const d of drafts) {
    const tag = '[' + d.metadata.seriesVideoId + '] '
    if (d.status !== 'IN_REVIEW') e.push(tag + 'status IN_REVIEW olmalı')
    if (d.metadata.autoPublish !== false) e.push(tag + 'autoPublish false olmalı')
    if (d.metadata.humanReviewRequired !== true) e.push(tag + 'humanReviewRequired true olmalı')
    if (d.metadata.youtubePrivacy !== 'public') e.push(tag + 'youtubePrivacy public olmalı')
    if (!d.title.trim() || !d.content.trim()) e.push(tag + 'başlık veya içerik boş')
    if (ids.has(d.metadata.seriesVideoId)) e.push(tag + 'tekrar eden video')
    ids.add(d.metadata.seriesVideoId)
  }
  return e
}
