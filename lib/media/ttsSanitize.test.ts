import { describe, expect, it } from 'vitest'
import { sanitizeForSpeech } from './ttsSanitize'

describe('sanitizeForSpeech', () => {
  it('strips URL tracking query strings', () => {
    const out = sanitizeForSpeech('www nokta egitim nokta tudey/analiz?utm_source=instagram&utm_medium=social ile bak')
    expect(out).toBe('www nokta egitim nokta tudey/analiz ile bak')
  })

  it('turns arrows and ampersands into speakable words', () => {
    const out = sanitizeForSpeech('5 yanlis -> konu etiketi & kapatma')
    expect(out).not.toMatch(/[&<>=]/)
    expect(out).toContain('konu etiketi ve kapatma')
  })

  it('removes SSML-hostile characters and collapses whitespace', () => {
    expect(sanitizeForSpeech('a <b> c   =  d_e')).toBe('a b c d e')
  })

  it('keeps normal Turkish prose intact', () => {
    const s = "Merhaba, podcast'ine hoş geldin. Bugün şunu konuşacağız!"
    expect(sanitizeForSpeech(s)).toBe(s)
  })
})
