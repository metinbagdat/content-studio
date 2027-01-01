import { NextRequest, NextResponse } from 'next/server'
import { optInPayloadSchema } from '@/lib/distribution/validation'
import { extractClientIp } from '@/lib/distribution/tokens'
import { submitAudienceOptIn } from '@/lib/distribution/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Geçersiz JSON isteği.' }, { status: 400 })
  }

  const parsed = optInPayloadSchema.safeParse(body)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return NextResponse.json(
      {
        error: first?.message || 'Form bilgileri eksik veya geçersiz.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
      { status: 400 },
    )
  }

  try {
    const result = await submitAudienceOptIn(parsed.data, {
      ip: extractClientIp(req.headers),
      userAgent: req.headers.get('user-agent'),
    })

    return NextResponse.json(
      {
        ok: true,
        status: result.status,
        emailDelivery: result.emailDelivery,
        message:
          result.emailDelivery.skipped
            ? 'Kaydınız onay bekliyor olarak kaydedildi. E-posta sağlayıcısı henüz yapılandırılmadığı için gerçek doğrulama e-postası gönderilmedi.'
            : 'Kaydınız alındı. Lütfen e-posta kutunuza gelen çift onay (double opt-in) bağlantısına tıklayarak kaydınızı tamamlayın.',
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[POST /api/distribution/opt-in]', message)
    return NextResponse.json(
      { error: 'Kayıt sırasında sunucu hatası oluştu. Lütfen daha sonra tekrar deneyin.' },
      { status: 500 },
    )
  }
}
