/**
 * Podcast health report + cleanup + regenerate queue (prod DB).
 *
 *   (default)            read-only report
 *   --apply              IN_REVIEW below gate → Arı; duplicate IN_REVIEW copies → REJECTED
 *   --regenerate         one LLM batch (--limit=N, default 3). Groq preferred (no OpenAI required).
 *   --queue              auto loop: regenerate → re-voice passers → on Groq TPD wait & continue
 *                        until the eligible queue is empty or --max-hours=N (default 12).
 *
 * Soft source floor for repair: 500 chars. Skips Reels briefs and rows with regenerateAttempts≥3.
 */
if (!process.env.CS_ALLOW_SUPABASE_WORKER) {
  process.env.CS_ALLOW_SUPABASE_WORKER = '1'
}

import { prisma } from '../lib/prisma'
import { auditPodcast, findDuplicateGroups, summarizeAudit, type AuditRow } from '../lib/quality/podcastAudit'
import { resolvePodcastGate } from '../lib/quality/podcastCalibration'
import { podcastSourceEligibilityForRepair } from '../lib/quality/inputEligibility'
import { markReviewFault, clearReviewFault } from '../lib/review/fault'
import { generateTransform } from '../lib/ai/transform'
import { stampDraftQuality } from '../lib/quality/qualityStamp'
import { splitArticleForEpisodes } from '../lib/media/podcastEpisodes'
import { generatePodcastAudio } from '../lib/media/generatePodcast'
import { isGroqDailyLimit, isGroqRateLimit, parseGroqRetryMs } from '../lib/quality/groqRetry'
import { collectInventory, healthLines } from '../lib/blobMigration/inventory'
import type { RawQuery } from '../lib/blobMigration/dbScan'
import type { MediaRow } from '../lib/blobMigration/classify'

const MAX_REGEN_ATTEMPTS = 3

/** Read-only Vercel Blob orphan count for the health report (2 list calls; skip with --no-blob). */
async function printBlobOrphanSummary(): Promise<void> {
  if (process.argv.includes('--no-blob')) return
  const token = process.env.BLOB_READ_WRITE_TOKEN?.trim()
  if (!token || /SENSITIVE/i.test(token)) {
    console.log('[blob] BLOB_READ_WRITE_TOKEN yok — sahipsiz blob sayımı atlandı')
    return
  }
  try {
    const q: RawQuery = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params) as never
    const inv = await collectInventory({
      token,
      q,
      wpUrl: null,
      loadMedia: async () => {
        const raw = await prisma.mediaFile.findMany({
          select: { id: true, mediaType: true, fileUrl: true, thumbnailUrl: true, processingStatus: true },
        })
        return raw.map((m) => ({ ...m, mediaType: String(m.mediaType), processingStatus: String(m.processingStatus) })) as MediaRow[]
      },
    })
    for (const line of healthLines(inv)) console.log(line)
  } catch (e) {
    console.log('[blob] sahipsiz blob sayımı başarısız: ' + (e instanceof Error ? e.message : String(e)).slice(0, 160))
  }
}

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

type Row = Awaited<ReturnType<typeof loadRows>>[number]

async function loadRows() {
  return prisma.derivedContent.findMany({
    where: { contentType: 'PODCAST_SCRIPT' },
    select: {
      id: true,
      title: true,
      content: true,
      status: true,
      sourceId: true,
      createdAt: true,
      metadata: true,
      source: { select: { title: true, content: true } },
      mediaFiles: { where: { mediaType: 'AUDIO', processingStatus: 'COMPLETED' }, select: { id: true } },
      _count: { select: { socialPosts: true } },
    },
    orderBy: { createdAt: 'asc' },
  })
}

