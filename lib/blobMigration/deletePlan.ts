import { blobRefFromUrl, parseBlobKey } from './classify'

export type CsvRow = Record<string, string>

export type Candidate = { pathname: string; url: string; size: number; classification: string }
export type Skipped = { pathname: string; reason: string }

const YES = new Set(['e', 'evet', 'x', '1', 'yes', 'y', 'true', 'sil'])
export function isMarked(v: string | undefined): boolean {
  return YES.has((v ?? '').trim().toLowerCase())
}

/**
 * Pick rows to delete from the reviewed CSV. Only rows the user marked ("sil" column) AND that the
 * inventory classified as orphan. "referenced" is NEVER deletable; "belirsiz" only with includeBelirsiz.
 */
/**
 * Pathnames listed in deleted-log.csv (lines: timestamp;pathname;size, no header). Tolerates BOM, CRLF and quotes.
 */
export function parseDeletedLog(text: string): Set<string> {
  const out = new Set<string>()
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const parts = line.split(';')
    if (parts.length < 2) continue
    const p = parts[1].trim().replace(/^"|"$/g, '')
    if (p && p.toLowerCase() !== 'pathname') out.add(p)
  }
  return out
}

export function selectDeletionCandidates(
  rows: CsvRow[],
  opts: { includeBelirsiz?: boolean; max?: number; alreadyDeleted?: Set<string> } = {},
): { eligible: Candidate[]; skipped: Skipped[]; marked: number; alreadyDeleted: number } {
  const eligible: Candidate[] = []
  const skipped: Skipped[] = []
  let marked = 0
  let alreadyDeleted = 0
  for (const r of rows) {
    if (!isMarked(r.sil)) continue
    marked++
    // Rows deleted by an earlier run of the same CSV: drop them BEFORE --max so the next run takes the next batch.
    if (opts.alreadyDeleted?.has((r.pathname ?? '').trim())) {
      alreadyDeleted++
      continue
    }
    const pathname = (r.pathname ?? '').trim()
    const cls = (r.classification ?? '').trim().toLowerCase()
    const size = Number(r.size)
    const url = (r.url ?? '').trim()
    if (!pathname || !parseBlobKey(pathname)) {
      skipped.push({ pathname, reason: 'anahtar biçimi tanınmıyor' })
      continue
    }
    const ref = blobRefFromUrl(url)
    if (!ref || ref.pathname !== pathname) {
      skipped.push({ pathname, reason: 'url, pathname ile uyuşmuyor' })
      continue
    }
    if (!Number.isFinite(size) || size < 0) {
      skipped.push({ pathname, reason: 'size geçersiz' })
      continue
    }
    if (cls === 'referenced') {
      skipped.push({ pathname, reason: 'referenced (bağlı) — asla silinmez' })
      continue
    }
    if (cls === 'belirsiz' && !opts.includeBelirsiz) {
      skipped.push({ pathname, reason: 'belirsiz — --include-belirsiz verilmedi' })
      continue
    }
    if (cls !== 'orphan' && cls !== 'belirsiz') {
      skipped.push({ pathname, reason: 'classification tanınmıyor: ' + cls })
      continue
    }
    eligible.push({ pathname, url, size, classification: cls })
  }
  const max = opts.max ?? Infinity
  if (eligible.length > max) {
    for (const c of eligible.slice(max)) skipped.push({ pathname: c.pathname, reason: '--max sınırı aşıldı' })
    eligible.length = max
  }
  return { eligible, skipped, marked, alreadyDeleted }
}

/** Every key must already be backed up (R2 or local folder) with the same size, otherwise it is not deleted. */
export function gateOnBackup(
  eligible: Candidate[],
  backupSizes: Map<string, number | null>,
  where = 'yedekte',
): { ok: Candidate[]; skipped: Skipped[] } {
  const ok: Candidate[] = []
  const skipped: Skipped[] = []
  for (const c of eligible) {
    const sz = backupSizes.get(c.pathname)
    if (sz == null) skipped.push({ pathname: c.pathname, reason: where + ' yok — silinmez' })
    else if (sz !== c.size) skipped.push({ pathname: c.pathname, reason: where + ' boyut farklı (' + sz + ' ≠ ' + c.size + ') — silinmez' })
    else ok.push(c)
  }
  return { ok, skipped }
}

export const gateOnR2 = (eligible: Candidate[], r2Sizes: Map<string, number | null>) => gateOnBackup(eligible, r2Sizes, 'R2’de')

export function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}
