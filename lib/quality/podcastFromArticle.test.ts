import { describe, expect, it } from 'vitest'
import { buildPodcastFromArticle } from './podcastFromArticle'

const para = (n: number) =>
  `Paragraf ${n}: düzenli tekrar ve deneme çözmek, konuyu kalıcı öğrenmeyi destekler. `.repeat(12).trim()

describe('buildPodcastFromArticle', () => {
  it('refuses a short article instead of padding it', () => {
    const r = buildPodcastFromArticle({ title: 'Podcast: X', article: 'Kısa bir makale.', minSeconds: 480 })
    expect(r.ok).toBe(false)
  })

  it('builds a passing script from a long article without any LLM', () => {
    const article = [1, 2, 3, 4, 5, 6].map((n) => `## Bölüm ${n}\n\n${para(n)}`).join('\n\n')
    const r = buildPodcastFromArticle({ title: 'Podcast: Çalışma düzeni', article, minSeconds: 480 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.script.segments.length).toBeGreaterThanOrEqual(3)
    for (const s of r.script.segments) expect(s.script.length).toBeLessThanOrEqual(6500)
    expect(r.seconds).toBeGreaterThanOrEqual(480)
  })

  it('strips links, urls and markdown from the spoken text', () => {
    const article = `[bağlantı](https://x.test/a?utm_source=y&utm_medium=z) ${para(1)}\n\n${para(2)}\n\n${para(3)}\n\n${para(4)}\n\n${para(5)}\n\n${para(6)}\n\n${para(7)}\n\n${para(8)}\n\n${para(9)}\n\n${para(10)}`
    const r = buildPodcastFromArticle({ title: 'Podcast: A', article, minSeconds: 480 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const all = r.script.segments.map((s) => s.script).join(' ')
    expect(all).not.toMatch(/https?:|utm_|\]\(/)
  })
})