function pickCandidates(
  rows: Row[],
  failingIds: Set<string>,
  dupIds: Set<string>,
  limit: number,
  opts: { logSkips?: boolean } = {},
) {
  const logSkips = opts.logSkips !== false
  const ordered = rows
    .filter((r) => failingIds.has(r.id) && !dupIds.has(r.id))
    .sort(
      (a, b) =>
        b._count.socialPosts - a._count.socialPosts ||
        Number(b.status === 'PUBLISHED') - Number(a.status === 'PUBLISHED') ||
        b.mediaFiles.length - a.mediaFiles.length,
    )

  const candidates: Row[] = []
  let skipped = 0
  for (const r of ordered) {
    if (candidates.length >= limit) break
    const meta = asObj(r.metadata)
    const attempts = Number(meta.regenerateAttempts) || 0
    if (attempts >= MAX_REGEN_ATTEMPTS) {
      skipped += 1
      if (logSkips) console.log(`  atla ${r.id.slice(0, 8)}… — regenerateAttempts=${attempts} (üst sınır ${MAX_REGEN_ATTEMPTS})`)
      continue
    }
    const e = podcastSourceEligibilityForRepair(r.source?.content ?? '')
    if (!e.ok) {
      skipped += 1
      if (logSkips) console.log(`  atla ${r.id.slice(0, 8)}… — ${e.reason}`)
      continue
    }
    candidates.push(r)
  }
  return { candidates, skipped }
}

type BatchResult = {
  regenerated: number
  fail: number
  stillShort: number
  passedIds: string[]
  hitDailyLimit: boolean
  rateLimitMs: number | null
  eligibleLeftHint: number
}

async function regenerateBatch(opts: {
  rows: Row[]
  gateValue: number
  limit: number
  dupIds: Set<string>
  failingIds: Set<string>
}): Promise<BatchResult> {
  const { candidates, skipped } = pickCandidates(opts.rows, opts.failingIds, opts.dupIds, opts.limit)
  console.log(
    `[regenerate] ${candidates.length} satır (limit ${opts.limit}, atlandı ${skipped}, tekrar kopya ${opts.dupIds.size}) — LLM (Groq)`,
  )

  let regenerated = 0
  let fail = 0
  let stillShort = 0
  const passedIds: string[] = []
  let hitDailyLimit = false
  let rateLimitMs: number | null = null

  for (const r of candidates) {
    const meta = asObj(r.metadata)
    const total = Number(meta.episodeTotal) || 1
    const index = Number(meta.episodeIndex) || 1
    const chunks = total > 1 ? splitArticleForEpisodes(r.source!.content, total) : []
    const chunk = chunks.find((c) => c.index === index)
    const tag = `${r.id.slice(0, 8)}… [${r.status}] ${r.title.slice(0, 40)}`
    try {
      const out = await generateTransform('PODCAST_SCRIPT', r.source!.title, chunk?.body ?? r.source!.content, {
        episodeIndex: total > 1 ? index : undefined,
        episodeTotal: total > 1 ? total : undefined,
        episodeFocus: chunk?.heading,
        podcastMinSeconds: opts.gateValue,
      })
      const attempts = (Number(meta.regenerateAttempts) || 0) + 1
      const nextMeta: Record<string, unknown> = {
        ...meta,
        ...out.metadata,
        regeneratedAt: new Date().toISOString(),
        regeneratedFrom: 'llm',
        regenerateAttempts: attempts,
      }
      if (!nextMeta.previousContent) nextMeta.previousContent = r.content
      if (r.mediaFiles.length) nextMeta.needsReVoice = true
      delete nextMeta.scriptFallback
      const stamped = await stampDraftQuality({
        title: r.title,
        content: out.content,
        contentType: 'PODCAST_SCRIPT',
        metadata: nextMeta,
      })
      await prisma.derivedContent.update({
        where: { id: r.id },
        data: { content: out.content, metadata: stamped.metadata as never },
      })
      const after = auditPodcast({ ...(r as AuditRow), content: out.content }, opts.gateValue)
      if (after.bucket === 'ok') {
        await clearReviewFault(r.id)
        passedIds.push(r.id)
      } else {
        stillShort += 1
      }
      console.log(`  ${tag} → ${after.bucket} ~${after.seconds ?? '?'}sn skor=${stamped.report.score} deneme=${attempts}`)
      regenerated += 1
    } catch (err) {
      fail += 1
      const msg = err instanceof Error ? err.message : String(err)
      console.error('  FAIL', tag, msg)
      if (isGroqDailyLimit(msg)) {
        hitDailyLimit = true
        rateLimitMs = parseGroqRetryMs(msg, 30 * 60_000)
        console.error(`  … Groq TPD — kuyruk ${Math.round(rateLimitMs / 60_000)} dk bekleyecek`)
        break
      }
      if (isGroqRateLimit(msg)) {
        rateLimitMs = parseGroqRetryMs(msg, 65_000)
        console.log(`  … Groq TPM — ${Math.round(rateLimitMs / 1000)} sn bekleniyor`)
        await sleep(rateLimitMs)
      }
    }
    if (regenerated + fail < candidates.length && !hitDailyLimit) await sleep(15_000)
  }

  const eligibleLeftHint = Math.max(0, opts.failingIds.size - opts.dupIds.size - skipped - regenerated)
  console.log(JSON.stringify({ regenerated, fail, stillShort, skipped, passed: passedIds.length, hitDailyLimit }))
  return { regenerated, fail, stillShort, passedIds, hitDailyLimit, rateLimitMs, eligibleLeftHint }
}

