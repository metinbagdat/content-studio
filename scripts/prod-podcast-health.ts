/**
 * Podcast health report + one-shot cleanup (prod DB, via `npm run ops:daily -- health|triage`).
 *
 *   health   (default)   read-only report: gate decision, duration buckets, duplicates, arı count
 *   --apply              IN_REVIEW rows below the gate → Arı (reason shown); duplicate IN_REVIEW
 *                        copies (keep oldest) → REJECTED. APPROVED/PUBLISHED rows are never touched.
 *   --regenerate         re-run the LLM for gate-failing rows (APPROVED/PUBLISHED/IN_REVIEW).
 *                        --limit=N (default 3). Keeps previousContent; sets needsReVoice when audio
 *                        already exists. Costs LLM tokens (Groq preferred). Soft source floor (~200
 *                        chars) so short articles can still be expanded; skips true empties / Reels briefs.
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

function arg(name: string, fallback?: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

async function main() {
  if (!process.env.DATABASE_URL || /localhost:5434/.test(process.env.DATABASE_URL)) {
    throw new Error('Use prod DATABASE_URL (.env.prod.pull). Refusing localhost Docker for this script.')
  }
  const apply = process.argv.includes('--apply')
  const regenerate = process.argv.includes('--regenerate')
  const limit = Math.max(1, Number(arg('limit', '3')) || 3)

  const gate = await resolvePodcastGate({ fresh: true })
  console.log(
    `[kapı] min ${gate.value} sn · ${gate.basis === 'learned' ? 'ÖĞRENİLDİ' : 'varsayılan'} — ${gate.reason} (onay ${gate.accepted}, red ${gate.rejected})`,
  )

  const rows = await prisma.derivedContent.findMany({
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

  const audits = rows.map((r) => auditPodcast(r as AuditRow, gate.value))
  const byId = new Map(audits.map((a) => [a.id, a]))
  const summary = summarizeAudit(audits)
  const dupGroups = findDuplicateGroups(rows as AuditRow[])
  const withFault = rows.filter((r) => asObj(r.metadata).reviewFault === true).length
  const noAudio = rows.filter((r) => r.mediaFiles.length === 0).length

  console.log(`[özet] podcast=${summary.total} ok=${summary.ok} kısa=${summary.short} geçersiz=${summary.invalid}`)
  console.log(`[özet] tekrarlı grup=${dupGroups.length} (fazla kopya=${dupGroups.reduce((n, g) => n + g.length - 1, 0)}) · arı=${withFault} · MP3 eksik=${noAudio}`)

  const failing = rows.filter((r) => byId.get(r.id)!.bucket !== 'ok')
  const failingInReview = failing.filter((r) => r.status === 'IN_REVIEW')
  console.log(`[özet] kapıyı geçemeyen=${failing.length} (IN_REVIEW=${failingInReview.length}, onaylı/yayında=${failing.length - failingInReview.length})`)

  if (!apply && !regenerate) {
    console.log('Salt-okunur rapor. --apply (arıya al + tekrarları reddet) veya --regenerate --limit=N için ops:daily -- triage kullan.')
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
    // Prefer unique episodes (oldest keep) so duplicates don't burn tokens twice.
    const dupIds = new Set(dupGroups.flatMap((g) => g.slice(1).map((r) => r.id)))
    const ordered = failing
      .filter((r) => !dupIds.has(r.id))
      .sort(
        (a, b) =>
          b._count.socialPosts - a._count.socialPosts ||
          Number(b.status === 'PUBLISHED') - Number(a.status === 'PUBLISHED') ||
          b.mediaFiles.length - a.mediaFiles.length,
      )

    const candidates: typeof rows = []
    let skipped = 0
    for (const r of ordered) {
      if (candidates.length >= limit) break
      const e = podcastSourceEligibilityForRepair(r.source?.content ?? '')
      if (!e.ok) {
        skipped += 1
        console.log(`  atla ${r.id.slice(0, 8)}… — ${e.reason}`)
        continue
      }
      candidates.push(r)
    }
    console.log(
      `[regenerate] ${candidates.length} satır (limit ${limit}, atlandı ${skipped}, tekrar kopya ${dupIds.size}) — LLM (Groq öncelikli)`,
    )
    let ok = 0
    let fail = 0
    let stillShort = 0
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
          podcastMinSeconds: gate.value,
        })
        const nextMeta: Record<string, unknown> = {
          ...meta,
          ...out.metadata,
          regeneratedAt: new Date().toISOString(),
          regeneratedFrom: 'llm',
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
          data: { content: out.content, metadata: stamped.metadata as never }, // status unchanged
        })
        const after = auditPodcast({ ...(r as AuditRow), content: out.content }, gate.value)
        if (after.bucket === 'ok') await clearReviewFault(r.id)
        else stillShort += 1
        console.log(`  ${tag} → ${after.bucket} ~${after.seconds ?? '?'}sn skor=${stamped.report.score}`)
        ok += 1
      } catch (err) {
        fail += 1
        const msg = err instanceof Error ? err.message : String(err)
        console.error('  FAIL', tag, msg)
        if (/tokens per day|TPD/i.test(msg)) {
          console.error(
            '  … Groq günlük kota (TPD) doldu. OPENAI_API_KEY doldurup tekrar dene, ya da kota yenilenince (genelde gece) devam et.',
          )
          break
        }
        // Groq free-tier TPM: wait before the next candidate so the minute window resets.
        if (/413|tokens per minute|TPM|rate limit/i.test(msg)) {
          console.log('  … Groq TPM — 65 sn bekleniyor')
          await new Promise((r) => setTimeout(r, 65_000))
        }
      }
      // Pace candidates: one podcast can use several LLM calls.
      if (ok + fail < candidates.length) await new Promise((r) => setTimeout(r, 15_000))
    }
    console.log(JSON.stringify({ regenerated: ok, fail, stillShort, skipped }))
    if (fail > 0) process.exitCode = 1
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
