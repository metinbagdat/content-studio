/**
 * Podcast health report + one-shot cleanup (prod DB, via `npm run ops:daily -- health|triage`).
 *
 *   health   (default)   read-only report: gate decision, duration buckets, duplicates, arı count
 *   --apply              IN_REVIEW rows below the gate → Arı (reason shown); duplicate IN_REVIEW
 *                        copies (keep oldest) → REJECTED. APPROVED/PUBLISHED rows are never touched.
 *   --regenerate         re-run the LLM for failing IN_REVIEW rows with no audio (needs --limit=N,
 *                        default 3; costs LLM tokens). Passing rows get their Arı flag cleared.
 */
if (!process.env.CS_ALLOW_SUPABASE_WORKER) {
  process.env.CS_ALLOW_SUPABASE_WORKER = '1'
}

import { prisma } from '../lib/prisma'
import { auditPodcast, findDuplicateGroups, summarizeAudit, type AuditRow } from '../lib/quality/podcastAudit'
import { resolvePodcastGate } from '../lib/quality/podcastCalibration'
import { podcastSourceEligibility } from '../lib/quality/inputEligibility'
import { markReviewFault, clearReviewFault } from '../lib/review/fault'
import { generateTransform } from '../lib/ai/transform'
import { stampDraftQuality } from '../lib/quality/qualityStamp'
import { splitArticleForEpisodes } from '../lib/media/podcastEpisodes'
import { buildPodcastFromArticle } from '../lib/quality/podcastFromArticle'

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
  const rebuildFree = process.argv.includes('--rebuild-free')
  const dryRun = process.argv.includes('--dry-run')
  const limit = Math.max(1, Number(arg('limit', '3')) || 3)
  if (rebuildFree) {
    // Free mode must never call the LLM judge (stampDraftQuality would otherwise use it).
    process.env.QUALITY_LLM_JUDGE = '0'
  }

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

  if (rebuildFree) {
    // Most-used first: social posts built on it, then published, then with audio.
    const ordered = rows
      .filter((r) => byId.get(r.id)!.bucket !== 'ok')
      .sort(
        (a, b) =>
          b._count.socialPosts - a._count.socialPosts ||
          Number(b.status === 'PUBLISHED') - Number(a.status === 'PUBLISHED') ||
          b.mediaFiles.length - a.mediaFiles.length,
      )
    // Pick the first `limit` rows that can actually be rebuilt (skipping infeasible ones, not ending early).
    const plans: Array<{ r: (typeof rows)[number]; built: Extract<ReturnType<typeof buildPodcastFromArticle>, { ok: true }> }> = []
    let skipped = 0
    for (const r of ordered) {
      if (plans.length >= limit) break
      const built = buildPodcastFromArticle({ title: r.title, article: r.source?.content ?? '', minSeconds: gate.value })
      if (!built.ok) {
        skipped += 1
        if (dryRun) console.log(`  atla ${r.id.slice(0, 8)}… — ${built.reason}`)
        continue
      }
      plans.push({ r, built })
    }
    console.log(`[rebuild-free] ${plans.length} uygun, ${skipped} atlandı (limit ${limit}${dryRun ? ', kuru çalıştırma' : ''}) — LLM yok`)
    let rebuilt = 0
    for (const { r, built } of plans) {
      const tag = `${r.id.slice(0, 8)}… [${r.status}, paylaşım ${r._count.socialPosts}, ses ${r.mediaFiles.length ? 'var' : 'yok'}]`
      if (dryRun) {
        console.log(`  yapılabilir ${tag} — ~${built.seconds} sn, ${built.script.segments.length} bölüm`)
        continue
      }
      const meta: Record<string, unknown> = { ...asObj(r.metadata), rebuiltFrom: 'article', rebuiltAt: new Date().toISOString() }
      // Keep the old script so the rewrite is reversible.
      if (!meta.previousContent) meta.previousContent = r.content
      delete meta.scriptFallback
      delete meta.podcastRetried
      // Already voiced from the old text: keep the MP3 untouched and flag it for a re-voice.
      if (r.mediaFiles.length) meta.needsReVoice = true
      const content = JSON.stringify(built.script, null, 2)
      const stamped = await stampDraftQuality({ title: r.title, content, contentType: 'PODCAST_SCRIPT', metadata: meta })
      await prisma.derivedContent.update({
        where: { id: r.id },
        data: { content, metadata: stamped.metadata as never }, // status deliberately unchanged
      })
      const after = auditPodcast({ ...(r as AuditRow), content }, gate.value)
      if (after.bucket === 'ok') await clearReviewFault(r.id)
      console.log(`  ✓ ${tag} — ~${after.seconds} sn, kapı=${after.bucket}, skor=${stamped.report.score}`)
      rebuilt += 1
    }
    console.log(JSON.stringify({ rebuiltFree: rebuilt, planned: plans.length, skipped }))
    return
  }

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
    const candidates = failingInReview
      .filter((r) => r.mediaFiles.length === 0)
      .filter((r) => {
        const e = podcastSourceEligibility(r.source?.content ?? '')
        if (!e.ok) console.log(`  atla ${r.id.slice(0, 8)}… — ${e.reason}`)
        return e.ok
      })
      .slice(0, limit)
    console.log(`[regenerate] ${candidates.length} satır (limit ${limit})`)
    let ok = 0
    let fail = 0
    for (const r of candidates) {
      const meta = asObj(r.metadata)
      const total = Number(meta.episodeTotal) || 1
      const index = Number(meta.episodeIndex) || 1
      const chunks = total > 1 ? splitArticleForEpisodes(r.source!.content, total) : []
      const chunk = chunks.find((c) => c.index === index)
      try {
        const out = await generateTransform('PODCAST_SCRIPT', r.source!.title, chunk?.body ?? r.source!.content, {
          episodeIndex: total > 1 ? index : undefined,
          episodeTotal: total > 1 ? total : undefined,
          episodeFocus: chunk?.heading,
          podcastMinSeconds: gate.value,
        })
        const stamped = await stampDraftQuality({
          title: r.title,
          content: out.content,
          contentType: 'PODCAST_SCRIPT',
          metadata: { ...meta, ...out.metadata },
        })
        await prisma.derivedContent.update({
          where: { id: r.id },
          data: { content: out.content, metadata: stamped.metadata as never },
        })
        const after = auditPodcast({ ...(r as AuditRow), content: out.content }, gate.value)
        if (after.bucket === 'ok') await clearReviewFault(r.id)
        console.log(`  ${r.id.slice(0, 8)}… ${after.bucket} ~${after.seconds ?? '?'}sn skor=${stamped.report.score}`)
        ok += 1
      } catch (err) {
        fail += 1
        console.error('  FAIL', r.id.slice(0, 8), err instanceof Error ? err.message : String(err))
      }
    }
    console.log(JSON.stringify({ regenerated: ok, fail }))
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
