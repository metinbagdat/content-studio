import type { BlobItem } from './classify'

type ListFn = (opts: { cursor?: string; limit: number; token?: string }) => Promise<{
  blobs: { url: string; pathname: string; size: number; uploadedAt: Date | string }[]
  cursor?: string
  hasMore: boolean
}>

/** List every blob: 1 Advanced Operation per 1000 blobs (limit=1000 is the SDK maximum). */
export async function listAllBlobs(
  token: string | undefined,
  listFn: ListFn,
): Promise<{ blobs: BlobItem[]; listCalls: number }> {
  const blobs: BlobItem[] = []
  let cursor: string | undefined
  let listCalls = 0
  do {
    const page = await listFn({ cursor, limit: 1000, token })
    listCalls++
    for (const b of page.blobs) {
      blobs.push({
        pathname: b.pathname,
        url: b.url,
        size: b.size,
        uploadedAt: b.uploadedAt instanceof Date ? b.uploadedAt.toISOString() : String(b.uploadedAt),
      })
    }
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)
  return { blobs, listCalls }
}
