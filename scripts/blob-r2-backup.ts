/**
 * COPY-ONLY backup of every Vercel Blob object to Cloudflare R2 (same keys). Never changes Blob.
 *
 *   npm run blob:r2-backup -- --dry-run          # plan only: no download, no upload
 *   npm run blob:r2-backup                        # copy missing / size-mismatched objects
 *   npm run blob:r2-backup -- --verify-only       # only compare counts + bytes
 *   options: --concurrency=3 (default 3), --limit=N (first N blobs, for a trial), --out=blob-r2-out
 *
 * Needs: BLOB_READ_WRITE_TOKEN, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 * (optional R2_JURISDICTION=eu|fedramp|us). Idempotent: same key + same size in R2 → skipped.
 * Cost on Blob: 1 list call per 1000 blobs + one download per copied object (Blob Data Transfer,
 * ≈0.9 GB of the 10 GB Hobby allowance for a full first run).
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { list } from '@vercel/blob'
import { formatBytes } from '../lib/blobMigration/classify'
import { listAllBlobs } from '../lib/blobMigration/blobList'
import { planCopy, verifyBackup } from '../lib/blobMigration/copyPlan'
import { toCsv } from '../lib/blobMigration/csv'
import { contentTypeForKey, R2Client, r2ConfigFromEnv } from '../lib/blobMigration/r2'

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
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (!token || /SENSITIVE/i.test(token)) throw new Error('BLOB_READ_WRITE_TOKEN gerekli (.env içinde gerçek değer).')
  const r2 = new R2Client(r2ConfigFromEnv())
  const outDir = arg('out', 'blob-r2-out')!
  const concurrency = Math.max(1, Math.min(8, Number(arg('concurrency', '3')) || 3))
  const limit = Number(arg('limit', '0')) || 0
  const dry = flag('dry-run')

  console.log('1/4 Blob listesi (salt-okunur)…')
  const listed = await listAllBlobs(token, list as never)
  const blobs = limit ? listed.blobs.slice(0, limit) : listed.blobs
  const blobBytes = blobs.reduce((a, b) => a + b.size, 0)
  console.log('   ' + blobs.length + ' blob, ' + formatBytes(blobBytes) + ', list çağrısı=' + listed.listCalls)

  console.log('2/4 R2 mevcut nesneler…')
  const existing = await r2.listAll()
  const plan = planCopy(blobs.map((b) => ({ pathname: b.pathname, size: b.size })), existing)
  const copyBytes = plan.toCopy.reduce((a, b) => a + b.size, 0)
  console.log('   R2’de ' + existing.length + ' nesne var → atlanacak=' + plan.skipped.length + ', kopyalanacak=' + plan.toCopy.length + ' (' + formatBytes(copyBytes) + ' Blob veri aktarımı), boyut farkı=' + plan.toCopy.filter((p) => p.reason === 'size-mismatch').length)

  const failures: { key: string; error: string }[] = []
  if (!dry && !flag('verify-only') && plan.toCopy.length) {
    console.log('3/4 Kopyalama (concurrency=' + concurrency + ')…')
    const byKey = new Map(blobs.map((b) => [b.pathname, b]))
    const queue = [...plan.toCopy]
    let done = 0
    let copiedBytes = 0
    const worker = async () => {
      for (;;) {
        const item = queue.shift()
        if (!item) return
        const b = byKey.get(item.pathname)!
        try {
          const buf = await retry('indir ' + b.pathname, async () => {
            const res = await fetch(b.url)
            if (!res.ok) throw new Error('HTTP ' + res.status)
            const ab = new Uint8Array(await res.arrayBuffer())
            if (ab.byteLength !== b.size) throw new Error('boyut ' + ab.byteLength + ' ≠ ' + b.size)
            return ab
          })
          await retry('R2 put ' + b.pathname, () => r2.put(b.pathname, buf, contentTypeForKey(b.pathname)))
          copiedBytes += b.size
        } catch (e) {
          failures.push({ key: b.pathname, error: e instanceof Error ? e.message : String(e) })
        }
        done++
        if (done % 25 === 0 || done === plan.toCopy.length) console.log('   ' + done + '/' + plan.toCopy.length + ' (' + formatBytes(copiedBytes) + ')')
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker))
  } else console.log('3/4 Kopyalama atlandı (' + (dry ? '--dry-run' : flag('verify-only') ? '--verify-only' : 'kopyalanacak nesne yok') + ')')

  console.log('4/4 Doğrulama (R2 yeniden listeleniyor)…')
  const after = dry ? existing : await r2.listAll()
  const v = verifyBackup(blobs.map((b) => ({ pathname: b.pathname, size: b.size })), after)

  await mkdir(outDir, { recursive: true })
  const manifest = toCsv(
    ['pathname', 'size', 'r2_status'],
    blobs.map((b) => [b.pathname, b.size, v.missing.includes(b.pathname) ? 'missing' : v.sizeMismatch.some((m) => m.key === b.pathname) ? 'size-mismatch' : 'ok']),
  )
  await writeFile(path.join(outDir, 'r2-backup-manifest.csv'), manifest, 'utf8')

  const lines = [
    'R2 yedek özeti — ' + new Date().toISOString() + (dry ? ' (DRY-RUN)' : ''),
    'Blob : ' + v.blobCount + ' nesne, ' + v.blobBytes + ' bayt (' + formatBytes(v.blobBytes) + ')',
    'R2   : ' + v.r2MatchCount + ' nesne eşleşti, ' + v.r2MatchBytes + ' bayt (' + formatBytes(v.r2MatchBytes) + ')',
    'Eksik=' + v.missing.length + '  Boyut farkı=' + v.sizeMismatch.length + '  R2’de fazladan=' + v.extra + '  Kopyalama hatası=' + failures.length,
    'R2 işlemleri: Class A=' + r2.classA + ' (ücretsiz katman 1M/ay), Class B=' + r2.classB + ' (10M/ay)',
    'SONUÇ: ' + (dry ? 'DRY-RUN (hiçbir şey kopyalanmadı)' : v.ok && !failures.length ? 'TAMAM — yedek eksiksiz' : 'EKSİK VAR — komutu yeniden çalıştırın'),
  ]
  for (const f of failures.slice(0, 10)) lines.push('  hata: ' + f.key + ' — ' + f.error)
  for (const k of v.missing.slice(0, 10)) lines.push('  eksik: ' + k)
  await writeFile(path.join(outDir, 'r2-backup-summary.txt'), lines.join('\n') + '\n', 'utf8')
  console.log('\n' + lines.join('\n'))
  if (!dry && (!v.ok || failures.length)) process.exit(2)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
