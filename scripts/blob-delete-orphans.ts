/**
 * Delete reviewed ORPHAN blobs. DRY-RUN by default — nothing is deleted without --confirm.
 *
 *   npm run blob:delete-orphans -- --csv=blob-r2-out/blob-inventory.csv            # dry-run (plan only)
 *   npm run blob:delete-orphans -- --csv=blob-r2-out/blob-inventory.csv --confirm  # really delete
 *   options: --batch=20 (default 20), --max=100 (default 100 per run), --include-belirsiz
 *
 * Rules (all enforced in code):
 *   - only rows whose "sil" column the user marked (e / evet / x / 1);
 *   - only classification=orphan (belirsiz only with --include-belirsiz; referenced NEVER);
 *   - each key must already exist in R2 with the SAME size (verified live via HEAD) or it is skipped;
 *   - deletes in small batches, with a pause between batches, and writes blob-r2-out/deleted-log.csv.
 * Needs: BLOB_READ_WRITE_TOKEN and the R2_* variables. Deleting blobs is free on Vercel.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { del } from '@vercel/blob'
import { formatBytes } from '../lib/blobMigration/classify'
import { parseCsv } from '../lib/blobMigration/csv'
import { chunk, gateOnR2, selectDeletionCandidates } from '../lib/blobMigration/deletePlan'
import { R2Client, r2ConfigFromEnv } from '../lib/blobMigration/r2'

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='))
  return hit ? hit.slice(name.length + 3) : fallback
}
const flag = (n: string) => process.argv.includes('--' + n)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const csvPath = arg('csv')
  if (!csvPath) throw new Error('--csv=<gözden geçirilmiş blob-inventory.csv> gerekli')
  const confirm = flag('confirm')
  const batch = Math.max(1, Math.min(100, Number(arg('batch', '20')) || 20))
  const max = Math.max(1, Number(arg('max', '100')) || 100)
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (!token || /SENSITIVE/i.test(token)) throw new Error('BLOB_READ_WRITE_TOKEN gerekli.')
  const r2 = new R2Client(r2ConfigFromEnv())

  const rows = parseCsv(await readFile(csvPath, 'utf8'))
  console.log('CSV satırı: ' + rows.length)
  const sel = selectDeletionCandidates(rows, { includeBelirsiz: flag('include-belirsiz'), max })
  console.log('İşaretli (sil): ' + sel.marked + ' → uygun: ' + sel.eligible.length + ', atlanan: ' + sel.skipped.length)

  console.log('R2’de varlık/boyut kontrolü (HEAD)…')
  const sizes = new Map<string, number | null>()
  for (const c of sel.eligible) sizes.set(c.pathname, (await r2.head(c.pathname))?.size ?? null)
  const gate = gateOnR2(sel.eligible, sizes)
  const skipped = [...sel.skipped, ...gate.skipped]
  const bytes = gate.ok.reduce((a, c) => a + c.size, 0)

  for (const s of skipped.slice(0, 15)) console.log('  atlandı: ' + s.pathname + ' — ' + s.reason)
  if (skipped.length > 15) console.log('  … +' + (skipped.length - 15) + ' atlanan daha')
  console.log('\nSilinecek: ' + gate.ok.length + ' blob, ' + formatBytes(bytes))

  if (!confirm) {
    for (const c of gate.ok.slice(0, 20)) console.log('  [dry-run] ' + c.pathname + '  ' + formatBytes(c.size))
    console.log('\nDRY-RUN: hiçbir şey silinmedi. Gerçekten silmek için aynı komuta --confirm ekleyin.')
    return
  }
  if (!gate.ok.length) {
    console.log('Silinecek bir şey yok.')
    return
  }

  await mkdir('blob-r2-out', { recursive: true })
  const logPath = path.join('blob-r2-out', 'deleted-log.csv')
  let deleted = 0
  for (const group of chunk(gate.ok, batch)) {
    await del(group.map((c) => c.url), { token })
    deleted += group.length
    await appendFile(logPath, group.map((c) => new Date().toISOString() + ';' + c.pathname + ';' + c.size).join('\n') + '\n', 'utf8')
    console.log('  silindi: ' + deleted + '/' + gate.ok.length)
    await sleep(1000)
  }
  console.log('\nBitti: ' + deleted + ' blob silindi (' + formatBytes(bytes) + '). Günlük: ' + logPath)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
