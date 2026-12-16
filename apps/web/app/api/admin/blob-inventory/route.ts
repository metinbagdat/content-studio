import { NextRequest, NextResponse } from 'next/server'
import { handleInventory } from '@/lib/blobMigration/adminApi'
import { productionAdminApiDeps } from '@/lib/blobMigration/adminApiDeps'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Admin (x-admin-key / Bearer ADMIN_API_KEY): ONE page of the Vercel Blob inventory per call.
 *   GET /api/admin/blob-inventory?cursor=<from previous nextCursor>&limit=1000[&classify=0]
 * Read-only: 1 Advanced Operation (list) per call + a DB scan that returns matches only.
 * The client (npm run blob:inventory / blob:local-backup) loops until nextCursor is null.
 */
export async function GET(req: NextRequest) {
  const deps = await productionAdminApiDeps()
  const r = await handleInventory(deps, { headers: req.headers, query: new URL(req.url).searchParams })
  return NextResponse.json(r.body, { status: r.status, headers: { 'Cache-Control': 'no-store' } })
}
