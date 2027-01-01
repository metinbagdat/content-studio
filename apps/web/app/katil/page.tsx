import type { Metadata } from 'next'
import Link from 'next/link'
import { AUDIENCE_DEFINITIONS, AUDIENCE_SLUGS } from '@/lib/distribution/audiences'

export const metadata: Metadata = {
  title: 'İzinli İçerik Listesi · egitim.today',
  description: 'Öğrenci, veli, öğretmen, kurum ve üniversite kitlesi için KVKK uyumlu izinli içerik bilgilendirmesi.',
}

export default function KatilHubPage() {
  return (
    <section style={{ maxWidth: 920, margin: '0 auto', display: 'grid', gap: '1.25rem' }}>
      <div className='panel'>
        <h1 style={{ marginTop: 0 }}>egitim.today İzinli İçerik ve Duyuru Listesi</h1>
        <p className='muted'>
          Rolünüzü seçerek size özel eğitim rehberleri, kullanım videoları ve yeni içerikler için
          KVKK uyumlu, çift onaylı (double opt-in) bilgilendirme listesine katılabilirsiniz.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '1rem' }}>
        {AUDIENCE_SLUGS.map((slug) => {
          const def = AUDIENCE_DEFINITIONS[slug]
          return (
            <Link
              key={slug}
              href={'/katil/' + slug}
              className='panel'
              style={{ textDecoration: 'none', display: 'grid', gap: '0.5rem' }}
            >
              <span style={{ fontSize: '0.85rem', color: 'var(--accent)', fontWeight: 600 }}>
                {def.label}
              </span>
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>{def.headline}</h2>
              <p className='muted' style={{ margin: 0, fontSize: '0.9rem' }}>
                {def.subtitle}
              </p>
              <span style={{ marginTop: '0.4rem', color: 'var(--accent)', fontWeight: 600 }}>
                Açılış sayfasına git →
              </span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
