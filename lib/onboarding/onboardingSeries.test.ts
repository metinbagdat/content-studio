import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  loadOnboardingSeries,
  renderMarkdown,
  renderSrt,
  validateSeries,
  validateVideo,
  wrapTwoLines,
  type OnboardingVideo,
} from './onboardingSeries'

const series = loadOnboardingSeries()

describe('learncon #2805 rol bazlı kullanım videosu serisi', () => {
  it('seri doğrulamadan hatasız geçer', () => {
    expect(validateSeries(series)).toEqual([])
  })

  it('4 rolün her biri için en az 2 senaryo ve 1 rehber videosu içerir', () => {
    for (const role of ['student', 'parent', 'teacher', 'institution']) {
      const ofRole = series.videos.filter((v) => v.role === role)
      expect(ofRole.length).toBeGreaterThanOrEqual(2)
      expect(ofRole.some((v) => v.kind === 'guide')).toBe(true)
    }
  })

  it('YouTube gizliliği public kalır ve yayın politikası ücretli araç/cron içermez', () => {
    for (const v of series.videos) expect(v.youtube.privacy).toBe('public')
    expect(series.index.publishPolicy.humanReviewRequired).toBe(true)
    expect(series.index.publishPolicy.paidTools).toBe(false)
    expect(series.index.publishPolicy.newCron).toBe(false)
  })

  it('vercel.json cron listesi değişmedi (yeni cron yok)', () => {
    const vercel = JSON.parse(readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8'))
    expect(vercel.crons ?? []).toEqual([])
  })

  it('hatalı videoyu yakalar (privacy, URL, vurgu, altyazı)', () => {
    const base = series.videos[0]
    const bad = JSON.parse(JSON.stringify(base)) as OnboardingVideo
    bad.youtube.privacy = 'private'
    bad.scenes[0].shots[0].url = 'https://example.com/'
    bad.subtitles = bad.subtitles.slice(1)
    const errors = validateVideo(bad)
    expect(errors.some((e) => e.includes('privacy'))).toBe(true)
    expect(errors.some((e) => e.includes('egitim.today adresi değil'))).toBe(true)
    expect(errors.some((e) => e.includes('altyazılar'))).toBe(true)
  })

  it('SRT çıktısı tüm altyazı metnini korur ve Markdown senaryo shot listesini içerir', () => {
    for (const v of series.videos) {
      const srt = renderSrt(v)
      const body = srt
        .split('\n')
        .filter((l) => l && !/^\d+$/.test(l) && !l.includes('-->'))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      expect(body).toBe(v.narrationFull.replace(/\s+/g, ' ').trim())
      const md = renderMarkdown(v)
      for (const sc of v.scenes) for (const sh of sc.shots) expect(md).toContain(sh.url)
    }
  })

  it('commit edilmiş .md/.srt/.youtube.txt çıktıları JSON ile aynı', () => {
    for (const v of series.videos) {
      const base = String(v.order).padStart(2, '0') + '-' + v.id
      const root = path.join(process.cwd(), 'content', 'onboarding-series')
      const pairs: [string, string][] = [
        [path.join(root, 'scripts', base + '.md'), renderMarkdown(v)],
        [path.join(root, 'subtitles', base + '.srt'), renderSrt(v)],
      ]
      for (const [file, body] of pairs) {
        expect(existsSync(file), file).toBe(true)
        expect(readFileSync(file, 'utf8'), file).toBe(body)
      }
      const yt = path.join(root, 'youtube', base + '.youtube.txt')
      expect(existsSync(yt), yt).toBe(true)
      expect(readFileSync(yt, 'utf8')).toContain(v.youtube.title)
      expect(readFileSync(yt, 'utf8')).toContain('Gizlilik: public')
    }
  })

  it('wrapTwoLines kelime düşürmez', () => {
    const text = 'Kayıttan çalışma planına, deneme sınavlarından tavsiye programına kadar her şey birkaç dakikada netleşecek.'
    expect(wrapTwoLines(text).replace(/\n/g, ' ')).toBe(text)
    expect(wrapTwoLines(text).split('\n').length).toBeLessThanOrEqual(2)
  })
})
