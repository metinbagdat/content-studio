import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@content-studio/core/auth'
import { getOrganicDistributionOverview } from '@/lib/distribution/channels/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!requireAdmin(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const overview = await getOrganicDistributionOverview()
    return NextResponse.json(overview, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/admin/distribution/organic]', message)
    return NextResponse.json({ error: 'Sunucu hatası: ' + message }, { status: 500 })
  }
}
