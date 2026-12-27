/**
 * lib/growth/roleLeadMagnetCta.ts — learncon #2171 rol bazlı SM lead magnet CTA'ları.
 *
 * Segment (CS-SM-01 / #31) → birinci taraf opt-in landing + audience:
 *   tyt | ayt | lgs | genel → öğrenci → /analiz   (audience=student)
 *   veli                    → veli    → /veli     (audience=parent)
 *   egitimci                → öğretmen → /ogretmen (audience=teacher)
 * Kurum (audience=org) içerikleri /kurumlar landing'ine gider (kurum şablonları).
 *
 * Uyum: CTA yalnız egitim.today birinci taraf opt-in formlarına gider. SM / üçüncü taraf
 * içeriklerden e-posta kazıma yok. Çift onay (learncon #2763) tamamlanmadan nurture yok.
 */

import type { AudienceSegment } from '../audience/segments'

export const ROLE_LEAD_AUDIENCES = ['student', 'parent', 'teacher', 'org'] as const
export type RoleLeadAudience = (typeof ROLE_LEAD_AUDIENCES)[number]

export const ROLE_LEAD_MAGNETS: Record<
  RoleLeadAudience,
  { role: string; magnetSlug: string; landingPath: string; magnet: string }
> = {
  student: { role: 'Öğrenci', magnetSlug: 'ogrenci-calisma-plani', landingPath: '/analiz', magnet: 'Analiz sonucu / kişisel plan' },
  parent: { role: 'Veli', magnetSlug: 'veli-haftalik-rapor', landingPath: '/veli', magnet: 'Örnek haftalık veli raporu' },
  teacher: { role: 'Öğretmen', magnetSlug: 'ogretmen-sinif-analizi', landingPath: '/ogretmen', magnet: 'Sınıf kazanım / Risk Radar önizleme' },
  org: { role: 'Kurum', magnetSlug: 'kurumlar-pilot', landingPath: '/kurumlar', magnet: 'Pilot başvurusu + ROI' },
}

const SM_UTM_SOURCE: Record<string, string> = {
  INSTAGRAM: 'instagram',
  TIKTOK: 'tiktok',
  YOUTUBE: 'youtube',
  FACEBOOK: 'facebook',
  LINKEDIN: 'linkedin',
  TELEGRAM: 'telegram',
  PINTEREST: 'pinterest',
  TWITTER: 'x',
}

export function audienceForSegment(segment: AudienceSegment | string | null | undefined): RoleLeadAudience {
  const s = String(segment || '').toLowerCase()
  if (s === 'veli') return 'parent'
  if (s === 'egitimci') return 'teacher'
  if (s === 'kurum' || s === 'org') return 'org'
  return 'student'
}

/** Rol landing URL'si: platform UTM + audience. Öğrenci için #2153 sm_analiz kampanyası korunur. */
export function roleLeadMagnetCtaUrl(
  audience: RoleLeadAudience,
  platform?: string | null,
): string {
  const source = SM_UTM_SOURCE[String(platform || '').toUpperCase()] || 'social'
  const params = new URLSearchParams({
    utm_source: source,
    utm_medium: 'social',
    utm_campaign: audience === 'student' ? 'sm_analiz' : 'sm_lead_magnet',
    audience,
  })
  return 'https://egitim.today' + ROLE_LEAD_MAGNETS[audience].landingPath + '?' + params.toString()
}

const ANALIZ_SM_URL_RE =
  /https:\/\/(?:www\.)?egitim\.today\/analiz\?[^\s"'<>]*utm_campaign=sm_analiz[^\s"'<>]*/gi

/**
 * Üretilmiş SM metnindeki #2153 /analiz CTA'sını segmente göre rol landing'ine çevirir
 * ve audience ekler. Öğrenci segmentinde hedef /analiz kalır, yalnız audience=student eklenir.
 */
export function applyRoleLeadMagnetCta(
  content: string | null | undefined,
  segment: AudienceSegment | string | null | undefined,
  platform?: string | null,
): string {
  const text = String(content ?? '')
  const audience = audienceForSegment(segment)
  return text.replace(ANALIZ_SM_URL_RE, (url) => {
    let detectedPlatform = platform || null
    try {
      const q = url.indexOf('?')
      const src = new URLSearchParams(url.slice(q + 1)).get('utm_source')
      if (src) {
        const found = Object.entries(SM_UTM_SOURCE).find(([, v]) => v === src)
        detectedPlatform = found ? found[0] : src
      }
    } catch {
      /* keep platform */
    }
    return roleLeadMagnetCtaUrl(audience, detectedPlatform)
  })
}
