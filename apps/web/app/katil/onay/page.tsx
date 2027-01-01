import Link from 'next/link'

export default async function DoubleOptInResultPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; role?: string }>
}) {
  const { status } = await searchParams

  const content =
    status === 'ok'
      ? {
          title: 'E-posta Adresiniz Doğrulandı',
          body: 'Açık rızanız ve çift onay (double opt-in) kaydınız tamamlandı. İstediğiniz an tek tıkla abonelikten çıkabilirsiniz.',
          tone: 'var(--ok)',
        }
      : status === 'expired'
        ? {
            title: 'Doğrulama Bağlantısının Süresi Doldu',
            body: 'Bağlantı 48 saat geçerlidir. İlgili açılış sayfasından yeniden kayıt olarak yeni doğrulama e-postası alabilirsiniz.',
            tone: 'var(--warn)',
          }
        : {
            title: 'Geçersiz veya Kullanılmış Bağlantı',
            body: 'Bu doğrulama bağlantısı geçersiz veya daha önce kullanılmış olabilir.',
            tone: 'var(--danger)',
          }

  return (
    <section className='panel' style={{ maxWidth: 620, margin: '0 auto' }}>
      <h1 style={{ marginTop: 0, color: content.tone }}>{content.title}</h1>
      <p>{content.body}</p>
      <div style={{ display: 'flex', gap: '1rem', marginTop: '1.25rem', flexWrap: 'wrap' }}>
        <Link href='/katil'>İzinli İçerik Sayfaları</Link>
        <a href='https://www.egitim.today'>egitim.today Ana Sayfa</a>
        <Link href='/abonelik-iptal' className='muted'>
          Abonelik İptali
        </Link>
      </div>
    </section>
  )
}
