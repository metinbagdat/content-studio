/**
 * Self-tuning quality gate.
 *
 * Idea: a human reviewer's APPROVE / REJECT decisions are the ground truth for "good enough".
 * Given (metric, accepted) samples — e.g. spoken seconds of podcast scripts — find the cut-off
 * that best separates accepted from rejected (maximises balanced accuracy, i.e. the Youden J
 * statistic), then clamp it to hard guard rails so a run of sloppy approvals can never
 * silently lower the bar below `floor`.
 *
 * Falls back to the static `target` whenever the evidence is thin or the metric does not
 * actually explain the reviewer's decisions. Pure (no I/O) → unit-testable.
 */

export type GateSample = { value: number; accepted: boolean }

export type GateOptions = {
  /** Default / desired cut-off (also used as fallback). */
  target: number
  /** Learned cut-off is never lower than this. */
  floor: number
  /** Learned cut-off is never higher than this. */
  ceil: number
  /** Minimum samples per class before learning is trusted. */
  minPerClass?: number
  /** Minimum balanced accuracy for the metric to count as informative (0.5 = coin flip). */
  minSeparation?: number
}

export type GateDecision = {
  value: number
  basis: 'default' | 'learned'
  /** Why this basis was chosen — shown in logs / health report. */
  reason: string
  accepted: number
  rejected: number
  /** Balanced accuracy of the chosen cut (only for learned). */
  separation?: number
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

export function calibrateGate(samples: GateSample[], opts: GateOptions): GateDecision {
  const minPerClass = opts.minPerClass ?? 8
  const minSeparation = opts.minSeparation ?? 0.65
  const clean = samples.filter((s) => Number.isFinite(s.value) && s.value >= 0)
  const pos = clean.filter((s) => s.accepted).map((s) => s.value)
  const neg = clean.filter((s) => !s.accepted).map((s) => s.value)
  const base = { accepted: pos.length, rejected: neg.length }
  const fallback = (reason: string): GateDecision => ({
    value: clamp(opts.target, opts.floor, opts.ceil),
    basis: 'default',
    reason,
    ...base,
  })

  if (pos.length < minPerClass || neg.length < minPerClass) {
    return fallback(`yetersiz örnek (onay ${pos.length}, red ${neg.length}; her biri ≥ ${minPerClass} gerekir)`)
  }

  // Candidate cuts: every observed value. accept iff value >= cut.
  const cuts = Array.from(new Set(clean.map((s) => s.value))).sort((a, b) => a - b)
  let best = { cut: opts.target, score: -1 }
  for (const cut of cuts) {
    const tpr = pos.filter((v) => v >= cut).length / pos.length
    const tnr = neg.filter((v) => v < cut).length / neg.length
    const score = (tpr + tnr) / 2
    const closer = Math.abs(cut - opts.target) < Math.abs(best.cut - opts.target)
    if (score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && closer)) {
      best = { cut, score }
    }
  }

  if (best.score < minSeparation) {
    return fallback(`ölçü, inceleme kararlarını açıklamıyor (ayrım ${best.score.toFixed(2)} < ${minSeparation})`)
  }
  const value = clamp(Math.round(best.cut), opts.floor, opts.ceil)
  const clamped = value !== Math.round(best.cut)
  return {
    value,
    basis: 'learned',
    reason: `onay/red kararlarından öğrenildi (ayrım ${best.score.toFixed(2)})${clamped ? `; sınıra çekildi [${opts.floor}, ${opts.ceil}]` : ''}`,
    separation: best.score,
    ...base,
  }
}
