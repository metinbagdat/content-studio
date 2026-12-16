import { NextRequest, NextResponse } from 'next/server'
import { handleDelete } from '@/lib/blobMigration/adminApi'
import { productionAdminApiDeps } from '@/lib/blobMigration/adminApiDeps'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Admin (x-admin-key / Bearer ADMIN_API_KEY): delete reviewed ORPHAN blobs, max 20 per call.
 *   POST { items: [{ pathname, url?, size? }], confirm: true, dryRun?: boolean }
 * Every item is re-checked server-side right before del(): own blob host, valid key, still exists (size matches),
 * no DB reference anywhere, >= 48 h old. Without confirm:true (or with dryRun:true) nothing is deleted.
 */
export async function POST(req: NextRequest) {
  let body: unknown = null
  try {
    body = await req.json()
  } catch {
    body = null // handleDelete authenticates first, then answers 400 for a missing body
  }
  const deps = await productionAdminApiDeps()
  const r = await handleDelete(deps, { headers: req.headers, body })
  return NextResponse.json(r.body, { status: r.status, headers: { 'Cache-Control': 'no-store' } })
}
