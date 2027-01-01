import { NextRequest, NextResponse } from 'next/server'
import type { AudienceRole, ContactStatus } from '@prisma/client'
import { requireAdmin } from '@content-studio/core/auth'
import { exportAudienceContactsCsvForAdmin } from '@/lib/distribution/service'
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

  try {
    const csv = await exportAudienceContactsCsvForAdmin({ role, status, search })
    const stamp = new Date().toISOString().slice(0, 10)
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="egitim-today-kitle-' + stamp + '.csv"',
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/admin/distribution/contacts/export]', message)
    return NextResponse.json({ error: 'CSV dışa aktarma hatası: ' + message }, { status: 500 })
  }
}
