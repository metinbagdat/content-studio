import { list } from '@vercel/blob'
import {
  buildRefIndex,
  classifyAll,
  formatBytes,
  parseBlobKey,
  summarize,
  type BlobItem,
  type ClassifiedBlob,
  type DbRef,
  type MediaRow,
  type Summary,
} from './classify'
import { listAllBlobs } from './blobList'
import { scanDatabase, type RawQuery, type ScannedColumn } from './dbScan'
import { scanWordPress } from './wpScan'

export type InventoryOptions = {
  token: string
  q: RawQuery
  loadMedia: () => Promise<MediaRow[]>
  minAgeHours?: number
  /** null/undefined → WordPress is not scanned. */
  wpUrl?: string | null
  now?: number
  log?: (msg: string) => void
  onColumn?: (c: ScannedColumn, hits: number) => void
}

export type Inventory = {
  blobs: BlobItem[]
  listCalls: number
  rows: ClassifiedBlob[]
  summary: Summary
  columns: ScannedColumn[]
  wpNote: string
  wpFailed: boolean
}

/** Read-only: list blobs, scan the DB (and optionally WordPress), classify. Shared by blob:inventory and ops:daily health. */
export async function collectInventory(o: InventoryOptions): Promise<Inventory> {
  const log = o.log ?? (() => {})
  log('1/4 Blob listesi…')
  const { blobs, listCalls } = await listAllBlobs(o.token, list as never)
  log('   ' + blobs.length + ' blob, ' + formatBytes(blobs.reduce((a, b) => a + b.size, 0)) + ', list çağrısı=' + listCalls + ' (Advanced Operation)')

  log('2/4 Veritabanı taraması (salt-okunur)…')
  const uuids = [...new Set(blobs.map((b) => parseBlobKey(b.pathname)?.mediaId).filter((x): x is string => !!x))]
  const scan = await scanDatabase(o.q, uuids, o.onColumn)
  const refs: DbRef[] = [...scan.refs]
  const media = await o.loadMedia()

  let wpFailed = false
  let wpNote = 'WordPress taraması yapılmadı'
  if (o.wpUrl) {
    log('3/4 WordPress (yalnız yayınlanmış içerik) ' + o.wpUrl + ' …')
    const wp = await scanWordPress(o.wpUrl)
    refs.push(...wp.refs)
    wpFailed = !wp.ok
    wpNote = wp.ok
      ? 'WordPress tarandı: ' + JSON.stringify(wp.scanned) + ' (taslak/özel yazılar taranamaz)'
      : 'WordPress taraması BAŞARISIZ (' + wp.error + ') → sahipsiz adaylar belirsiz sayıldı'
    log('   ' + wpNote)
  } else log('3/4 ' + wpNote)

  log('4/4 Sınıflandırma…')
  const rows = classifyAll(blobs, buildRefIndex(refs, media), {
    now: o.now ?? Date.now(),
    minAgeHours: o.minAgeHours ?? 48,
    externalScanFailed: wpFailed,
  })
  return { blobs, listCalls, rows, summary: summarize(rows), columns: scan.columns, wpNote, wpFailed }
}

/** Compact lines for the ops:daily health report. */
export function healthLines(inv: Pick<Inventory, 'summary' | 'listCalls' | 'wpNote'>): string[] {
  const s = inv.summary
  const b = s.byClass
  const lines = [
    '[blob] ' + s.total.count + ' nesne, ' + formatBytes(s.total.bytes) + ' (Hobby limiti 1 GB)',
    '[blob] bağlı=' + b.referenced.count + ' (' + formatBytes(b.referenced.bytes) + ') · sahipsiz=' + b.orphan.count + ' (' + formatBytes(b.orphan.bytes) + ') · belirsiz=' + b.belirsiz.count + ' (' + formatBytes(b.belirsiz.bytes) + ')',
  ]
  const top = s.largestOrphans.slice(0, 3)
  if (top.length) lines.push('[blob] en büyük sahipsizler: ' + top.map((o) => formatBytes(o.size) + ' ' + o.pathname).join(' · '))
  lines.push('[blob] yaklaşık sayım (' + inv.wpNote + '); kesin liste için: npm run blob:inventory · list çağrısı=' + inv.listCalls)
  return lines
}
