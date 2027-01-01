import { NextRequest, NextResponse } from 'next/server'
import { confirmDoubleOptInToken } from '@/lib/distribution/service'
import { extractClientIp } from '@/lib/distribution/tokens'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const token = url.searchParams.get('token') || ''

  try {
    const result = await confirmDoubleOptInToken(token, {
      ip: extractClientIp(req.headers),
      userAgent: req.headers.get('user-agent'),
    })
    const target = new URL('/katil/onay', req.url)
    target.searchParams.set('status', result.status)
    if (result.audienceRole) target.searchParams.set('role', result.audienceRole.toLowerCase())
    return NextResponse.redirect(target)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/distribution/confirm]', message)
    const target = new URL('/katil/onay?status=error', req.url)
    return NextResponse.redirect(target)
  }
}
