/**
 * COPY-ONLY local backup of every Vercel Blob object to a folder (same key paths). Never changes Blob.
 * Needs only BLOB_READ_WRITE_TOKEN — no R2, no DB. If the token is absent/[SENSITIVE] (Vercel sensitive env), the blob
 * LIST comes from the deployed app (GET /api/admin/blob-inventory; needs ADMIN_API_KEY, optional CONTENT_STUDIO_URL) and
 * files are downloaded from their public URLs (no token). Force with --remote.
 *
 *   npm run blob:local-backup -- --dir=I:\blob-backup --dry-run
 *   npm run blob:local-backup -- --dir=I:\blob-backup
 *   npm run blob:local-backup -- --dir=I:\blob-backup --verify-only
 *   options: --concurrency=3 (1-8), --limit=N (first N blobs, trial)
 *
 * Idempotent: a file with the same key and the same size is skipped; a different size is downloaded again.
 * Files are written as *.part and renamed when complete. At the end the folder is re-scanned and count + bytes
 * must equal the Blob list. Writes _backup-summary.txt and _backup-manifest.csv into the folder (and a copy of the
 * summary under blob-r2-out/).
 * Cost: 1 list call per 1000 blobs + one download per copied object (Blob Data Transfer ≈ 0.9 GB for a full first run,
 * of the 10 GB Hobby allowance).
 */
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { list } from '@vercel/blob'
import { formatBytes } from '../lib/blobMigration/classify'
import { listAllBlobs } from '../lib/blobMigration/blobList'
import { planCopy, verifyBackup } from '../lib/blobMigration/copyPlan'
import { toCsv } from '../lib/blobMigration/csv'
import { ensureParentDir, localPathForKey, scanLocalDir } from '../lib/blobMigration/localBackup'
import { fetchAllPages, remoteConfigFromEnv, shouldUseRemote } from '../lib/blobMigration/adminClient'

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='))
  return hit ? hit.slice(name.length + 3) : fallback
}
const flag = (n: string) => process.argv.includes('--' + n)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function retry<T>(label: string, fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn()
    } catch (e) {
      last = e
      if (i < tries) await sleep(1000 * i * i)
    }
  }
  throw new Error(label + ': ' + (last instanceof Error ? last.message : String(last)))
}

