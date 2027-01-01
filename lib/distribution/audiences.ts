export const DISTRIBUTION_ROLES = [
  'OGRENCI',
  'VELI',
  'OGRETMEN',
  'KURUM',
  'UNIVERSITE',
] as const

export type DistributionAudienceRole = (typeof DISTRIBUTION_ROLES)[number]

export type AudienceSlug = 'ogrenci' | 'veli' | 'ogretmen' | 'kurum' | 'universite'

export interface AudienceDefinition {
  slug: AudienceSlug
  role: DistributionAudienceRole
  label: string
  headline: string
  subtitle: string
  benefits: string[]
  defaultSegmentSlug: string
  defaultSegmentName: string
  supportsMinorGuard: boolean
  extraFieldLabel?: string
  extraFieldPlaceholder?: string
  extraFieldKey?: 'gradeLevel' | 'organizationName'
}

export const AUDIENCE_DEFINITIONS: Record<AudienceSlug, AudienceDefinition> = {
  ogrenci: {
    slug: 'ogrenci',
    role: 'OGRENCI',
    label: 'Öğrenci',
    headline: 'Öğrenciler için egitim.today İçerik ve Çalışma Rehberi',
    subtitle:
      'LGS, TYT, AYT ve okul dersleri için ücretsiz konu anlatımları, kullanım videoları ve çalışma planı duyurularını yalnızca kendi izninle al.',
    benefits: [
      'Yeni kullanım videoları ve kısa çalışma rehberleri',
      'Sınav dönemine uygun haftalık odak ipuçları',
      'İstediğin an tek tıkla abonelikten çıkma özgürlüğü',
    ],
    defaultSegmentSlug: 'ogrenci',
    defaultSegmentName: 'Öğrenci Kitlesi',
    supportsMinorGuard: true,
    extraFieldLabel: 'Sınıf / Hedef Sınav (isteğe bağlı)',
    extraFieldPlaceholder: 'Örn. 8. sınıf LGS, 12. sınıf YKS',
    extraFieldKey: 'gradeLevel',
  },
  veli: {
    slug: 'veli',
    role: 'VELI',
    label: 'Veli',
    headline: 'Veliler için egitim.today Rehberlik ve Takip Bülteni',
    subtitle:
      'Çocuğunuzun çalışma düzenini destekleyen pratik rehberler, veli özetleri ve yeni kullanım videolarından yalnızca açık rızanızla haberdar olun.',
    benefits: [
      'Veli-çocuk iletişim ve sınav dönemi destek rehberleri',
      'egitim.today veli paneli kullanım videoları ve güncellemeler',
      'Sade, seyrek ve tek tıkla iptal edilebilir bilgilendirme',
    ],
    defaultSegmentSlug: 'veli',
    defaultSegmentName: 'Veli Kitlesi',
    supportsMinorGuard: false,
    extraFieldLabel: 'Çocuğunuzun Sınıf Düzeyi (isteğe bağlı)',
    extraFieldPlaceholder: 'Örn. Ortaokul 7. sınıf, Lise 11. sınıf',
    extraFieldKey: 'gradeLevel',
  },
  ogretmen: {
    slug: 'ogretmen',
    role: 'OGRETMEN',
    label: 'Öğretmen',
    headline: 'Öğretmenler için egitim.today Sınıf ve İçerik Kaynakları',
    subtitle:
      'Sınıf analizi, kazanım takibi, veli toplantısı şablonları ve öğretmen rehber videoları için izinli içerik listesine katılın.',
    benefits: [
      'Öğretmen paneli ve sınıf yönetimi kullanım videoları',
      'Hazır ders, analiz ve veli toplantısı şablon duyuruları',
      'Yalnızca eğitim odaklı içerik, tek tıkla ayrılma hakkı',
    ],
    defaultSegmentSlug: 'ogretmen',
    defaultSegmentName: 'Öğretmen Kitlesi',
    supportsMinorGuard: false,
    extraFieldLabel: 'Branş / Okul Türü (isteğe bağlı)',
    extraFieldPlaceholder: 'Örn. Matematik, Rehberlik, Fen Bilimleri',
    extraFieldKey: 'organizationName',
  },
  kurum: {
    slug: 'kurum',
    role: 'KURUM',
    label: 'Kurum / Okul',
    headline: 'Okul ve Kurslar için egitim.today Kurumsal Bilgilendirme',
    subtitle:
      'Kurumsal pilot rehberleri, örnek okul raporları, yönetici videoları ve eğitim teknolojisi içeriklerine izinli olarak ulaşın.',
    benefits: [
      'Kurumsal panel, davet ve raporlama kullanım videoları',
      'Pilot uygulama rehberleri ve örnek analiz raporları',
      'KVKK uyumlu, dilediğiniz an iptal edilebilir iletişim',
    ],
    defaultSegmentSlug: 'kurum',
    defaultSegmentName: 'Kurum / Okul Kitlesi',
    supportsMinorGuard: false,
    extraFieldLabel: 'Kurum / Okul Adı (isteğe bağlı)',
    extraFieldPlaceholder: 'Örn. Atatürk Anadolu Lisesi / Özel Gelişim Kursu',
    extraFieldKey: 'organizationName',
  },
  universite: {
    slug: 'universite',
    role: 'UNIVERSITE',
    label: 'Üniversite',
    headline: 'Üniversite Öğrencileri ve Akademisyenler için egitim.today',
    subtitle:
      'Yükseköğretim, akademik öğrenme becerileri, YÖS/bölüm rehberleri ve dijital eğitim araştırmaları hakkında izinli içerik duyuruları alın.',
    benefits: [
      'Üniversite, bölüm ve öğrenme bilimleri içerikleri',
      'Video ve podcast serisi yeni bölüm duyuruları',
      'Açık rızaya dayalı, tek tıkla iptal edilebilir kayıt',
    ],
    defaultSegmentSlug: 'universite',
    defaultSegmentName: 'Üniversite Kitlesi',
    supportsMinorGuard: false,
    extraFieldLabel: 'Üniversite / Bölüm (isteğe bağlı)',
    extraFieldPlaceholder: 'Örn. Eğitim Fakültesi, Mühendislik',
    extraFieldKey: 'organizationName',
  },
}

export const AUDIENCE_SLUGS: AudienceSlug[] = [
  'ogrenci',
  'veli',
  'ogretmen',
  'kurum',
  'universite',
]

export function getAudienceBySlug(slug: string): AudienceDefinition | null {
  const normalized = slug.trim().toLowerCase() as AudienceSlug
  return normalized in AUDIENCE_DEFINITIONS ? AUDIENCE_DEFINITIONS[normalized] : null
}

export function getAudienceByRole(role: string): AudienceDefinition | null {
  const upper = role.trim().toUpperCase()
  for (const def of Object.values(AUDIENCE_DEFINITIONS)) {
    if (def.role === upper) return def
  }
  return null
}

export function isDistributionRole(value: unknown): value is DistributionAudienceRole {
  return typeof value === 'string' && (DISTRIBUTION_ROLES as readonly string[]).includes(value)
}
