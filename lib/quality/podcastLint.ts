import { estimateSpeechDurationSec, isMusicCue } from '../media/podcastText'

export type PodcastLintFinding = { penalty: number; reason: string }

/** Target is ~8-10 min (see transformPrompt). Override with PODCAST_MIN_SECONDS. */
export function podcastMinSeconds(): number {
  const raw = Number(process.env.PODCAST_MIN_SECONDS)
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 480
}

/** Words needed to speak `seconds` at the ~14 chars/s the duration estimate assumes (~7 chars per Turkish word). */
export function podcastMinWords(seconds: number): number {
  return Math.round((seconds * 14) / 7)
}

const MIN_SEGMENTS = 3
/** Outline / bullet residue that should never be read aloud. */
const OUTLINE_RESIDUE = /(?:\b(?:outline|hook|cta|aci|açı)\s*:|->|=>|→)/i

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

export type PodcastSpeech = { text: string; segmentCount: number; seconds: number }

/** Spoken text of a raw PODCAST_SCRIPT body, or null when it is not a JSON object. No fallback stub. */
export function measurePodcastSpeech(raw: string): PodcastSpeech | null {
  let json: unknown
  try {
    json = JSON.parse(raw.replace(/^```json?\s*/i, '').replace(/```\s*$/i, '').trim())
  } catch {
    return null
  }
  const obj = asRecord(json)
  if (!obj) return null

  const spoken: string[] = []
  const welcome = str(obj.welcome) || str(obj.intro)
  if (welcome && !isMusicCue(welcome)) spoken.push(welcome)

  let segmentCount = 0
  const segs = Array.isArray(obj.segments) ? obj.segments : []
  for (const s of segs) {
    const script = str(asRecord(s)?.script) || str(asRecord(s)?.narration)
    if (script && !isMusicCue(script)) {
      spoken.push(script)
      segmentCount += 1
    }
  }
  if (Array.isArray(obj.keyTakeaways)) {
    for (const t of obj.keyTakeaways) if (typeof t === 'string' && t.trim() && !isMusicCue(t)) spoken.push(t.trim())
  }
  const cta = str(obj.cta)
  if (cta && !isMusicCue(cta)) spoken.push(cta)

  const text = spoken.join(' ')
  return { text, segmentCount, seconds: estimateSpeechDurationSec(text) }
}

/**
 * Pure check of a raw PODCAST_SCRIPT body. Deliberately does NOT use parsePodcastScript:
 * that falls back to a stub built from the source excerpt, which would hide exactly the
 * problem we want to flag (a ~50 s "podcast").
 */
export function lintPodcastScript(raw: string, opts: { minSeconds?: number } = {}): PodcastLintFinding[] {
  const minSeconds = opts.minSeconds ?? podcastMinSeconds()
  const speech = measurePodcastSpeech(raw)
  if (!speech) {
    return [{ penalty: 45, reason: 'Podcast metni JSON değil — ses üretiminde kısa yedek metne düşer' }]
  }
  const { text, segmentCount, seconds } = speech
  const findings: PodcastLintFinding[] = []

  if (seconds < minSeconds / 2) {
    findings.push({ penalty: 50, reason: `Podcast çok kısa (~${seconds} sn, hedef ≥ ${minSeconds} sn)` })
  } else if (seconds < minSeconds) {
    findings.push({ penalty: 35, reason: `Podcast hedef süreden kısa (~${seconds} sn, hedef ≥ ${minSeconds} sn)` })
  }
  if (segmentCount < MIN_SEGMENTS) {
    findings.push({ penalty: 20, reason: `Podcast en az ${MIN_SEGMENTS} bölüm içermeli (şu an ${segmentCount})` })
  }
  if (OUTLINE_RESIDUE.test(text)) {
    findings.push({ penalty: 30, reason: 'Konuşma metni taslak/madde biçiminde (Outline, Hook, ok işareti)' })
  }
  return findings
}

/** Findings serious enough to refuse voicing the script (non-JSON, or shorter than the target). */
export function blockingPodcastFindings(raw: string, opts: { minSeconds?: number } = {}): PodcastLintFinding[] {
  return lintPodcastScript(raw, opts).filter((f) => f.penalty >= 35)
}
