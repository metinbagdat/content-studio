/**
 * Edge TTS wraps text in SSML; raw `&`, `<`, `>` (and URL query strings like `?utm_source=a&utm_medium=b`)
 * make the service close the stream without `turn.end`. Convert them to speakable text first.
 * Pure (no I/O) so it stays unit-testable.
 */
export function sanitizeForSpeech(input: string): string {
  return input
    // URL query strings (tracking params) are never worth reading aloud
    .replace(/\?(?:[\w.-]+=[^\s&]*&?)+/g, '')
    .replace(/(?:->|=>|→|⇒)/g, ', ')
    .replace(/&/g, ' ve ')
    .replace(/[<>]/g, ' ')
    .replace(/\+/g, ' artı ')
    .replace(/=/g, ' ')
    .replace(/_/g, ' ')
    // markdown/bullet leftovers
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/[*#`~|\\^]/g, ' ')
    // control chars
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim()
}
