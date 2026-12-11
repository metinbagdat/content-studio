/**
 * Parse Groq's "Please try again in XmYs" (or hours) into a sleep duration.
 * Pure — used by the podcast regenerate queue when TPD/TPM trips.
 */
export function parseGroqRetryMs(message: string, fallbackMs = 15 * 60_000): number {
  const text = message || ''
  const hours = text.match(/try again in\s+(\d+)\s*h/i)
  if (hours) {
    const h = Number(hours[1])
    if (Number.isFinite(h) && h > 0) return clampMs(h * 3_600_000)
  }
  // "9m58.752s" / "10m4.8s" / "5m55.968s"
  const mins = text.match(/try again in\s+(\d+)\s*m(?:in(?:ute)?s?)?\s*([\d.]+)?\s*s?/i)
  if (mins) {
    const m = Number(mins[1])
    const s = mins[2] != null ? Number(mins[2]) : 0
    if (Number.isFinite(m)) return clampMs(m * 60_000 + (Number.isFinite(s) ? s * 1000 : 0))
  }
  const secs = text.match(/try again in\s+([\d.]+)\s*s/i)
  if (secs) {
    const s = Number(secs[1])
    if (Number.isFinite(s) && s > 0) return clampMs(s * 1000)
  }
  return clampMs(fallbackMs)
}

function clampMs(ms: number): number {
  // Never sleep less than 5 min on TPD (noisy retries), never more than 2 h per wait.
  return Math.max(5 * 60_000, Math.min(2 * 60 * 60_000, Math.round(ms)))
}

export function isGroqDailyLimit(message: string): boolean {
  return /tokens per day|TPD/i.test(message || '')
}

export function isGroqRateLimit(message: string): boolean {
  return /429|413|rate limit|tokens per (minute|day)|TPM|TPD|Request too large/i.test(message || '')
}
