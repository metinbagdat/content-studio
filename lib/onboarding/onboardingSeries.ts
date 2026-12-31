/**
 * lib/onboarding/onboardingSeries.ts — rol bazlı kullanım videosu serisi kiti (learncon #2805, epic #2795).
 *
 * content/onboarding-series/ altındaki seri JSON'larını doğrular ve üretim çıktılarını
 * (Markdown senaryo, SRT altyazı, YouTube metadata) üretir. Saf mantık: DB, ağ, TTS,
 * ücretli API veya cron kullanmaz. CLI: npx tsx scripts/onboarding-series.ts [--check | --write]
 */

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

export const ONBOARDING_ROLES = ['student', 'parent', 'teacher', 'institution'] as const
export type OnboardingRole = (typeof ONBOARDING_ROLES)[number]
export type OnboardingKind = 'guide' | 'short'

export const LIVE_ORIGIN = 'https://www.egitim.today'
export const COLLABORATION_MARKERS = ['ortak çalışma kapsamında', 'egitim.today platformu çerçevesinde'] as const
export const MIN_VIDEOS_PER_ROLE = 2
export const SUBTITLE_MAX_CHARS = 90
export const YOUTUBE_TITLE_MAX = 100
export const YOUTUBE_DESCRIPTION_MAX = 5000
export const YOUTUBE_TAGS_MAX_CHARS = 500
export const CHAPTER_MIN_GAP_SEC = 10

export type OnboardingShot = {
  id: string
  url: string
  screen: string
  action: string
  auth: 'public' | 'login'
  note?: string
}

export type OnboardingScene = {
  id: string
  title: string
  startSec: number
  endSec: number
  narration: string
  shots: OnboardingShot[]
}

export type OnboardingSubtitle = { startSec: number; endSec: number; text: string }
export type OnboardingChapter = { startSec: number; title: string }

export type OnboardingVideo = {
  schemaVersion: number
  id: string
  order: number
  role: OnboardingRole
  roleLabel: string
  kind: OnboardingKind
  title: string
  language: string
  targetDurationSec: { min: number; max: number }
  estimatedDurationSec: number
  collaborationPrinciple: string
  scenes: OnboardingScene[]
  narrationFull: string
  subtitles: OnboardingSubtitle[]
  youtube: {
    title: string
    description: string
    tags: string[]
    privacy: string
    chapters: OnboardingChapter[]
  }
  productionNotes?: string[]
}

export type OnboardingSeriesIndex = {
  series: string
  issue: string
  epic: string
  publishPolicy: { youtubePrivacy: string; humanReviewRequired: boolean; paidTools: boolean; newCron: boolean }
  videos: { id: string; order: number; role: string; kind: string; file: string }[]
}

export type LoadedSeries = { index: OnboardingSeriesIndex; videos: OnboardingVideo[] }

export const DEFAULT_SERIES_DIR = path.join(process.cwd(), 'content', 'onboarding-series')

export function loadOnboardingSeries(dir: string = DEFAULT_SERIES_DIR): LoadedSeries {
  const index = JSON.parse(readFileSync(path.join(dir, 'series.json'), 'utf8')) as OnboardingSeriesIndex
  const files = readdirSync(path.join(dir, 'videos')).filter((f) => f.endsWith('.json')).sort()
  const videos = files.map((f) => JSON.parse(readFileSync(path.join(dir, 'videos', f), 'utf8')) as OnboardingVideo)
  return { index, videos }
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()
const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0')
}

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000))
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  const r = ms % 1000
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':') + ',' + String(r).padStart(3, '0')
}

/** En fazla iki satıra böler; wrapSubtitleText'in aksine hiçbir kelimeyi kırpmaz. */
export function wrapTwoLines(text: string, maxChars = 45): string {
  const t = norm(text)
  if (t.length <= maxChars) return t
  const words = t.split(' ')
  let best = -1
  let bestDiff = Infinity
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ')
    const b = words.slice(i).join(' ')
    if (a.length <= maxChars && b.length <= maxChars && Math.abs(a.length - b.length) < bestDiff) {
      best = i
      bestDiff = Math.abs(a.length - b.length)
    }
  }
  if (best < 0) return t
  return words.slice(0, best).join(' ') + '\n' + words.slice(best).join(' ')
}

