/**
 * Delete reviewed ORPHAN blobs. DRY-RUN by default — nothing is deleted without --confirm.
 *
 *   npm run blob:delete-orphans -- --csv=blob-r2-out\blob-inventory.csv --backup-dir=I:\blob-backup            # dry-run
 *   npm run blob:delete-orphans -- --csv=blob-r2-out\blob-inventory.csv --backup-dir=I:\blob-backup --confirm  # really delete
 *   options: --verify=local|r2, --backup-dir=<folder>, --batch=20 (default 20), --max=100 (default 100 per run), --include-belirsiz
 *
 * Backup verification (each key must already be backed up with the SAME size, checked live):
 *   --verify=local  (default when no R2 env is set)  → file exists under --backup-dir (or BLOB_BACKUP_DIR)
 *   --verify=r2     (default when all R2_* env are set) → object exists in the R2 bucket (HEAD)
 * Rules: only rows marked in the "sil" column AND classified orphan (belirsiz only with --include-belirsiz,
 * referenced NEVER); batches of 20 with a pause; writes blob-r2-out/deleted-log.csv.
 * Needs BLOB_READ_WRITE_TOKEN, OR (token absent/[SENSITIVE], or --remote) the admin key: deletes then go through
 * POST /api/admin/blob-delete in batches of 20 and the server re-checks each item right before del().
 * Deleting blobs is free on Vercel.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { del } from '@vercel/blob'
import { formatBytes } from '../lib/blobMigration/classify'
import { parseCsv } from '../lib/blobMigration/csv'
import { chunk, gateOnBackup, parseDeletedLog, selectDeletionCandidates } from '../lib/blobMigration/deletePlan'
import { localSizes } from '../lib/blobMigration/localBackup'
import { remoteConfigFromEnv, requestDelete, shouldUseRemote } from '../lib/blobMigration/adminClient'
import { R2Client, r2ConfigFromEnv } from '../lib/blobMigration/r2'

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='))
  return hit ? hit.slice(name.length + 3) : fallback
}
const flag = (n: string) => process.argv.includes('--' + n)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function r2Configured(): boolean {
  try {
    r2ConfigFromEnv()
    return true
  } catch {
    return false
  }
}

async function main() {
  const csvPath = arg('csv')
  if (!csvPath) throw new Error('--csv=<gözden geçirilmiş blob-inventory.csv> gerekli')
  const confirm = flag('confirm')
  const batch = Math.max(1, Math.min(100, Number(arg('batch', '20')) || 20))
  const max = Math.max(1, Number(arg('max', '100')) || 100)
  // Token absent/[SENSITIVE] (Vercel sensitive env) → deletes go through POST /api/admin/blob-delete, which re-checks
  // every item server-side (own host, still orphan, >=48 h) right before del(). Force with --remote.
  const remote = shouldUseRemote(process.env, flag('remote'))
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim() ?? ''
  const cfg = remote ? remoteConfigFromEnv(process.env) : null
  console.log('Silme yolu: ' + (cfg ? 'sunucu rotası ' + cfg.baseUrl + ' (sunucu yeniden doğrular)' : 'yerel token (doğrudan del)'))

  const mode = (arg('verify') ?? (r2Configured() ? 'r2' : 'local')) as string
  if (mode !== 'local' && mode !== 'r2') throw new Error('--verify yalnız local veya r2 olabilir')
  const backupDir = arg('backup-dir') ?? process.env.BLOB_BACKUP_DIR
  if (mode === 'local' && !backupDir) throw new Error('Yerel doğrulama için --backup-dir=<blob:local-backup klasörü> gerekli (R2 ayarı yok).')
  console.log('Yedek doğrulama: ' + (mode === 'local' ? 'yerel klasör ' + path.resolve(backupDir!) : 'R2 bucket'))

  const rows = parseCsv(await readFile(csvPath, 'utf8'))
  console.log('CSV satırı: ' + rows.length)
  const logPath = path.join('blob-r2-out', 'deleted-log.csv')
  let alreadyDeleted = new Set<string>()
  try {
    alreadyDeleted = parseDeletedLog(await readFile(logPath, 'utf8'))
  } catch {
    /* no log yet */
  }
  const sel = selectDeletionCandidates(rows, { includeBelirsiz: flag('include-belirsiz'), max, alreadyDeleted })
  if (sel.alreadyDeleted) console.log('Daha önce silinmiş (deleted-log.csv): ' + sel.alreadyDeleted + ' satır atlandı → sıradaki grup işleniyor')
  console.log('İşaretli (sil): ' + sel.marked + ' → uygun: ' + sel.eligible.length + ', atlanan: ' + sel.skipped.length)

  console.log('Yedekte varlık/boyut kontrolü…')
  let sizes: Map<string, number | null>
  if (mode === 'local') {
    sizes = await localSizes(backupDir!, sel.eligible.map((c) => c.pathname))
  } else {
    const r2 = new R2Client(r2ConfigFromEnv())
    sizes = new Map()
    for (const c of sel.eligible) sizes.set(c.pathname, (await r2.head(c.pathname))?.size ?? null)
  }
  const gate = gateOnBackup(sel.eligible, sizes, mode === 'local' ? 'yerel yedekte' : 'R2’de')
  const skipped = [...sel.skipped, ...gate.skipped]
  const bytes = gate.ok.reduce((a, c) => a + c.size, 0)

  for (const s of skipped.slice(0, 15)) console.log('  atlandı: ' + s.pathname + ' — ' + s.reason)
  if (skipped.length > 15) console.log('  … +' + (skipped.length - 15) + ' atlanan daha')
  console.log('\nSilinecek: ' + gate.ok.length + ' blob, ' + formatBytes(bytes))

  // Remote: the server re-checks every item (orphan, >=48h, own host, size). Dry run asks the server too (nothing deleted).
  const toLog: { path: string; size: number }[] = []
  const sizeOf = new Map(gate.ok.map((c) => [c.pathname, c.size]))
  const serverSkips: string[] = []
  async function remoteBatches(doConfirm: boolean): Promise<number> {
    let n = 0
    for (const group of chunk(gate.ok, batch)) {
      const rep = await requestDelete(cfg!, group.map((c) => ({ pathname: c.pathname, url: c.url, size: c.size })), { confirm: doConfirm })
      for (const r of rep.results) {
        if (r.status === (doConfirm ? 'deleted' : 'would-delete')) {
          n++
          if (doConfirm) toLog.push({ path: r.pathname, size: sizeOf.get(r.pathname) ?? 0 })
        } else serverSkips.push(r.pathname + ' — ' + r.status + (r.reason ? ': ' + r.reason : ''))
      }
      console.log('  sunucu ' + (doConfirm ? 'sildi' : 'dry-run') + ': ' + n + '/' + gate.ok.length)
      if (doConfirm) await sleep(1000)
    }
    return n
  }

  if (!confirm) {
    for (const c of gate.ok.slice(0, 20)) console.log('  [dry-run] ' + c.pathname + '  ' + formatBytes(c.size))
    if (cfg && gate.ok.length) {
      const n = await remoteBatches(false)
      console.log('Sunucu yeniden doğrulaması: ' + n + ' silinebilir, ' + serverSkips.length + ' atlanacak')
      for (const x of serverSkips.slice(0, 15)) console.log('  sunucu atladı: ' + x)
    }
    console.log('\nDRY-RUN: hiçbir şey silinmedi. Gerçekten silmek için aynı komuta --confirm ekleyin.')
    return
  }
  if (!gate.ok.length) {
    console.log('Silinecek bir şey yok.')
    return
  }

  await mkdir('blob-r2-out', { recursive: true })
  let deleted = 0
  if (cfg) {
    deleted = await remoteBatches(true)
    if (toLog.length) await appendFile(logPath, toLog.map((x) => new Date().toISOString() + ';' + x.path + ';' + x.size).join('\n') + '\n', 'utf8')
    for (const x of serverSkips.slice(0, 15)) console.log('  sunucu atladı: ' + x)
  } else {
    for (const group of chunk(gate.ok, batch)) {
      await del(group.map((c) => c.url), { token })
      deleted += group.length
      await appendFile(logPath, group.map((c) => new Date().toISOString() + ';' + c.pathname + ';' + c.size).join('\n') + '\n', 'utf8')
      console.log('  silindi: ' + deleted + '/' + gate.ok.length)
      await sleep(1000)
    }
  }
  const delBytes = toLog.length ? toLog.reduce((x, y) => x + y.size, 0) : bytes
  console.log('\nBitti: ' + deleted + ' blob silindi (' + formatBytes(delBytes) + '). Günlük: ' + logPath)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
