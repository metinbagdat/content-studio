/**
 * scripts/onboarding-series.ts — rol bazlı kullanım videosu serisi (learncon #2805).
 *
 *   npx tsx scripts/onboarding-series.ts --check   # seriyi doğrula (varsayılan)
 *   npx tsx scripts/onboarding-series.ts --write   # doğrula + content/onboarding-series/{scripts,subtitles,youtube} güncelle
 *   npx tsx scripts/onboarding-series.ts --check-exports  # commit'li çıktılar JSON ile aynı mı
 *   npx tsx scripts/onboarding-series.ts --review-payloads  # onay kuyruğu (/admin/review) IN_REVIEW taslaklarını dosyaya yazar
 *
 * DB, ağ, TTS veya ücretli API kullanmaz; hiçbir şey yayınlamaz.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  loadOnboardingSeries,
  renderMarkdown,
  renderSrt,
  renderYouTubeMetadata,
  validateSeries,
} from '../lib/onboarding/onboardingSeries'
import { buildReviewQueueDrafts, validateReviewQueueDrafts } from '../lib/onboarding/reviewQueueDrafts'

const write = process.argv.includes('--write')
const series = loadOnboardingSeries()
const errors = validateSeries(series)

for (const v of series.videos) {
  console.log(
    String(v.order).padStart(2, '0') + ' ' + v.id.padEnd(30) + ' ' + v.role.padEnd(12) + ' ' + v.kind.padEnd(6) +
      ' ~' + v.estimatedDurationSec + ' sn  sahne=' + v.scenes.length + '  altyazı=' + v.subtitles.length + '  privacy=' + v.youtube.privacy,
  )
}

if (errors.length) {
  console.error('\nHATA (' + errors.length + '):')
  for (const e of errors) console.error(' - ' + e)
  process.exit(1)
}
console.log('\nOK: ' + series.videos.length + ' video doğrulandı.')

const root = path.join(process.cwd(), 'content', 'onboarding-series')
const targets = (v: (typeof series.videos)[number]) => {
  const base = String(v.order).padStart(2, '0') + '-' + v.id
  return [
    [path.join(root, 'scripts', base + '.md'), renderMarkdown(v)],
    [path.join(root, 'subtitles', base + '.srt'), renderSrt(v)],
    [path.join(root, 'youtube', base + '.youtube.txt'), renderYouTubeMetadata(v)],
  ] as const
}

if (write) {
  for (const dir of ['scripts', 'subtitles', 'youtube']) mkdirSync(path.join(root, dir), { recursive: true })
  for (const v of series.videos) for (const [file, body] of targets(v)) writeFileSync(file, body)
  console.log('Yazıldı: ' + root + '/{scripts,subtitles,youtube}')
}

if (process.argv.includes('--check-exports')) {
  const stale: string[] = []
  for (const v of series.videos) {
    for (const [file, body] of targets(v)) {
      if (!existsSync(file) || readFileSync(file, 'utf8') !== body) stale.push(path.relative(process.cwd(), file))
    }
  }
  if (stale.length) {
    console.error('Güncel olmayan çıktılar (--write ile yenileyin):\n - ' + stale.join('\n - '))
    process.exit(1)
  }
  console.log('OK: commit edilmiş çıktılar JSON ile aynı.')
}

if (process.argv.includes('--review-payloads')) {
  const drafts = buildReviewQueueDrafts(series)
  const draftErrors = validateReviewQueueDrafts(drafts)
  if (draftErrors.length) {
    console.error(['Onay kuyruğu taslakları geçersiz:', ...draftErrors.map((e) => ' - ' + e)].join('\n'))
    process.exit(1)
  }
  const out = path.join(root, 'review-queue.drafts.json')
  writeFileSync(out, JSON.stringify({ generatedFor: '/admin/review', status: 'IN_REVIEW', drafts }, null, 2) + '\n')
  console.log('Yazıldı: ' + path.relative(process.cwd(), out) + ' (' + drafts.length + ' IN_REVIEW taslağı; DB yazılmadı, yayın yok)')
}
