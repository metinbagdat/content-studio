import { NextRequest, NextResponse } from 'next/server'
import { processAudienceUnsubscribe } from '@/lib/distribution/service'
import { extractClientIp } from '@/lib/distribution/tokens'
import { unsubscribePayloadSchema } from '@/lib/distribution/validation'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const token = url.searchParams.get('token') || ''
  if (!token) {
    return NextResponse.redirect(new URL('/abonelik-iptal', req.url))
  }

  try {
    await processAudienceUnsubscribe({
      token,
      source: 'one_click_link',
      meta: {
        ip: extractClientIp(req.headers),
        userAgent: req.headers.get('user-agent'),
      },
    })
    return NextResponse.redirect(new URL('/abonelik-iptal?status=done', req.url))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[GET /api/distribution/unsubscribe]', message)
    return NextResponse.redirect(new URL('/abonelik-iptal?status=error', req.url))
  }
}

export async function POST(req: NextRequest) {
  const url = new URL(req.url)
  const queryToken = url.searchParams.get('token') || undefined
  const contentType = req.headers.get('content-type') || ''

  // RFC 8058 List-Unsubscribe-Post: List-Unsubscribe=One-Click
  if (queryToken && !contentType.includes('application/json')) {
    try {
      await processAudienceUnsubscribe({
        token: queryToken,
        source: 'list_unsubscribe_post',
        meta: {
          ip: extractClientIp(req.headers),
          userAgent: req.headers.get('user-agent'),
        },
      })
      return NextResponse.json({ ok: true })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[POST /api/distribution/unsubscribe one-click]', message)
      return NextResponse.json({ error: 'İşlem tamamlanamadı.' }, { status: 500 })
    }
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Geçersiz JSON isteği.' }, { status: 400 })
  }

  const parsed = unsubscribePayloadSchema.safeParse({
    ...(typeof body === 'object' && body !== null ? body : {}),
    token: (body as { token?: string })?.token || queryToken,
  })
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Geçersiz istek.' },
      { status: 400 },
    )
  }

  try {
    await processAudienceUnsubscribe({
      token: parsed.data.token,
      email: parsed.data.email,
      reason: parsed.data.reason,
      source: 'web_form',
      meta: {
        ip: extractClientIp(req.headers),
        userAgent: req.headers.get('user-agent'),
      },
    })
    return NextResponse.json({
      ok: true,
      message: 'Abonelik iptal talebiniz işlendi. E-posta izniniz geri çekildi.',
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/distribution/unsubscribe]', message)
    return NextResponse.json({ error: 'Sunucu hatası oluştu.' }, { status: 500 })
  }
}