async function revoicePassed(ids: string[]): Promise<{ ok: number; fail: number }> {
  if (!ids.length) return { ok: 0, fail: 0 }
  console.log(`[queue:audio] ${ids.length} satır yeniden seslendirilecek (Edge TTS, ücretsiz)`)
  let ok = 0
  let fail = 0
  for (const id of ids) {
    const row = await prisma.derivedContent.findUnique({
      where: { id },
      select: { id: true, title: true, metadata: true },
    })
    if (!row) continue
    console.log(`  [audio] ${id.slice(0, 8)}… ${row.title.slice(0, 45)}`)
    try {
      const result = await generatePodcastAudio(id, { force: true })
      await clearReviewFault(id)
      const meta = asObj(row.metadata)
      if (meta.needsReVoice) {
        delete meta.needsReVoice
        await prisma.derivedContent.update({ where: { id }, data: { metadata: meta as never } })
      }
      console.log(`    ok ${result.durationSec ?? '?'}s jingles=${result.hasJingles ?? false}`)
      ok += 1
    } catch (err) {
      fail += 1
      console.error('    FAIL', err instanceof Error ? err.message : String(err))
    }
  }
  return { ok, fail }
}

async function runQueue(opts: { limit: number; maxHours: number }) {
  const deadline = Date.now() + opts.maxHours * 3_600_000
  let round = 0
  let totalPassed = 0
  let totalVoiced = 0
  let emptyRounds = 0

  console.log(`[queue] başladı — parti=${opts.limit}, max ${opts.maxHours} saat, Groq bekleyerek devam (OpenAI yok)`)

  while (Date.now() < deadline) {
    round += 1
    const gate = await resolvePodcastGate({ fresh: true })
    const rows = await loadRows()
    const audits = rows.map((r) => auditPodcast(r as AuditRow, gate.value))
    const summary = summarizeAudit(audits)
    const dupGroups = findDuplicateGroups(rows as AuditRow[])
    const dupIds = new Set(dupGroups.flatMap((g) => g.slice(1).map((r) => r.id)))
    const failingIds = new Set(audits.filter((a) => a.bucket !== 'ok').map((a) => a.id))

    console.log(
      `[queue tur ${round}] ok=${summary.ok} kısa=${summary.short} geçersiz=${summary.invalid} kapı=${gate.value}sn · kalan≈${failingIds.size}`,
    )

    // Also voice any leftover needsReVoice that already pass the gate.
    const pendingVoice = rows
      .filter((r) => asObj(r.metadata).needsReVoice === true)
      .filter((r) => auditPodcast(r as AuditRow, gate.value).bucket === 'ok')
      .map((r) => r.id)
    if (pendingVoice.length) {
      const voiced = await revoicePassed(pendingVoice)
      totalVoiced += voiced.ok
    }

    const { candidates } = pickCandidates(rows, failingIds, dupIds, opts.limit, { logSkips: false })
    if (!candidates.length) {
      emptyRounds += 1
      console.log(`[queue] uygun aday yok (tur ${emptyRounds})`)
      if (emptyRounds >= 2) {
        console.log('[queue] kuyruk boş — bitti')
        break
      }
      await sleep(60_000)
      continue
    }
    emptyRounds = 0

    const batch = await regenerateBatch({
      rows,
      gateValue: gate.value,
      limit: opts.limit,
      dupIds,
      failingIds,
    })
    totalPassed += batch.passedIds.length

    if (batch.passedIds.length) {
      const voiced = await revoicePassed(batch.passedIds)
      totalVoiced += voiced.ok
    }

    if (batch.hitDailyLimit) {
      const wait = batch.rateLimitMs ?? 30 * 60_000
      const leftMin = Math.round((deadline - Date.now()) / 60_000)
      if (Date.now() + wait > deadline) {
        console.log(`[queue] TPD beklemesi deadline'ı aşıyor (kalan ${leftMin} dk) — duruyor`)
        process.exitCode = 1
        break
      }
      console.log(`[queue] Groq TPD — ${Math.round(wait / 60_000)} dk uyku, sonra devam…`)
      await sleep(wait)
      continue
    }

    // No progress this round (all still short / failed) — brief pause then next unique set.
    if (batch.passedIds.length === 0 && batch.regenerated > 0) {
      console.log('[queue] bu turda kapı geçen yok — 2 dk sonra sonraki adaylar')
      await sleep(120_000)
    }
  }

  console.log(JSON.stringify({ queueDone: true, rounds: round, totalPassed, totalVoiced }))
}

