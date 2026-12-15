/**
 * Local one-shot: generate missing podcast MP3s for prod (APPROVED / IN_REVIEW / PUBLISHED
 * PODCAST_SCRIPT with no COMPLETED audio). Vercel often fails these (timeout / no ffmpeg).
 *
 * Prefer the wrapper — it checks ffmpeg and keeps CS_ALLOW in the child process only:
 *   npm run ops:daily -- audio
 *   npm run ops:daily -- audio -- --limit=5
 *   npm run ops:daily -- audio -- --dry-run
 *
 * Direct (needs .env.prod.pull via `npx vercel env pull .env.prod.pull --environment=production`):
 *   node --env-file=.env.prod.pull --import tsx scripts/prod-audio-drain.ts --limit=3
 *
 * Requires CS_ALLOW_SUPABASE_WORKER=1 (set below). Safe to re-run: only rows with no COMPLETED audio.
 */
process.env.CS_ALLOW_SUPABASE_WORKER = '1'
// Local drain: static RW token must win over store OIDC (dev env often not linked).
if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
  delete process.env.BLOB_STORE_ID
  delete process.env.VERCEL_OIDC_TOKEN
}

// Bulk Blob uploader: BLOB_UPLOADS_PAUSED=1 exits here (see docs/blob-r2-migration.md). Keep this import first.
import '../lib/media/blobUploadsPausedExit'
import { prisma } from '../lib/prisma'
import { generatePodcastAudio } from '../lib/media/generatePodcast'
import { clearReviewFault } from '../lib/review/fault'
import { blockingPodcastFindings } from '../lib/quality/podcastLint'
import { resolvePodcastGate } from '../lib/quality/podcastCalibration'

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

async function main() {
  const limit = Math.max(1, Number(arg('limit', '20')) || 20)
  const dryRun = process.argv.includes('--dry-run')

  if (!process.env.DATABASE_URL || /localhost:5434/.test(process.env.DATABASE_URL)) {
    throw new Error('Use prod DATABASE_URL (.env.prod.pull). Refusing localhost Docker for this drain.')
  }

  const rows = await prisma.derivedContent.findMany({
    where: {
      contentType: 'PODCAST_SCRIPT',
      status: { in: ['APPROVED', 'IN_REVIEW', 'PUBLISHED'] },
    },
    select: {
      id: true,
      title: true,
      status: true,
      content: true,
      metadata: true,
      mediaFiles: {
        where: { mediaType: 'AUDIO' },
        select: { processingStatus: true },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 300,
  })

  // Missing audio, or audio made from an older script (metadata.needsReVoice from triage --regenerate).
  const needsVoice = (r: (typeof rows)[number]) =>
    (r.metadata as Record<string, unknown> | null)?.needsReVoice === true
  const missing = rows.filter(
    (r) => !r.mediaFiles.some((m) => m.processingStatus === 'COMPLETED') || needsVoice(r),
  )
  // Quality gate: don't voice stubs / non-JSON scripts (see lib/quality/podcastLint.ts).
  const gate = await resolvePodcastGate()
  const pending = missing.filter((r) => blockingPodcastFindings(r.content, { minSeconds: gate.value }).length === 0)
  const skipped = missing.length - pending.length
  const batch = pending.slice(0, limit)
  console.log(
    `podcast scripts=${rows.length} audioMissing=${missing.length} kaliteKapisiAtlanan=${skipped} (min ${gate.value} sn) willProcess=${dryRun ? 0 : batch.length}`,
  )
  if (skipped > 0) console.log('  → kısa/geçersiz olanları görmek için: npm run ops:daily -- health')

  if (dryRun) {
    for (const r of batch) console.log(`  - ${r.id.slice(0, 8)}… [${r.status}] ${r.title.slice(0, 60)}`)
    return
  }

  let ok = 0
  let fail = 0
  for (const row of batch) {
    console.log(`[${ok + fail + 1}/${batch.length}] ${row.id.slice(0, 8)}… ${row.title.slice(0, 50)}`)
    try {
      // force: no COMPLETED audio exists for these rows, so a fresh render is always right
      // (also retries rows stuck on a FAILED media record).
      const result = await generatePodcastAudio(row.id, { force: true })
      await clearReviewFault(row.id)
      if (needsVoice(row)) {
        const meta = { ...((row.metadata as Record<string, unknown>) ?? {}) }
        delete meta.needsReVoice
        await prisma.derivedContent.update({ where: { id: row.id }, data: { metadata: meta as never } })
      }
      console.log(`  ok ${result.durationSec ?? '?'}s jingles=${result.hasJingles ?? false}`)
      ok += 1
    } catch (err) {
      fail += 1
      console.error('  FAIL', err instanceof Error ? err.message : String(err))
    }
  }
  console.log(JSON.stringify({ ok, fail, remainingHint: pending.length - ok }))
  if (fail > 0) process.exitCode = 1
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
    // Idle TTS/Blob sockets can keep the event loop alive after the summary line, which would make
    // `ops:daily drain` wait forever on this step. Work is done — exit explicitly.
    process.exit(process.exitCode ?? 0)
  })
