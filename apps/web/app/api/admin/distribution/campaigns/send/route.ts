import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@content-studio/core/auth'
import { getDistributionSafetyStatus } from '@/lib/distribution/featureFlags'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!requireAdmin(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const safety = getDistributionSafetyStatus()
  if (!safety.canSendBulkCampaigns) {
    return NextResponse.json(
      {
        error: safety.blockReason,
        code: 'BULK_DISTRIBUTION_DISABLED',
        safety,
      },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    {
      error: 'Kampanya gönderim motoru Faz 3 kapsamında eklenecektir.',
      code: 'NOT_IMPLEMENTED_PHASE_1',
      safety,
    },
    { status: 501, headers: { 'Cache-Control': 'no-store' } },
  )
}