async function main() {
  const dirArg = arg('dir') ?? process.env.BLOB_BACKUP_DIR
  if (!dirArg) throw new Error('--dir=<yedek klasörü> gerekli (örn. --dir=I:\\blob-backup)')
  const dir = path.resolve(dirArg)
  const outDir = arg('out', 'blob-r2-out')!
  const concurrency = Math.max(1, Math.min(8, Number(arg('concurrency', '3')) || 3))
  const limit = Number(arg('limit', '0')) || 0
  const dry = flag('dry-run')

  console.log('Yedek klasörü: ' + dir)
  console.log('1/4 Blob listesi (salt-okunur)…')
  let listed: { blobs: { pathname: string; url: string; size: number; uploadedAt: string }[]; listCalls: number }
  if (shouldUseRemote(process.env, flag('remote'))) {
    // token absent/[SENSITIVE]: the list comes from the deployed app; downloads use the public blob URLs (no token needed)
    const cfg = remoteConfigFromEnv(process.env)
    console.log('   SUNUCU modu: ' + cfg.baseUrl)
    const got = await fetchAllPages(cfg, { classify: false, onPage: (_p, n) => console.log('   sayfa ' + n) })
    listed = { blobs: got.rows as never, listCalls: got.pages }
  } else {
    listed = await listAllBlobs(process.env.BLOB_READ_WRITE_TOKEN!.trim(), list as never)
  }
  const blobs = limit ? listed.blobs.slice(0, limit) : listed.blobs
  console.log('   ' + blobs.length + ' blob, ' + formatBytes(blobs.reduce((a, b) => a + b.size, 0)) + ', list çağrısı=' + listed.listCalls)
  for (const b of blobs) localPathForKey(dir, b.pathname) // fail early on any unsafe key

  console.log('2/4 Klasördeki mevcut dosyalar…')
  const existing = await scanLocalDir(dir)
  const plan = planCopy(blobs.map((b) => ({ pathname: b.pathname, size: b.size })), existing)
  const copyBytes = plan.toCopy.reduce((a, b) => a + b.size, 0)
  console.log('   var=' + existing.length + ' → atlanacak=' + plan.skipped.length + ', indirilecek=' + plan.toCopy.length + ' (' + formatBytes(copyBytes) + ' Blob veri aktarımı), boyut farkı=' + plan.toCopy.filter((p) => p.reason === 'size-mismatch').length)

  const failures: { key: string; error: string }[] = []
  if (!dry && !flag('verify-only') && plan.toCopy.length) {
    console.log('3/4 İndirme (concurrency=' + concurrency + ')…')
    await mkdir(dir, { recursive: true })
    const byKey = new Map(blobs.map((b) => [b.pathname, b]))
    const queue = [...plan.toCopy]
    let done = 0
    let bytes = 0
    const worker = async () => {
      for (;;) {
        const item = queue.shift()
        if (!item) return
        const b = byKey.get(item.pathname)!
        const target = localPathForKey(dir, b.pathname)
        const tmp = target + '.part'
        try {
          await retry('indir ' + b.pathname, async () => {
            await ensureParentDir(target)
            const res = await fetch(b.url)
            if (!res.ok || !res.body) throw new Error('HTTP ' + res.status)
            await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp))
            const got = (await stat(tmp)).size
            if (got !== b.size) throw new Error('boyut ' + got + ' ≠ ' + b.size)
            await rename(tmp, target)
          })
          bytes += b.size
        } catch (e) {
          await rm(tmp, { force: true })
          failures.push({ key: b.pathname, error: e instanceof Error ? e.message : String(e) })
        }
        done++
        if (done % 25 === 0 || done === plan.toCopy.length) console.log('   ' + done + '/' + plan.toCopy.length + ' (' + formatBytes(bytes) + ')')
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker))
  } else console.log('3/4 İndirme atlandı (' + (dry ? '--dry-run' : flag('verify-only') ? '--verify-only' : 'indirilecek dosya yok') + ')')

  console.log('4/4 Doğrulama (klasör yeniden taranıyor)…')
  const after = dry ? existing : await scanLocalDir(dir)
  const v = verifyBackup(blobs.map((b) => ({ pathname: b.pathname, size: b.size })), after)
  const lines = [
    'Yerel yedek özeti — ' + new Date().toISOString() + (dry ? ' (DRY-RUN)' : ''),
    'Klasör: ' + dir,
    'Blob  : ' + v.blobCount + ' nesne, ' + v.blobBytes + ' bayt (' + formatBytes(v.blobBytes) + ')',
    'Yerel : ' + v.r2MatchCount + ' dosya eşleşti, ' + v.r2MatchBytes + ' bayt (' + formatBytes(v.r2MatchBytes) + ')',
    'Eksik=' + v.missing.length + '  Boyut farkı=' + v.sizeMismatch.length + '  Klasörde fazladan=' + v.extra + '  İndirme hatası=' + failures.length,
    'SONUÇ: ' + (dry ? 'DRY-RUN (hiçbir şey indirilmedi)' : v.ok && !failures.length ? 'TAMAM — yedek eksiksiz' : 'EKSİK VAR — komutu yeniden çalıştırın'),
  ]
  for (const f of failures.slice(0, 10)) lines.push('  hata: ' + f.key + ' — ' + f.error)
  for (const k of v.missing.slice(0, 10)) lines.push('  eksik: ' + k)
  const summary = lines.join('\n') + '\n'
  console.log('\n' + summary)
  if (!dry) {
    const manifest = toCsv(
      ['pathname', 'size', 'local_status'],
      blobs.map((b) => [b.pathname, b.size, v.missing.includes(b.pathname) ? 'missing' : v.sizeMismatch.some((m) => m.key === b.pathname) ? 'size-mismatch' : 'ok']),
    )
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, '_backup-summary.txt'), summary, 'utf8')
    await writeFile(path.join(dir, '_backup-manifest.csv'), manifest, 'utf8')
  }
  await mkdir(outDir, { recursive: true })
  await writeFile(path.join(outDir, 'local-backup-summary.txt'), summary, 'utf8')
  if (!dry && (!v.ok || failures.length)) process.exit(2)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
