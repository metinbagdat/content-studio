import { describe, expect, it } from 'vitest'
import { lintPodcastScript } from './podcastLint'
import { lintDraft } from './contentLint'

const sentence = 'Düzenli tekrar ve kısa deneme sınavları net artışını güvenilir biçimde destekler. '
const seg = (n: number) => ({ title: `Bölüm ${n}`, script: sentence.repeat(25) })

const good = JSON.stringify({
  introMusicCue: '[5 sn jingle]',
  welcome: 'Merhaba, egitim.today podcast’ine hoş geldin. Bugün çalışma düzenini konuşacağız.',
  segments: [seg(1), seg(2), seg(3), seg(4)],
  keyTakeaways: ['Her gün kısa tekrar yap.', 'Haftada bir deneme çöz.'],
  cta: 'egitim.today ile öğrenmeye devam edin.',
  outroMusicCue: '[3 sn outro jingle]',
})

describe('lintPodcastScript', () => {
  it('passes a long, structured script', () => {
    expect(lintPodcastScript(good)).toEqual([])
  })

  it('flags a ~50 s stub (short + one segment)', () => {
    const stub = JSON.stringify({
      welcome: 'Merhaba, egitim.today podcast’ine hoş geldiniz.',
      segments: [{ title: 'Ana noktalar', script: 'Kısa bir özet metni.' }],
      cta: 'egitim.today',
    })
    const reasons = lintPodcastScript(stub).map((f) => f.reason).join(' | ')
    expect(reasons).toMatch(/çok kısa/)
    expect(reasons).toMatch(/en az 3 bölüm/)
  })

  it('flags outline residue read aloud', () => {
    const outline = JSON.stringify({
      welcome: 'Merhaba hoş geldin.',
      segments: [seg(1), seg(2), { title: 'x', script: `Aci: kapatma. Outline: - Hook: x. ${sentence.repeat(25)}` }],
      cta: 'egitim.today',
    })
    expect(lintPodcastScript(outline).some((f) => /taslak/.test(f.reason))).toBe(true)
  })

  it('flags non-JSON bodies', () => {
    expect(lintPodcastScript('düz metin')[0].reason).toMatch(/JSON değil/)
  })

  it('respects a custom minimum', () => {
    expect(lintPodcastScript(good, { minSeconds: 60 })).toEqual([])
  })
})

describe('lintDraft — PODCAST_SCRIPT', () => {
  it('adds podcast findings only for podcast drafts', () => {
    const stub = JSON.stringify({ welcome: 'Merhaba hoş geldiniz arkadaşlar.', segments: [{ title: 'a', script: 'kısa' }], cta: 'egitim.today' })
    const podcast = lintDraft({ title: 'Podcast: Çalışma düzeni', content: stub, contentType: 'PODCAST_SCRIPT' })
    const other = lintDraft({ title: 'Podcast: Çalışma düzeni', content: stub, contentType: 'SOCIAL_CAPTION' })
    expect(podcast.length).toBeGreaterThan(other.length)
  })
})
