import { REF_PATTERN_SOURCE, refFromMatch, type DbRef } from './classify'

export type RawQuery = <T = unknown>(sql: string, ...params: unknown[]) => Promise<T>

const SENSITIVE_COL = /token|secret|password|passwd|api_?key|credential|authorization/i
const qi = (s: string) => '"' + s.replace(/"/g, '""') + '"'

export type ScannedColumn = { table: string; column: string; type: string }

/** Every text/varchar/json/jsonb (and arrays of those) column of the public schema, minus secrets and ids. */
export async function listScannableColumns(q: RawQuery): Promise<{ columns: ScannedColumn[]; hasId: Set<string> }> {
  const rows = await q<{ table_name: string; column_name: string; data_type: string; udt_name: string }[]>(
    "SELECT c.table_name, c.column_name, c.data_type, c.udt_name FROM information_schema.columns c " +
      "JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE' " +
      "WHERE c.table_schema = 'public' AND c.table_name <> '_prisma_migrations' " +
      "ORDER BY c.table_name, c.ordinal_position",
  )
  const hasId = new Set<string>()
  const columns: ScannedColumn[] = []
  for (const r of rows) {
    if (r.column_name === 'id') hasId.add(r.table_name)
    const textual =
      ['text', 'character varying', 'json', 'jsonb'].includes(r.data_type) ||
      (r.data_type === 'ARRAY' && ['_text', '_varchar', '_json', '_jsonb'].includes(r.udt_name))
    if (!textual) continue
    if (r.column_name === 'id' || SENSITIVE_COL.test(r.column_name)) continue
    columns.push({ table: r.table_name, column: r.column_name, type: r.data_type })
  }
  return { columns, hasId }
}

/**
 * Read-only scan. SQL returns only the regex matches (URLs, /api/media ids, and uuids that equal a
 * known blob uuid), never whole rows, so Supabase egress stays tiny.
 */
export async function scanDatabase(
  q: RawQuery,
  blobUuids: string[],
  onColumn?: (c: ScannedColumn, hits: number) => void,
): Promise<{ refs: DbRef[]; columns: ScannedColumn[] }> {
  const { columns, hasId } = await listScannableColumns(q)
  const refs: DbRef[] = []
  for (const c of columns) {
    const idExpr = hasId.has(c.table) ? 't."id"::text' : 't.ctid::text'
    const sql =
      'SELECT ' + idExpr + ' AS row_id, m[1] AS match FROM ' + qi('public') + '.' + qi(c.table) + ' t ' +
      'CROSS JOIN LATERAL regexp_matches(t.' + qi(c.column) + "::text, $1, 'gi') AS m " +
      "WHERE m[1] ~* '^(https?://|/api/media/)' OR lower(m[1]) = ANY($2::text[])"
    const rows = await q<{ row_id: string; match: string }[]>(sql, REF_PATTERN_SOURCE, blobUuids.map((u) => u.toLowerCase()))
    for (const r of rows) refs.push(refFromMatch(r.match, { table: c.table, column: c.column, rowId: r.row_id }))
    onColumn?.(c, rows.length)
  }
  return { refs, columns }
}
