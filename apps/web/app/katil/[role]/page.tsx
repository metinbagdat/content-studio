import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AUDIENCE_SLUGS, getAudienceBySlug } from '@/lib/distribution/audiences'
import { getActiveConsentText } from '@/lib/distribution/consentText'
import { OptInForm } from '@/components/distribution/OptInForm'

export function generateStaticParams() {
  return AUDIENCE_SLUGS.map((role) => ({ role }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ role: string }>
}): Promise<Metadata> {
  const { role } = await params
  const audience = getAudienceBySlug(role)
  if (!audience) return { title: 'Sayfa Bulunamadı · egitim.today' }
  return {
    title: audience.label + ' İzinli İçerik Listesi · egitim.today',
    description: audience.subtitle,
  }
}

export default async function AudienceLandingPage({
  params,
}: {
  params: Promise<{ role: string }>
}) {
  const { role } = await params
  const audience = getAudienceBySlug(role)
  if (!audience) notFound()

  const consent = getActiveConsentText()

  return (
    <section style={{ maxWidth: 740, margin: '0 auto', display: 'grid', gap: '1.25rem' }}>
      <div className='panel'>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span
            style={{
              display: 'inline-block',
              padding: '0.25rem 0.65rem',
              borderRadius: 999,
              border: '1px solid var(--border)',
              color: 'var(--accent)',
              fontSize: '0.85rem',
              fontWeight: 600,
            }}
          >
            {audience.label} · egitim.today
          </span>
          <Link href='/katil' className='muted' style={{ fontSize: '0.85rem' }}>
            ← Diğer kitle sayfaları
          </Link>
        </div>

        <h1 style={{ marginBottom: '0.5rem' }}>{audience.headline}</h1>
        <p className='muted' style={{ marginTop: 0 }}>
          {audience.subtitle}
        </p>

        <ul style={{ margin: '0.75rem 0 0', paddingLeft: '1.2rem' }}>
          {audience.benefits.map((item) => (
            <li key={item} style={{ marginBottom: '0.35rem' }}>
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div className='panel'>
        <OptInForm
          audience={audience}
          consentTitle={consent.title}
          consentVersion={consent.version}
          consentSummaryBullets={consent.summaryBullets}
          consentBodyMarkdown={consent.bodyMarkdown}
        />
      </div>
    </section>
  )
}
