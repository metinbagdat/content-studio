/**
 * READ-ONLY inventory: every Vercel Blob object joined with every DB reference.
 * Needs NO R2 settings.
 *
 *   npm run blob:inventory                               # token in .env + prod DATABASE_URL (local mode)
 *   npm run blob:inventory -- --db-env-file=.env.prod.pull
 *   npm run blob:inventory                               # token absent/[SENSITIVE] → automatic SERVER mode (see below)
 *   npm run blob:inventory -- --remote                   # force server mode
 *
 * SERVER mode: the Vercel token / prod DB url are "sensitive" and cannot be pulled, so the deployed app does the
 * Blob listing + DB scan (GET /api/admin/blob-inventory, one page per call; this script loops). Needs only the admin
 * key (ADMIN_API_KEY in .env, or CONTENT_STUDIO_ADMIN_API_KEY) and optional CONTENT_STUDIO_URL
 * (default https://studio.egitim.today). WordPress is scanned from here (public REST) and demotes orphans.
 * Changes nothing in Blob or the DB. Output (blob-r2-out/): blob-inventory.csv, blob-inventory-summary.txt
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { summarize, type ClassifiedBlob, type MediaRow } from '../lib/blobMigration/classify'
import { applyExternalRefs, fetchAllPages, remoteConfigFromEnv, shouldUseRemote } from '../lib/blobMigration/adminClient'
import { dbFingerprint, isLocalDb, parseEnvFile } from '../lib/blobMigration/envFile'
import { collectInventory } from '../lib/blobMigration/inventory'
import { buildInventoryCsv, buildInventorySummary } from '../lib/blobMigration/inventoryReport'
import { scanWordPress } from '../lib/blobMigration/wpScan'
import type { RawQuery } from '../lib/blobMigration/dbScan'

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith('--' + name + '='))
  return hit ? hit.slice(name.length + 3) : fallback
}
const flag = (n: string) => process.argv.includes('--' + n)

async function writeOutputs(outDir: string, csv: string, summary: string) {
  await mkdir(outDir, { recursive: true })
  const csvPath = path.join(outDir, 'blob-inventory.csv')
  const summaryPath = path.join(outDir, 'blob-inventory-summary.txt')
  await writeFile(csvPath, csv, 'utf8')
  await writeFile(summaryPath, summary, 'utf8')
  console.log('\n' + summary)
  console.log('CSV: ' + csvPath + '\nÖzet: ' + summaryPath)
}

async function runRemote(outDir: string, minAgeHours: number, delimiter: string, wpUrl: string) {
  const cfg = remoteConfigFromEnv(process.env)
  console.log('SUNUCU modu: ' + cfg.baseUrl + ' (token/DB yerelde gerekmez)')
  console.log('1/3 Sunucuda liste + DB taraması (sayfa sayfa)…')
  const got = await fetchAllPages(cfg, {
    classify: true,
    onPage: (p, n) => console.log('   sayfa ' + n + ': ' + p.count + ' blob' + (p.nextCursor ? ' (devam)' : ' (son)')),
  })
  let rows = got.rows as ClassifiedBlob[]
  console.log('   toplam ' + rows.length + ' blob, ' + got.pages + ' sayfa (= ' + got.pages + ' Advanced Operation), ' + got.columnsScanned + ' kolon tarandı')
  let wpNote = 'WordPress taraması yapılmadı (--no-wp)'
  if (!flag('no-wp')) {
    console.log('2/3 WordPress (yalnız yayınlanmış içerik) ' + wpUrl + ' …')
    const wp = await scanWordPress(wpUrl)
    rows = applyExternalRefs(rows, wp.refs, { failed: !wp.ok, now: Date.now(), minAgeHours })
    wpNote = wp.ok
      ? 'WordPress tarandı: ' + JSON.stringify(wp.scanned) + ' (taslak/özel yazılar taranamaz)'
      : 'WordPress taraması BAŞARISIZ (' + wp.error + ') → sahipsiz adaylar belirsiz sayıldı'
    console.log('   ' + wpNote)
  }
  console.log('3/3 Çıktı yazılıyor…')
  const summary = buildInventorySummary({
    summary: summarize(rows),
    columns: [],
    wpNote: wpNote + ' · sunucu ' + got.columnsScanned + ' DB kolonu taradı',
    minAgeHours,
    source: 'sunucu rotası ' + cfg.baseUrl,
  })
  await writeOutputs(outDir, buildInventoryCsv(rows, delimiter), summary)
}

async function runLocal(outDir: string, minAgeHours: number, delimiter: string, wpUrl: string) {
  const token = process.env.BLOB_READ_WRITE_TOKEN!.trim()
  const dbEnvFile = arg('db-env-file')
  if (dbEnvFile) {
    const env = parseEnvFile(await readFile(dbEnvFile, 'utf8'))
    for (const k of ['DATABASE_URL', 'DIRECT_URL']) {
      if (env[k] && !/SENSITIVE/i.test(env[k])) process.env[k] = env[k]
    }
  }
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl || /SENSITIVE/i.test(dbUrl)) throw new Error('DATABASE_URL yok / [SENSITIVE]. --db-env-file=.env.prod.pull kullanın veya sunucu modunu (--remote) seçin.')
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
    console.log('   taranan kolon sayısı: ' + inv.columns.length + ' (' + new Set(inv.columns.map((c) => c.table)).size + ' tablo)')
    const summary = buildInventorySummary({
      summary: inv.summary,
      columns: inv.columns,
      wpNote: inv.wpNote,
      minAgeHours,
      source: 'yerel token + DB ' + dbFingerprint(dbUrl),
    })
    await writeOutputs(outDir, buildInventoryCsv(inv.rows, delimiter), summary)
  } finally {
    await prisma.$disconnect()
  }
}

async function main() {
  const outDir = arg('out', 'blob-r2-out')!
  const minAgeHours = Math.max(0, Number(arg('min-age-hours', '48')))
  const delimiter = arg('csv-delimiter', ';')!
  const wpUrl = arg('wp-url', 'https://wp.egitim.today')!
  if (shouldUseRemote(process.env, flag('remote'))) await runRemote(outDir, minAgeHours, delimiter, wpUrl)
  else await runLocal(outDir, minAgeHours, delimiter, wpUrl)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
