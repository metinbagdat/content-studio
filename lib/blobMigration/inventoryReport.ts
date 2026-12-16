import { formatBytes, type ClassifiedBlob, type Summary } from './classify'
import { toCsv } from './csv'

export function buildInventoryCsv(rows: ClassifiedBlob[], delimiter = ';'): string {
  return toCsv(
    ['pathname', 'url', 'size', 'prefix', 'uploadedAt', 'classification', 'reasons', 'refs', 'sil'],
    [...rows]
      .sort((a, b) => a.classification.localeCompare(b.classification) || b.size - a.size)
      .map((r) => [
        r.pathname,
        r.url,
        r.size,
        r.prefix,
        r.uploadedAt,
        r.classification,
        r.reasons.join(' | '),
        r.refs.slice(0, 3).map((x) => x.table + '.' + x.column + '#' + x.rowId).join(' | '),
        '',
      ]),
    delimiter,
  )
}

export function buildInventorySummary(o: {
  summary: Summary
  columns: { table: string; column: string }[]
  wpNote: string
  minAgeHours: number
  source: string
  at?: string
}): string {
  const sum = o.summary
  const lines: string[] = []
  lines.push('Blob envanteri — ' + (o.at ?? new Date().toISOString()))
  lines.push('Kaynak: ' + o.source)
  lines.push('Toplam: ' + sum.total.count + ' blob, ' + formatBytes(sum.total.bytes) + ' (' + sum.total.bytes + ' bayt)')
  lines.push('Sınıf: referenced=' + sum.byClass.referenced.count + ' (' + formatBytes(sum.byClass.referenced.bytes) + ')  orphan=' + sum.byClass.orphan.count + ' (' + formatBytes(sum.byClass.orphan.bytes) + ')  belirsiz=' + sum.byClass.belirsiz.count + ' (' + formatBytes(sum.byClass.belirsiz.bytes) + ')')
  lines.push('')
  lines.push('Önek bazında:')
  for (const [p, v] of Object.entries(sum.byPrefix)) {
    lines.push('  ' + p.padEnd(8) + ' toplam ' + v.total.count + ' / ' + formatBytes(v.total.bytes) + ' | referenced ' + v.referenced.count + ' / ' + formatBytes(v.referenced.bytes) + ' | orphan ' + v.orphan.count + ' / ' + formatBytes(v.orphan.bytes) + ' | belirsiz ' + v.belirsiz.count + ' / ' + formatBytes(v.belirsiz.bytes))
  }
  lines.push('')
  lines.push('En büyük 20 orphan:')
  for (const x of sum.largestOrphans) lines.push('  ' + formatBytes(x.size).padStart(10) + '  ' + x.pathname + '  (' + x.uploadedAt.slice(0, 10) + ')')
  lines.push('')
  if (o.columns.length) lines.push('Taranan kolonlar: ' + [...new Set(o.columns.map((c) => c.table + '.' + c.column))].join(', '))
  lines.push(o.wpNote)
  lines.push('Not: min-age=' + o.minAgeHours + ' saat; MediaFile satırı olan veya uuid’i DB’de geçen blob “belirsiz” sayılır, asla orphan değil.')
  return lines.join('\n') + '\n'
}
