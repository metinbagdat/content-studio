import { stripHtml } from './contentLint'
import { lintPodcastScript } from './podcastLint'

/**
 * Zero-LLM podcast script: reads the source article back as narration, with a fixed welcome and CTA.
 * Free and deterministic, but it is article prose read aloud, not written-for-audio prose — use it to
 * repair rows that the LLM keeps getting wrong, not as the default generator.
 *
 * Pure (no I/O). Refuses (ok:false) when the article cannot honestly fill the duration gate.
 */

export type ArticleScript = {
  introMusicCue: string
  welcome: string
  segments: Array<{ title: string; script: string }>
  keyTakeaways: string[]
  cta: string
  outroMusicCue: string
  durationMin: number
}

export type ArticleScriptResult = { ok: true; script: ArticleScript; seconds: number } | { ok: false; reason: string }

/** edgeTts() truncates each part to 8000 chars; keep every segment safely below that. */
const MAX_SEGMENT_CHARS = 6500
const MIN_SEGMENTS = 3

function cleanParagraph(p: string): string {
  let t = /<[a-z][\s\S]*>/i.test(p) ? stripHtml(p) : p
  t = t
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\S+\?(?:\S*=\S*&?)+\S*/g, ' ') // tracking query strings
    .replace(/[*_`>|#~]/g, ' ')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/(?:->|=>|→)/g, ', ')
    .replace(/\b(?:outline|hook|cta|aci|açı)\s*:/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return t
}

type Block = { heading: string | null; text: string }

/** Paragraphs in order; a markdown heading starts a new block and is kept as the block title. */
function toBlocks(markdown: string): Block[] {
  const blocks: Block[] = []
  let current: Block = { heading: null, text: '' }
  for (const raw of markdown.split(/\n\s*\n/)) {
    const para = raw.trim()
    if (!para) continue
    const h = para.match(/^#{1,6}\s+(.+)$/m)
    if (h && para.split('\n').length === 1) {
      if (current.text) blocks.push(current)
      current = { heading: cleanParagraph(h[1]), text: '' }
      continue
    }
    const cleaned = cleanParagraph(para)
    if (cleaned.length < 2) continue
    current.text = current.text ? `${current.text} ${cleaned}` : cleaned
  }
  if (current.text) blocks.push(current)
  return blocks
}

function titleFrom(text: string): string {
  const words = text.split(/\s+/).slice(0, 6).join(' ')
  return words.length > 60 ? words.slice(0, 60) : words
}

export function buildPodcastFromArticle(input: {
  title: string
  article: string
  minSeconds: number
}): ArticleScriptResult {
  const topic = input.title.replace(/^podcast:\s*/i, '').trim() || 'bu konu'
  const blocks = toBlocks(input.article)
  const total = blocks.reduce((n, b) => n + b.text.length, 0)
  const welcome = `Merhaba, egitim nokta today podcast'ine hoş geldin. Bugün konumuz: ${topic}.`
  const cta = 'Detaylar ve daha fazlası için egitim nokta today adresini ziyaret edin.'

  // Enough prose for the gate? (speech ≈ 14 chars/s; welcome + cta are small)
  const neededChars = Math.round(input.minSeconds * 14)
  if (total < neededChars) {
    return {
      ok: false,
      reason: `kaynak makale yetersiz (${total} karakter, ${input.minSeconds} sn için ~${neededChars} gerekli)`,
    }
  }

  // Split at sentence level: many sources have no blank lines, so a block-level split yields one huge segment.
  const units: Array<{ heading: string | null; text: string }> = []
  for (const b of blocks) {
    const sentences = b.text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [b.text]
    sentences.forEach((s, i) => {
      const t = s.trim()
      if (t) units.push({ heading: i === 0 ? b.heading : null, text: t })
    })
  }

  const segmentCount = Math.max(MIN_SEGMENTS, Math.ceil(total / MAX_SEGMENT_CHARS))
  const target = total / segmentCount
  const segments: Array<{ title: string; script: string }> = []
  let bucket: typeof units = []
  let size = 0
  const flush = () => {
    if (!bucket.length) return
    const text = bucket.map((u) => u.text).join(' ')
    const title = bucket.find((u) => u.heading)?.heading || titleFrom(text)
    segments.push({ title, script: text })
    bucket = []
    size = 0
  }
  for (const u of units) {
    // Close the segment at the target, but keep room for the remaining segments.
    if (size >= target && segments.length < segmentCount - 1) flush()
    bucket.push(u)
    size += u.text.length
  }
  flush()

  // Hard guards: enough segments, and no segment longer than what edgeTts will voice in one call.
  if (segments.length < MIN_SEGMENTS) {
    return { ok: false, reason: `bölüm sayısı yetersiz (${segments.length} < ${MIN_SEGMENTS})` }
  }
  const longest = Math.max(...segments.map((s) => s.script.length))
  if (longest > MAX_SEGMENT_CHARS + 1000) {
    return { ok: false, reason: `bölüm çok uzun (${longest} karakter) — seslendirmede kesilir` }
  }

  const script: ArticleScript = {
    introMusicCue: '[5 sn jingle]',
    welcome,
    segments,
    keyTakeaways: [],
    cta,
    outroMusicCue: '[3 sn outro jingle]',
    durationMin: Math.max(1, Math.round(total / 14 / 60)),
  }

  const findings = lintPodcastScript(JSON.stringify(script), { minSeconds: input.minSeconds }).filter(
    (f) => f.penalty >= 35,
  )
  if (findings.length) {
    return { ok: false, reason: findings.map((f) => f.reason).join('; ') }
  }
  const seconds = Math.round(
    (welcome.length + total + cta.length + segments.length * 2) / 14,
  )
  return { ok: true, script, seconds }
}
