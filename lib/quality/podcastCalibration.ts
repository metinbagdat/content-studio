import { prisma } from '../prisma'
import { calibrateGate, type GateDecision, type GateSample } from './adaptiveGate'
import { measurePodcastSpeech, podcastMinSeconds } from './podcastLint'

/** Guard rails around the learned cut-off (seconds of speech). */
export const PODCAST_GATE_BOUNDS = { target: 480, floor: 180, ceil: 600 } as const

const TTL_MS = 10 * 60 * 1000
let cache: { at: number; decision: GateDecision } | null = null

function envDecision(): GateDecision {
  return {
    value: podcastMinSeconds(),
    basis: 'default',
    reason: 'PODCAST_MIN_SECONDS ortam değişkeni (otomatik ayar kapalı)',
    accepted: 0,
    rejected: 0,
  }
}

/**
 * Podcast duration gate, tuned from reviewers' APPROVE/PUBLISHED vs REJECTED decisions.
 * - `PODCAST_MIN_SECONDS` set → fixed, no learning (explicit owner override).
 * - Never throws: any DB problem falls back to the static target.
 */
export async function resolvePodcastGate(opts: { fresh?: boolean } = {}): Promise<GateDecision> {
  if (process.env.PODCAST_MIN_SECONDS) return envDecision()
  if (!opts.fresh && cache && Date.now() - cache.at < TTL_MS) return cache.decision

  let decision: GateDecision
  try {
    const rows = await prisma.derivedContent.findMany({
      where: { contentType: 'PODCAST_SCRIPT', status: { in: ['APPROVED', 'PUBLISHED', 'REJECTED'] } },
      select: { content: true, status: true },
      orderBy: { createdAt: 'desc' },
      take: 300,
    })
    const samples: GateSample[] = []
    for (const r of rows) {
      const m = measurePodcastSpeech(r.content)
      if (m) samples.push({ value: m.seconds, accepted: r.status !== 'REJECTED' })
    }
    decision = calibrateGate(samples, PODCAST_GATE_BOUNDS)
  } catch (err) {
    decision = {
      value: PODCAST_GATE_BOUNDS.target,
      basis: 'default',
      reason: `kalibrasyon okunamadı: ${err instanceof Error ? err.message.slice(0, 80) : String(err)}`,
      accepted: 0,
      rejected: 0,
    }
  }
  cache = { at: Date.now(), decision }
  return decision
}
