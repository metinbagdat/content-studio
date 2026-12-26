/**
 * #2153 — content-studio takvimi: haftalık TikTok / Instagram / YouTube postlarında
 * CTA = egitim.today/analiz + UTM kontrolü (salt okunur özet).
 *
 * Hafta: Europe/Istanbul Pazartesi 00:00 → sonraki Pazartesi.
 * Sayılan postlar: SCHEDULED / PUBLISHING / PUBLISHED; zaman = scheduledAt ?? publishedAt.
 * Uygun CTA: metinde egitim.today/analiz bağlantısı + utm_source ve utm_medium.
 */

export const WEEKLY_ANALIZ_PLATFORMS = ['TIKTOK', 'INSTAGRAM', 'YOUTUBE'] as const
export type WeeklyAnalizPlatform = (typeof WEEKLY_ANALIZ_PLATFORMS)[number]

const COUNTED_STATUSES = new Set(['SCHEDULED', 'PUBLISHING', 'PUBLISHED'])
const IST_OFFSET_MS = 3 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export type WeeklyAnalizPost = {
  platform?: string | null
  status?: string | null
  postContent?: string | null
  scheduledAt?: Date | string | null
  publishedAt?: Date | string | null
}

/** Post /analiz + UTM CTA'sı taşıyor mu? */
export function hasAnalizUtmCta(content: string | null | undefined): boolean {
  const text = String(content || '')
  const re = /https?:\/\/(?:www\.)?egitim\.today\/analiz(?:[/?#][^\s"'<>]*)?/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const url = m[0]
    const q = url.indexOf('?')
    if (q < 0) continue
    const params = new URLSearchParams(url.slice(q + 1).split('#')[0])
    if (params.get('utm_source') && params.get('utm_medium')) return true
  }
  return false
}

/** İçinde bulunulan Istanbul haftasının [başlangıç, bitiş) aralığı. */
export function istanbulWeekRange(now: Date = new Date()): { start: Date; end: Date } {
  const local = new Date(now.getTime() + IST_OFFSET_MS)
  const dow = (local.getUTCDay() + 6) % 7 // Pazartesi = 0
  const localMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  const start = new Date(localMidnight - dow * DAY_MS - IST_OFFSET_MS)
  return { start, end: new Date(start.getTime() + 7 * DAY_MS) }
}

function toDate(v: Date | string | null | undefined): Date | null {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export function summarizeWeeklyAnalizCta(
  posts: WeeklyAnalizPost[] = [],
  opts: { now?: Date; minimum?: number | null } = {},
) {
  const { start, end } = istanbulWeekRange(opts.now ?? new Date())
  const rows = WEEKLY_ANALIZ_PLATFORMS.map((platform) => ({ platform, posts: 0, withAnalizCta: 0 }))
  const byPlatform = new Map(rows.map((r) => [r.platform as string, r]))
  for (const p of posts) {
    const platform = String(p.platform || '').toUpperCase()
    const row = byPlatform.get(platform)
    if (!row) continue
    if (!COUNTED_STATUSES.has(String(p.status || '').toUpperCase())) continue
    const at = toDate(p.scheduledAt) ?? toDate(p.publishedAt)
    if (!at || at < start || at >= end) continue
    row.posts += 1
    if (hasAnalizUtmCta(p.postContent)) row.withAnalizCta += 1
  }
  const totalPosts = rows.reduce((n, r) => n + r.posts, 0)
  const withAnalizCta = rows.reduce((n, r) => n + r.withAnalizCta, 0)
  const minimum = typeof opts.minimum === 'number' && opts.minimum > 0 ? Math.floor(opts.minimum) : null
  return {
    weekStart: start.toISOString(),
    weekEnd: end.toISOString(),
    totalPosts,
    withAnalizCta,
    missingAnalizCta: totalPosts - withAnalizCta,
    minimum,
    meetsMinimum: minimum === null ? null : withAnalizCta >= minimum,
    rows,
  }
}

/** SM_ANALIZ_WEEKLY_MIN env: pozitif tam sayı değilse hedef tanımsız (issue #2153 N belirtmiyor). */
export function weeklyAnalizMinimumFromEnv(raw: string | undefined = process.env.SM_ANALIZ_WEEKLY_MIN): number | null {
  const n = Number.parseInt(String(raw ?? ''), 10)
  return Number.isFinite(n) && n > 0 ? n : null
}