export function validateVideo(v: OnboardingVideo): string[] {
  const e: string[] = []
  const tag = '[' + (v.id || '?') + '] '
  if (!v.id) e.push(tag + 'id eksik')
  if (!ONBOARDING_ROLES.includes(v.role)) e.push(tag + 'geçersiz rol: ' + v.role)
  if (v.kind !== 'guide' && v.kind !== 'short') e.push(tag + 'geçersiz tür: ' + v.kind)
  if (v.language !== 'tr') e.push(tag + 'dil tr olmalı')

  const t = v.targetDurationSec
  if (!t || !isNum(t.min) || !isNum(t.max) || t.min >= t.max) e.push(tag + 'targetDurationSec geçersiz')
  else if (!isNum(v.estimatedDurationSec) || v.estimatedDurationSec < t.min || v.estimatedDurationSec > t.max) {
    e.push(tag + 'tahmini süre hedef aralık dışında: ' + v.estimatedDurationSec + ' (' + t.min + '-' + t.max + ')')
  }

  if (!Array.isArray(v.scenes) || v.scenes.length < 3) e.push(tag + 'en az 3 sahne gerekli')
  let prevEnd = 0
  for (const sc of v.scenes || []) {
    const st = tag + sc.id + ' '
    if (!isNum(sc.startSec) || !isNum(sc.endSec) || sc.endSec <= sc.startSec) e.push(st + 'sahne zamanı geçersiz')
    if (Math.abs(sc.startSec - prevEnd) > 0.15) e.push(st + 'sahne zamanları ardışık değil')
    prevEnd = sc.endSec
    if (!norm(sc.narration || '')) e.push(st + 'seslendirme metni boş')
    if (!Array.isArray(sc.shots) || sc.shots.length === 0) e.push(st + 'ekran kaydı (shot) yok')
    for (const sh of sc.shots || []) {
      if (typeof sh.url !== 'string' || !sh.url.startsWith(LIVE_ORIGIN + '/')) e.push(st + sh.id + ' URL canlı egitim.today adresi değil: ' + sh.url)
      if (!norm(sh.action || '') || !norm(sh.screen || '')) e.push(st + sh.id + ' ekran/aksiyon açıklaması eksik')
      if (sh.auth !== 'public' && sh.auth !== 'login') e.push(st + sh.id + ' auth public|login olmalı')
    }
  }
  const last = v.scenes?.[v.scenes.length - 1]
  if (last && Math.abs(last.endSec - v.estimatedDurationSec) > 0.15) e.push(tag + 'son sahne bitişi tahmini süreyle uyuşmuyor')

  const joined = norm((v.scenes || []).map((s) => s.narration).join(' '))
  if (norm(v.narrationFull || '') !== joined) e.push(tag + 'narrationFull sahnelerin seslendirme metniyle aynı değil')

  for (const m of COLLABORATION_MARKERS) {
    if (!joined.includes(m)) e.push(tag + 'seslendirmede vurgu eksik: ' + m)
    if (!norm(v.youtube?.description || '').includes(m)) e.push(tag + 'YouTube açıklamasında vurgu eksik: ' + m)
  }

  const subs = v.subtitles || []
  if (subs.length === 0) e.push(tag + 'altyazı yok')
  let prevSubEnd = 0
  subs.forEach((c, i) => {
    const ct = tag + 'altyazı #' + (i + 1) + ' '
    if (!isNum(c.startSec) || !isNum(c.endSec) || c.endSec <= c.startSec) e.push(ct + 'zaman geçersiz')
    if (c.startSec + 0.05 < prevSubEnd) e.push(ct + 'önceki altyazıyla çakışıyor')
    if (c.endSec > v.estimatedDurationSec + 0.15) e.push(ct + 'video süresini aşıyor')
    if (!norm(c.text || '')) e.push(ct + 'metin boş')
    if (norm(c.text || '').length > SUBTITLE_MAX_CHARS) e.push(ct + 'çok uzun (' + norm(c.text).length + ' > ' + SUBTITLE_MAX_CHARS + ')')
    prevSubEnd = c.endSec
  })
  if (subs.length && norm(subs.map((c) => c.text).join(' ')) !== joined) e.push(tag + 'altyazılar seslendirme metnini eksiksiz karşılamıyor')

  const y = v.youtube
  if (!y) e.push(tag + 'youtube metadata yok')
  else {
    if (y.privacy !== 'public') e.push(tag + 'youtube.privacy "public" olmalı (kullanıcı kararı 2026-12-27)')
    if (!norm(y.title || '') || y.title.length > YOUTUBE_TITLE_MAX) e.push(tag + 'YouTube başlığı boş veya > ' + YOUTUBE_TITLE_MAX)
    if (!norm(y.description || '') || y.description.length > YOUTUBE_DESCRIPTION_MAX) e.push(tag + 'YouTube açıklaması boş veya > ' + YOUTUBE_DESCRIPTION_MAX)
    const tagChars = (y.tags || []).join(',').length
    if (!y.tags?.length || tagChars > YOUTUBE_TAGS_MAX_CHARS) e.push(tag + 'YouTube etiketleri boş veya > ' + YOUTUBE_TAGS_MAX_CHARS + ' karakter')
    const ch = y.chapters || []
    if (ch.length < 3) e.push(tag + 'en az 3 YouTube bölümü gerekli')
    if (ch.length && ch[0].startSec !== 0) e.push(tag + 'ilk bölüm 00:00 olmalı')
    for (let i = 1; i < ch.length; i++) {
      if (ch[i].startSec - ch[i - 1].startSec < CHAPTER_MIN_GAP_SEC) e.push(tag + 'bölüm aralığı < 10 sn: ' + ch[i].title)
    }
    if (ch.length && v.estimatedDurationSec - ch[ch.length - 1].startSec < CHAPTER_MIN_GAP_SEC) e.push(tag + 'son bölüm 10 sn den kısa')
    for (const c of ch) {
      if (!y.description.includes(formatClock(c.startSec) + ' ' + c.title)) e.push(tag + 'açıklamada bölüm satırı eksik: ' + c.title)
    }
  }
  return e
}

