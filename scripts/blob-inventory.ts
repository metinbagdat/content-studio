/**
 * READ-ONLY inventory: every Vercel Blob object joined with every DB reference.
 * Needs NO R2 settings.
 *
 *   npm run blob:inventory
 *   npm run blob:inventory -- --db-env-file=.env.prod.pull
 *
 * Needs: BLOB_READ_WRITE_TOKEN (from .env) and a PROD DATABASE_URL (the blobs belong to production).
 * Changes nothing in Blob or the DB. Cost: 1 Advanced Operation per 1000 blobs (≈2 list calls),
 * plus a few regexp queries inside Postgres (only matches are returned → tiny Supabase egress).
 * Output (blob-r2-out/): blob-inventory.csv, blob-inventory-summary.txt
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { formatBytes, type MediaRow } from '../lib/blobMigration/classify'
import { toCsv } from '../lib/blobMigration/csv'
import { dbFingerprint, isLocalDb, parseEnvFile } from '../lib/blobMigration/envFile'
import { collectInventory } from '../lib/blobMigration/inventory'
import type { RawQuery } from '../lib/blobMigration/dbScan'

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='))
  return hit ? hit.slice(name.length + 3) : fallback
}
const flag = (n: string) => process.argv.includes('--' + n)

async function main() {
  const outDir = arg('out', 'blob-r2-out')!
  const minAgeHours = Math.max(0, Number(arg('min-age-hours', '48')))
  const delimiter = arg('csv-delimiter', ';')!
  const wpUrl = arg('wp-url', 'https://wp.egitim.today')!

  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (!token || /SENSITIVE/i.test(token)) throw new Error('BLOB_READ_WRITE_TOKEN gerekli (.env içinde gerçek değer; [SENSITIVE] olmamalı).')

  // Optional: take DATABASE_URL/DIRECT_URL only from another env file (e.g. .env.prod.pull); never its BLOB token.
  const dbEnvFile = arg('db-env-file')
  if (dbEnvFile) {
    const env = parseEnvFile(await readFile(dbEnvFile, 'utf8'))
    for (const k of ['DATABASE_URL', 'DIRECT_URL']) {
      if (env[k] && !/SENSITIVE/i.test(env[k])) process.env[k] = env[k]
    }
  }
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl || /SENSITIVE/i.test(dbUrl)) throw new Error('DATABASE_URL yok / [SENSITIVE]. --db-env-file=.env.prod.pull kullanın.')
  console.log('DB (yalnız host/db): ' + dbFingerprint(dbUrl))
  if (isLocalDb(dbUrl) && !flag('allow-local-db')) {
    throw new Error('DATABASE_URL yerel Docker gibi görünüyor. Blob mağazası PROD’a ait; prod DB ile çalıştırın (veya bilerek --allow-local-db).')
  }
  // Read-only one-shot against hosted Supabase: same allowlist the other prod drains set themselves.
  process.env.CS_ALLOW_SUPABASE_WORKER ??= '1'

  const { prisma } = await import('../lib/prisma')
  try {
    const q: RawQuery = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params) as never
    const inv = await collectInventory({
      token,
      q,
      minAgeHours,
      wpUrl: flag('no-wp') ? null : wpUrl,
      log: (m) => console.log(m),
      onColumn: (c, n) => {
        if (n) console.log('   ' + c.table + '.' + c.column + ': ' + n + ' eşleşme')
      },
      loadMedia: async () => {
        const raw = await prisma.mediaFile.findMany({
          select: { id: true, mediaType: true, fileUrl: true, thumbnailUrl: true, processingStatus: true },
        })
        return raw.map((m) => ({ ...m, mediaType: String(m.mediaType), processingStatus: String(m.processingStatus) })) as MediaRow[]
      },
    })
    const { rows, summary: sum, columns, wpNote } = inv
    console.log('   taranan kolon sayısı: ' + columns.length + ' (' + new Set(columns.map((c) => c.table)).size + ' tablo)')

    await mkdir(outDir, { recursive: true })
    const csv = toCsv(
      ['pathname', 'url', 'size', 'prefix', 'uploadedAt', 'classification', 'reasons', 'refs', 'sil'],
      [...rows]
        .sort((a, b) => a.classification.localeCompare(b.classification) || b.size - a.size)
        .map((r) => [
          r.pathname,
          r.url,
          r.size,
          r.prefix,
          r.uploadedAt,
          r.classification,
          r.reasons.join(' | '),
          r.refs.slice(0, 3).map((x) => x.table + '.' + x.column + '#' + x.rowId).join(' | '),
          '',
        ]),
      delimiter,
    )
    const csvPath = path.join(outDir, 'blob-inventory.csv')
    await writeFile(csvPath, csv, 'utf8')

    const lines: string[] = []
    lines.push('Blob envanteri — ' + new Date().toISOString())
    lines.push('DB: ' + dbFingerprint(dbUrl))
    lines.push('Toplam: ' + sum.total.count + ' blob, ' + formatBytes(sum.total.bytes) + ' (' + sum.total.bytes + ' bayt)')
    lines.push('Sınıf: referenced=' + sum.byClass.referenced.count + ' (' + formatBytes(sum.byClass.referenced.bytes) + ')  orphan=' + sum.byClass.orphan.count + ' (' + formatBytes(sum.byClass.orphan.bytes) + ')  belirsiz=' + sum.byClass.belirsiz.count + ' (' + formatBytes(sum.byClass.belirsiz.bytes) + ')')
    lines.push('')
    lines.push('Önek bazında:')
    for (const [p, v] of Object.entries(sum.byPrefix)) {
      lines.push('  ' + p.padEnd(8) + ' toplam ' + v.total.count + ' / ' + formatBytes(v.total.bytes) + ' | referenced ' + v.referenced.count + ' / ' + formatBytes(v.referenced.bytes) + ' | orphan ' + v.orphan.count + ' / ' + formatBytes(v.orphan.bytes) + ' | belirsiz ' + v.belirsiz.count + ' / ' + formatBytes(v.belirsiz.bytes))
    }
    lines.push('')
    lines.push('En büyük 20 orphan:')
    for (const o of sum.largestOrphans) lines.push('  ' + formatBytes(o.size).padStart(10) + '  ' + o.pathname + '  (' + o.uploadedAt.slice(0, 10) + ')')
    lines.push('')
    lines.push('Taranan kolonlar: ' + [...new Set(columns.map((c) => c.table + '.' + c.column))].join(', '))
    lines.push(wpNote)
    lines.push('Not: min-age=' + minAgeHours + ' saat; MediaFile satırı olan veya uuid’i DB’de geçen blob “belirsiz” sayılır, asla orphan değil.')
    const summaryPath = path.join(outDir, 'blob-inventory-summary.txt')
    await writeFile(summaryPath, lines.join('\n') + '\n', 'utf8')
    console.log('\n' + lines.join('\n'))
    console.log('\nCSV: ' + csvPath + '\nÖzet: ' + summaryPath)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
