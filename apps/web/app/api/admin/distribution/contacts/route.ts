import { NextRequest, NextResponse } from 'next/server'
import type { AudienceRole, ContactStatus } from '@prisma/client'
import { requireAdmin } from '@content-studio/core/auth'
import { getDistributionSafetyStatus } from '@/lib/distribution/featureFlags'
import { listAudienceContactsForAdmin } from '@/lib/distribution/service'
import { normalizeRoleFilter } from '@/lib/distribution/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const VALID_STATUSES = new Set<ContactStatus>([
  'PENDING_CONFIRMATION',
  'ACTIVE',
  'UNSUBSCRIBED',
  'DELETED',
])

export async function GET(req: NextRequest) {
  if (!requireAdmin(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(req.url)
  const role = normalizeRoleFilter(searchParams.get('role')) as AudienceRole | undefined
  const rawStatus = (searchParams.get('status') || '').trim().toUpperCase() as ContactStatus
  const status = VALID_STATUSES.has(rawStatus) ? rawStatus : undefined
  const search = searchParams.get('search') || undefined
  const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : 200

  try {
    const data = await listAudienceContactsForAdmin({ role, status, search, limit })
    return NextResponse.json(
      {
        ...data,
        safety: getDistributionSafetyStatus(),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/admin/distribution/contacts]', message)
    return NextResponse.json({ error: 'Sunucu hatası: ' + message }, { status: 500 })
  }
}
