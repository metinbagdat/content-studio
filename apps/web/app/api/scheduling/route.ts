import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@content-studio/core/auth'
import { prisma } from '@/lib/prisma'
import {
  applyDistributionSchedule,
  previewDistributionSchedule,
} from '@/lib/scheduling/applyDistributionCalendar'
import { getAdaptiveSlotReport } from '@/lib/scheduling/postingPerformance'
import {
  istanbulWeekRange,
  summarizeWeeklyAnalizCta,
  weeklyAnalizMinimumFromEnv,
} from '@/lib/scheduling/weeklyAnalizCta'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!requireAdmin(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const pipelineId = req.nextUrl.searchParams.get('pipelineId')
  if (!pipelineId) {
    const pipelines = await prisma.contentPipeline.findMany({
      where: { status: 'COMPLETED' },
      orderBy: { completedAt: 'desc' },
      take: 20,
      include: { source: { select: { id: true, title: true } } },
    })
    const withCalendar = pipelines.filter((p) => {
      const cfg = p.config && typeof p.config === 'object' ? (p.config as Record<string, unknown>) : {}
      return Boolean(cfg.distributionCalendar)
    })
    const adaptiveSlots = await getAdaptiveSlotReport()
    // #2153 — bu haftanın TikTok/IG/YT postlarında /analiz + UTM CTA sayısı (salt okunur).
    let weeklyAnalizCta = null
    try {
      const { start, end } = istanbulWeekRange()
      const weekPosts = await prisma.socialMediaPost.findMany({
        where: {
          platform: { in: ['TIKTOK', 'INSTAGRAM', 'YOUTUBE'] },
          status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED'] },
          OR: [
            { scheduledAt: { gte: start, lt: end } },
            { scheduledAt: null, publishedAt: { gte: start, lt: end } },
          ],
        },
        select: { platform: true, status: true, postContent: true, scheduledAt: true, publishedAt: true },
        take: 2000,
      })
      weeklyAnalizCta = summarizeWeeklyAnalizCta(weekPosts, { minimum: weeklyAnalizMinimumFromEnv() })
    } catch (err) {
      console.warn('[scheduling] weekly analiz CTA summary failed', err)
    }
    return NextResponse.json({
      pipelines: withCalendar.map((p) => {
        const cfg = p.config && typeof p.config === 'object' ? (p.config as Record<string, unknown>) : {}
        return {
          id: p.id,
          name: p.name,
          status: p.status,
          source: p.source,
          distributionAppliedAt:
            typeof cfg.distributionAppliedAt === 'string' ? cfg.distributionAppliedAt : null,
          distributionScheduledCount:
            typeof cfg.distributionScheduledCount === 'number' ? cfg.distributionScheduledCount : null,
        }
      }),
      adaptiveSlots,
      weeklyAnalizCta,
    })
  }

  const approvedOnly = req.nextUrl.searchParams.get('approvedOnly') === 'true'
  try {
    const preview = await previewDistributionSchedule(pipelineId, { approvedOnly })
    return NextResponse.json({ preview })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message }, { status: 400 })
  }
}

export async function POST(req: NextRequest) {
  if (!requireAdmin(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json()
  const action = String(body.action || 'apply')
  const pipelineId = String(body.pipelineId || '')

  if (!pipelineId) {
    return NextResponse.json({ error: 'pipelineId required' }, { status: 400 })
  }

  if (action === 'preview') {
    try {
      const preview = await previewDistributionSchedule(pipelineId, {
        approvedOnly: body.approvedOnly !== false,
      })
      return NextResponse.json({ preview })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return NextResponse.json({ error: message }, { status: 400 })
    }
  }

  if (action === 'apply') {
    try {
      const result = await applyDistributionSchedule(pipelineId, {
        approvedOnly: body.approvedOnly !== false,
        reschedule: body.reschedule === true,
      })
      return NextResponse.json({ result })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return NextResponse.json({ error: message }, { status: 400 })
    }
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
