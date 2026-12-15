import { extractRefsFromText, type DbRef } from './classify'

type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string>; headers: { get(n: string): string | null } }>

/**
 * Public (published) WordPress content only: drafts/private posts need auth and are NOT scanned.
 * Returns refs plus ok=false when any endpoint could not be read (caller then marks orphans belirsiz).
 */
export async function scanWordPress(
  baseUrl: string,
  doFetch: FetchLike = (u) => fetch(u) as never,
): Promise<{ refs: DbRef[]; ok: boolean; scanned: Record<string, number>; error?: string }> {
  const base = baseUrl.replace(/\/+$/, '')
  const refs: DbRef[] = []
  const scanned: Record<string, number> = {}
  const endpoints: [string, string][] = [
    ['posts', 'id,content,excerpt'],
    ['pages', 'id,content,excerpt'],
    ['media', 'id,source_url'],
  ]
  try {
    for (const [name, fields] of endpoints) {
      let page = 1
      let totalPages = 1
      do {
        const res = await doFetch(base + '/wp-json/wp/v2/' + name + '?per_page=100&page=' + page + '&_fields=' + fields)
        if (!res.ok) {
          if (res.status === 400 && page > 1) break // past last page
          return { refs, ok: false, scanned, error: name + ' HTTP ' + res.status }
        }
        totalPages = Number(res.headers.get('x-wp-totalpages') ?? 1) || 1
        const body = await res.text()
        scanned[name] = (scanned[name] ?? 0) + (body.match(/"id":/g)?.length ?? 0)
        refs.push(...extractRefsFromText(body, { table: 'wp:' + name, column: 'rest', rowId: 'page' + page }))
        page++
      } while (page <= totalPages && page <= 100)
    }
  } catch (e) {
    return { refs, ok: false, scanned, error: e instanceof Error ? e.message : String(e) }
  }
  return { refs, ok: true, scanned }
}
