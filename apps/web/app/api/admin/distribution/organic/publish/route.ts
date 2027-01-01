import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@content-studio/core/auth'
import { DISTRIBUTION_ROLES } from '@/lib/distribution/audiences'
import { executeOrganicDistribution } from '@/lib/distribution/channels/service'
import { ORGANIC_CHANNEL_IDS } from '@/lib/distribution/channels/types'
import { extractClientIp } from '@/lib/distribution/tokens'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const publishSchema = z.object({
  derivedContentId: z.string().trim().min(1),
  channel: z.enum(ORGANIC_CHANNEL_IDS),
  audienceRole: z.enum(DISTRIBUTION_ROLES),
  mode: z.enum(['publish_now', 'queue']).default('queue'),
  customText: z.string().max(10000).optional(),
  appendLandingLink: z.boolean().optional().default(true),
})

export async function POST(req: NextRequest) {
  if (!requireAdmin(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Geçersiz JSON isteği.' }, { status: 400 })
  }
  const parsed = publishSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Geçersiz yayın isteği.' },
      { status: 400 },
    )
  }
  try {
    const res = await executeOrganicDistribution({
      ...parsed.data,
      ip: extractClientIp(req.headers),
    })
    if (!res.ok) {
      return NextResponse.json(
        { error: res.error, blockingReasons: 'blockingReasons' in res ? res.blockingReasons : undefined },
        { status: res.status, headers: { 'Cache-Control': 'no-store' } },
      )
    }
    return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/admin/distribution/organic/publish]', message)
    return NextResponse.json({ error: 'Yayın hatası: ' + message }, { status: 500 })
  }
}
