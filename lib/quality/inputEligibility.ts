/**
 * Input suitability: can this source realistically yield the target content type?
 * Pure — callers decide what to do (skip + log). Prevents e.g. an 8-minute podcast being
 * "generated" from a 300-char Reels brief, which only produces a stub.
 */
export type Eligibility = { ok: true } | { ok: false; reason: string }

/** ~8 min of speech needs real material; below this the model can only pad or invent. */
export function podcastMinSourceChars(): number {
  const raw = Number(process.env.PODCAST_MIN_SOURCE_CHARS)
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 1000
}

/** "Aci: … Outline: - Hook: …" style short-video briefs are not articles. */
const BRIEF_MARKERS = /(?:^|\n)\s*(?:a[cç][ıi]|angle)\s*:|\boutline\s*:|\bhook\s*:/i

export function podcastSourceEligibility(source: string): Eligibility {
  const text = (source || '').trim()
  const min = podcastMinSourceChars()
  if (text.length < min) {
    return { ok: false, reason: `kaynak çok kısa (${text.length} < ${min} karakter) — podcast için yeterli materyal yok` }
  }
  if (BRIEF_MARKERS.test(text) && text.length < min * 3) {
    return { ok: false, reason: 'kaynak makale değil, kısa video/Reels taslağı (Outline/Hook)' }
  }
  return { ok: true }
}

/**
 * Soft floor for repairing already-produced short podcasts with the LLM.
 * New pipelines still use podcastSourceEligibility; triage --regenerate uses this.
 */
export function podcastSourceEligibilityForRepair(source: string): Eligibility {
  const text = (source || '').trim()
  // Below ~500 chars the model invents most of an 8-min script; skip those for repair.
  const min = 500
  if (text.length < min) {
    return { ok: false, reason: `kaynak çok kısa (${text.length} < ${min} karakter) — LLM ile dürüstçe 8 dk doldurulamaz` }
  }
  // Pure short-video briefs stay rejected even for repair (no article to expand).
  if (BRIEF_MARKERS.test(text) && text.length < podcastMinSourceChars()) {
    return { ok: false, reason: 'kaynak makale değil, kısa video/Reels taslağı (Outline/Hook)' }
  }
  return { ok: true }
}