export function validateSeries(series: LoadedSeries): string[] {
  const e: string[] = []
  const { index, videos } = series
  if (index.publishPolicy?.youtubePrivacy !== 'public') e.push('[series] publishPolicy.youtubePrivacy public olmalı')
  if (index.publishPolicy?.paidTools !== false) e.push('[series] paidTools false olmalı')
  if (index.publishPolicy?.newCron !== false) e.push('[series] newCron false olmalı')
  if (index.publishPolicy?.humanReviewRequired !== true) e.push('[series] humanReviewRequired true olmalı')

  const ids = new Set(videos.map((v) => v.id))
  for (const ref of index.videos || []) if (!ids.has(ref.id)) e.push('[series] index kaydı için dosya yok: ' + ref.id)
  if ((index.videos || []).length !== videos.length) e.push('[series] index ve video dosyası sayısı farklı')

  for (const role of ONBOARDING_ROLES) {
    const ofRole = videos.filter((v) => v.role === role)
    if (ofRole.length < MIN_VIDEOS_PER_ROLE) e.push('[series] ' + role + ' için en az ' + MIN_VIDEOS_PER_ROLE + ' senaryo gerekli')
    if (!ofRole.some((v) => v.kind === 'guide')) e.push('[series] ' + role + ' için rehber (guide) videosu yok')
  }
  const seen = new Set<string>()
  for (const v of videos) {
    if (seen.has(v.id)) e.push('[series] tekrar eden id: ' + v.id)
    seen.add(v.id)
    e.push(...validateVideo(v))
  }
  return e
}

export function renderSrt(v: OnboardingVideo): string {
  return v.subtitles
    .map((c, i) => (i + 1) + '\n' + srtTime(c.startSec) + ' --> ' + srtTime(c.endSec) + '\n' + wrapTwoLines(c.text) + '\n')
    .join('\n')
}

export function renderYouTubeMetadata(v: OnboardingVideo): string {
  const y = v.youtube
  return [
    'Başlık: ' + y.title,
    'Gizlilik: ' + y.privacy,
    'Etiketler: ' + y.tags.join(', '),
    '',
    'Açıklama:',
    y.description,
    '',
  ].join('\n')
}

export function renderMarkdown(v: OnboardingVideo): string {
  const lines: string[] = []
  lines.push('# ' + v.title, '')
  lines.push('- Rol: ' + v.roleLabel + ' · Tür: ' + (v.kind === 'guide' ? 'rehber' : 'kısa') + ' · Dil: Türkçe')
  lines.push('- Hedef süre: ' + v.targetDurationSec.min + '–' + v.targetDurationSec.max + ' sn · Tahmini süre: ' + v.estimatedDurationSec + ' sn (' + formatClock(v.estimatedDurationSec) + ')')
  lines.push('- Durum: taslak — insan onayı bekliyor · YouTube gizliliği: ' + v.youtube.privacy)
  lines.push('- Kaynak: videos/ içindeki JSON dosyası', '')
  lines.push('## Seslendirme metni', '')
  for (const sc of v.scenes) {
    lines.push('**[' + formatClock(sc.startSec) + '–' + formatClock(sc.endSec) + '] ' + sc.title + '**', '', sc.narration, '')
  }
  lines.push('## Sahne / ekran kaydı listesi', '')
  lines.push('| Zaman | Sahne | URL | Ekran | Yapılacak | Giriş |', '|---|---|---|---|---|---|')
  for (const sc of v.scenes) {
    for (const sh of sc.shots) {
      const note = sh.note ? ' _(' + sh.note.replace(/\|/g, '/') + ')_' : ''
      lines.push('| ' + formatClock(sc.startSec) + ' | ' + sc.title + ' | ' + sh.url + ' | ' + sh.screen + ' | ' + sh.action.replace(/\|/g, '/') + note + ' | ' + (sh.auth === 'login' ? 'giriş gerekli' : 'herkese açık') + ' |')
    }
  }
  lines.push('', '## Altyazı (zaman damgalı)', '')
  for (const c of v.subtitles) lines.push('- ' + formatClock(c.startSec) + '–' + formatClock(c.endSec) + ' ' + c.text)
  lines.push('', '## YouTube metadata', '', '~~~', renderYouTubeMetadata(v).trimEnd(), '~~~', '')
  if (v.productionNotes?.length) {
    lines.push('## Üretim notları', '')
    for (const n of v.productionNotes) lines.push('- ' + n)
    lines.push('')
  }
  return lines.join('\n')
}
