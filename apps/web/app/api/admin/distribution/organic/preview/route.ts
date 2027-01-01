import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@content-studio/core/auth'
import { DISTRIBUTION_ROLES } from '@/lib/distribution/audiences'
import { previewOrganicDistribution } from '@/lib/distribution/channels/service'
import { ORGANIC_CHANNEL_IDS } from '@/lib/distribution/channels/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const previewSchema = z.object({
  derivedContentId: z.string().trim().min(1),
  channel: z.enum(ORGANIC_CHANNEL_IDS),
  audienceRole: z.enum(DISTRIBUTION_ROLES),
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
  const parsed = previewSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Geçersiz önizleme isteği.' },
      { status: 400 },
    )
  }
  try {
    const res = await previewOrganicDistribution(parsed.data)
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 404 })
    return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/admin/distribution/organic/preview]', message)
    return NextResponse.json({ error: 'Önizleme hatası: ' + message }, { status: 500 })
  }
}
