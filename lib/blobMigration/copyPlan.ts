export type SrcObject = { pathname: string; size: number }
export type DstObject = { key: string; size: number }

export type CopyPlan = {
  /** Keys that must be copied (missing in R2, or present with a different size → re-copied). */
  toCopy: (SrcObject & { reason: 'missing' | 'size-mismatch' })[]
  /** Same key and same size already in R2 → skipped (idempotent re-run). */
  skipped: SrcObject[]
}

export function planCopy(src: SrcObject[], existing: DstObject[]): CopyPlan {
  const have = new Map(existing.map((o) => [o.key, o.size]))
  const plan: CopyPlan = { toCopy: [], skipped: [] }
  for (const s of src) {
    const sz = have.get(s.pathname)
    if (sz === undefined) plan.toCopy.push({ ...s, reason: 'missing' })
    else if (sz === s.size) plan.skipped.push(s)
    else plan.toCopy.push({ ...s, reason: 'size-mismatch' })
  }
  return plan
}

export type VerifyResult = {
  ok: boolean
  blobCount: number
  blobBytes: number
  r2MatchCount: number
  r2MatchBytes: number
  missing: string[]
  sizeMismatch: { key: string; blob: number; r2: number }[]
  /** Keys that exist in R2 but not in Blob (not an error; e.g. other bucket content). */
  extra: number
}

export function verifyBackup(src: SrcObject[], r2: DstObject[]): VerifyResult {
  const have = new Map(r2.map((o) => [o.key, o.size]))
  const res: VerifyResult = {
    ok: true,
    blobCount: src.length,
    blobBytes: src.reduce((a, s) => a + s.size, 0),
    r2MatchCount: 0,
    r2MatchBytes: 0,
    missing: [],
    sizeMismatch: [],
    extra: 0,
  }
  const srcKeys = new Set(src.map((s) => s.pathname))
  for (const s of src) {
    const sz = have.get(s.pathname)
    if (sz === undefined) res.missing.push(s.pathname)
    else if (sz !== s.size) res.sizeMismatch.push({ key: s.pathname, blob: s.size, r2: sz })
    else {
      res.r2MatchCount++
      res.r2MatchBytes += sz
    }
  }
  for (const o of r2) if (!srcKeys.has(o.key)) res.extra++
  res.ok = res.missing.length === 0 && res.sizeMismatch.length === 0
  return res
}
