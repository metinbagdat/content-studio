import { blockingPodcastFindings, lintPodcastScript, measurePodcastSpeech, type PodcastLintFinding } from './podcastLint'

export type AuditRow = {
  id: string
  title: string
  content: string
  status: string
  sourceId: string
  createdAt: Date
}

export type AuditResult = {
  id: string
  status: string
  seconds: number | null
  findings: PodcastLintFinding[]
  /** ok = passes; short = valid JSON but under the gate; invalid = not a usable script. */
  bucket: 'ok' | 'short' | 'invalid'
}

/** Pure per-row audit against a (possibly calibrated) minimum. */
export function auditPodcast(row: AuditRow, minSeconds: number): AuditResult {
  const speech = measurePodcastSpeech(row.content)
  const findings = lintPodcastScript(row.content, { minSeconds })
  const blocking = blockingPodcastFindings(row.content, { minSeconds })
  const bucket: AuditResult['bucket'] = !speech ? 'invalid' : blocking.length ? 'short' : 'ok'
  return { id: row.id, status: row.status, seconds: speech?.seconds ?? null, findings, bucket }
}

/**
 * Groups of rows that are the same episode (same source + title + normalised content).
 * Each group is ordered oldest-first, so index 0 is the one to keep.
 */
export function findDuplicateGroups(rows: AuditRow[]): AuditRow[][] {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
  const groups = new Map<string, AuditRow[]>()
  for (const r of rows) {
    const key = `${r.sourceId}|${norm(r.title)}|${norm(r.content)}`
    const list = groups.get(key)
    if (list) list.push(r)
    else groups.set(key, [r])
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()))
}

export function summarizeAudit(results: AuditResult[]): Record<string, number> {
  const out: Record<string, number> = { total: results.length, ok: 0, short: 0, invalid: 0 }
  for (const r of results) out[r.bucket] += 1
  return out
}
