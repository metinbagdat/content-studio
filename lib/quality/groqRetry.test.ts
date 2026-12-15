import { describe, expect, it } from 'vitest'
import { isGroqDailyLimit, parseGroqRetryMs } from './groqRetry'

describe('parseGroqRetryMs', () => {
  it('parses minute+second Groq messages', () => {
    expect(parseGroqRetryMs('Please try again in 9m58.752s.')).toBe(9 * 60_000 + Math.round(58.752 * 1000))
    expect(parseGroqRetryMs('try again in 10m4.8s')).toBe(10 * 60_000 + 4800)
  })

  it('parses hour waits and clamps to 2h max', () => {
    expect(parseGroqRetryMs('try again in 3h')).toBe(2 * 60 * 60_000)
  })

  it('uses a clamped fallback when nothing matches', () => {
    expect(parseGroqRetryMs('no hint', 60_000)).toBe(5 * 60_000)
  })
})

describe('isGroqDailyLimit', () => {
  it('detects TPD wording', () => {
    expect(isGroqDailyLimit('tokens per day (TPD): Limit 200000')).toBe(true)
    expect(isGroqDailyLimit('tokens per minute')).toBe(false)
  })
})