async function main() {
  if (!process.env.DATABASE_URL || /localhost:5434/.test(process.env.DATABASE_URL)) {
    throw new Error('Use prod DATABASE_URL (.env.prod.pull). Refusing localhost Docker for this script.')
  }
  const apply = process.argv.includes('--apply')
  const regenerate = process.argv.includes('--regenerate')
  const queue = process.argv.includes('--queue')
  const limit = Math.max(1, Number(arg('limit', queue ? '4' : '3')) || (queue ? 4 : 3))
  const maxHours = Math.max(1, Number(arg('max-hours', '12')) || 12)

  if (queue) {
    await runQueue({ limit, maxHours })
    return
  }

  const gate = await resolvePodcastGate({ fresh: true })
  console.log(
    `[kapı] min ${gate.value} sn · ${gate.basis === 'learned' ? 'ÖĞRENİLDİ' : 'varsayılan'} — ${gate.reason} (onay ${gate.accepted}, red ${gate.rejected})`,
  )

  const rows = await loadRows()
  const audits = rows.map((r) => auditPodcast(r as AuditRow, gate.value))
  const byId = new Map(audits.map((a) => [a.id, a]))
  const summary = summarizeAudit(audits)
  const dupGroups = findDuplicateGroups(rows as AuditRow[])
  const withFault = rows.filter((r) => asObj(r.metadata).reviewFault === true).length
  const noAudio = rows.filter((r) => r.mediaFiles.length === 0).length

  console.log(`[özet] podcast=${summary.total} ok=${summary.ok} kısa=${summary.short} geçersiz=${summary.invalid}`)
  console.log(
    `[özet] tekrarlı grup=${dupGroups.length} (fazla kopya=${dupGroups.reduce((n, g) => n + g.length - 1, 0)}) · arı=${withFault} · MP3 eksik=${noAudio}`,
  )

  const failing = rows.filter((r) => byId.get(r.id)!.bucket !== 'ok')
  const failingInReview = failing.filter((r) => r.status === 'IN_REVIEW')
  console.log(
    `[özet] kapıyı geçemeyen=${failing.length} (IN_REVIEW=${failingInReview.length}, onaylı/yayında=${failing.length - failingInReview.length})`,
  )

  if (!apply && !regenerate) {
    await printBlobOrphanSummary()
    console.log(
      'Salt-okunur. triage -- --apply | --regenerate --limit=N | ops:daily -- queue -- --limit=4 --max-hours=12',
    )
    return
  }

  if (apply) {
    let flagged = 0
    for (const r of failingInReview) {
      if (asObj(r.metadata).reviewFault === true) continue
      const a = byId.get(r.id)!
      await markReviewFault(r.id, `Kalite kapısı: ${a.findings.map((f) => f.reason).join('; ') || 'geçersiz podcast metni'}`)
      flagged += 1
    }
    let rejected = 0
    for (const g of dupGroups) {
      for (const dup of g.slice(1)) {
        if (dup.status !== 'IN_REVIEW') continue
        await prisma.derivedContent.update({ where: { id: dup.id }, data: { status: 'REJECTED' } })
        rejected += 1
      }
    }
    console.log(`[apply] arıya alındı=${flagged} · tekrar reddedildi=${rejected}`)
  }

  if (regenerate) {
    const dupIds = new Set(dupGroups.flatMap((g) => g.slice(1).map((r) => r.id)))
    const failingIds = new Set(failing.map((r) => r.id))
    const batch = await regenerateBatch({ rows, gateValue: gate.value, limit, dupIds, failingIds })
    if (batch.fail > 0 || batch.hitDailyLimit) process.exitCode = 1
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
    process.exit(process.exitCode ?? 0)
  })
