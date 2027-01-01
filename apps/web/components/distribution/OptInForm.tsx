'use client'

import { useState, type FormEvent } from 'react'
import type { AudienceDefinition } from '@/lib/distribution/audiences'

interface OptInFormProps {
  audience: AudienceDefinition
  consentTitle: string
  consentVersion: string
  consentSummaryBullets: string[]
  consentBodyMarkdown: string
}

export function OptInForm({
  audience,
  consentTitle,
  consentVersion,
  consentSummaryBullets,
  consentBodyMarkdown,
}: OptInFormProps) {
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [city, setCity] = useState('')
  const [extraField, setExtraField] = useState('')
  const [isMinor, setIsMinor] = useState(false)
  const [guardianName, setGuardianName] = useState('')
  const [guardianEmail, setGuardianEmail] = useState('')
  const [guardianConsentConfirmed, setGuardianConsentConfirmed] = useState(false)
  const [kvkkAcknowledged, setKvkkAcknowledged] = useState(false)
  const [emailConsentGranted, setEmailConsentGranted] = useState(false)
  const [showFullText, setShowFullText] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)
    setBusy(true)

    try {
      const params = new URLSearchParams(window.location.search)
      const payload: Record<string, unknown> = {
        email,
        fullName,
        city,
        audienceRole: audience.role,
        isMinor: audience.supportsMinorGuard ? isMinor : false,
        guardianName: audience.supportsMinorGuard && isMinor ? guardianName : undefined,
        guardianEmail: audience.supportsMinorGuard && isMinor ? guardianEmail : undefined,
        guardianConsentConfirmed:
          audience.supportsMinorGuard && isMinor ? guardianConsentConfirmed : false,
        sourcePage: '/katil/' + audience.slug,
        utmSource: params.get('utm_source') || undefined,
        utmMedium: params.get('utm_medium') || undefined,
        utmCampaign: params.get('utm_campaign') || undefined,
        kvkkAcknowledged,
        emailConsentGranted,
      }

      if (audience.extraFieldKey === 'gradeLevel') {
        payload.gradeLevel = extraField
      } else if (audience.extraFieldKey === 'organizationName') {
        payload.organizationName = extraField
      }

      const res = await fetch('/api/distribution/opt-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Kayıt gönderilemedi. Lütfen alanları kontrol edin.')
        return
      }

      setSuccessMsg(
        data.message ||
          'Kaydınız alındı. E-posta adresinize gönderilen doğrulama bağlantısına tıklayın.',
      )
      setEmail('')
      setFullName('')
      setCity('')
      setExtraField('')
      setGuardianName('')
      setGuardianEmail('')
      setGuardianConsentConfirmed(false)
      setKvkkAcknowledged(false)
      setEmailConsentGranted(false)
    } catch {
      setError('Bağlantı hatası oluştu. Lütfen tekrar deneyin.')
    } finally {
      setBusy(false)
    }
  }

  const inputStyle = {
    width: '100%',
    padding: '0.65rem 0.8rem',
    borderRadius: '10px',
    border: '1px solid var(--border)',
    background: 'var(--input-bg)',
    color: 'var(--text)',
    fontSize: '0.95rem',
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: 'grid', gap: '1rem' }}>
      <div>
        <label htmlFor='optin-email' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
          E-posta Adresi *
        </label>
        <input
          id='optin-email'
          type='email'
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder='ornek@eposta.com'
          style={inputStyle}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
        <div>
          <label htmlFor='optin-name' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Ad Soyad (isteğe bağlı)
          </label>
          <input
            id='optin-name'
            type='text'
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder='Adınız Soyadınız'
            style={inputStyle}
          />
        </div>
        <div>
          <label htmlFor='optin-city' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Şehir (isteğe bağlı)
          </label>
          <input
            id='optin-city'
            type='text'
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder='Örn. İstanbul, Ankara'
            style={inputStyle}
          />
        </div>
      </div>

      {audience.extraFieldLabel && (
        <div>
          <label htmlFor='optin-extra' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            {audience.extraFieldLabel}
          </label>
          <input
            id='optin-extra'
            type='text'
            value={extraField}
            onChange={(e) => setExtraField(e.target.value)}
            placeholder={audience.extraFieldPlaceholder}
            style={inputStyle}
          />
        </div>
      )}

      {audience.supportsMinorGuard && (
        <div
          style={{
            padding: '0.9rem',
            borderRadius: '10px',
            border: '1px solid var(--border)',
            background: 'var(--surface-2)',
            display: 'grid',
            gap: '0.75rem',
          }}
        >
          <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer' }}>
            <input
              type='checkbox'
              checked={isMinor}
              onChange={(e) => setIsMinor(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>
              <strong>18 yaşından küçüğüm.</strong> (18 yaş altı öğrenciler için veli/vasi açık rızası zorunludur.)
            </span>
          </label>

          {isMinor && (
            <div style={{ display: 'grid', gap: '0.75rem', paddingLeft: '0.5rem' }}>
              <div>
                <label htmlFor='guardian-name' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
                  Veli / Vasi Adı Soyadı *
                </label>
                <input
                  id='guardian-name'
                  type='text'
                  required={isMinor}
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  placeholder='Veli / vasi adı soyadı'
                  style={inputStyle}
                />
              </div>
              <div>
                <label htmlFor='guardian-email' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
                  Veli / Vasi E-posta Adresi *
                </label>
                <input
                  id='guardian-email'
                  type='email'
                  required={isMinor}
                  value={guardianEmail}
                  onChange={(e) => setGuardianEmail(e.target.value)}
                  placeholder='veli@eposta.com'
                  style={inputStyle}
                />
              </div>
              <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type='checkbox'
                  checked={guardianConsentConfirmed}
                  onChange={(e) => setGuardianConsentConfirmed(e.target.checked)}
                  style={{ marginTop: 4 }}
                />
                <span>
                  Veli / yasal temsilci olarak 18 yaş altı öğrencinin egitim.today izinli içerik
                  listesine katılmasına ve KVKK kapsamında verilerinin işlenmesine açık rıza veriyorum. *
                </span>
              </label>
            </div>
          )}
        </div>
      )}

      <div
        style={{
          padding: '0.9rem',
          borderRadius: '10px',
          border: '1px solid var(--border)',
          background: 'var(--card-bg)',
          display: 'grid',
          gap: '0.6rem',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <strong>
            {consentTitle} (v{consentVersion})
          </strong>
          <button
            type='button'
            onClick={() => setShowFullText((v) => !v)}
            style={{
              background: 'transparent',
              border: '1px solid var(--border)',
              color: 'var(--accent)',
              borderRadius: 8,
              padding: '0.25rem 0.6rem',
              cursor: 'pointer',
              fontSize: '0.85rem',
            }}
          >
            {showFullText ? 'Metni Gizle' : 'Tam Metni Oku'}
          </button>
        </div>
        <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.9rem', color: 'var(--muted)' }}>
          {consentSummaryBullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        {showFullText && (
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              fontFamily: 'inherit',
              fontSize: '0.85rem',
              color: 'var(--text)',
              background: 'var(--surface-2)',
              padding: '0.8rem',
              borderRadius: 8,
              margin: 0,
              maxHeight: 280,
              overflowY: 'auto',
            }}
          >
            {consentBodyMarkdown}
          </pre>
        )}
      </div>

      <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer' }}>
        <input
          type='checkbox'
          checked={kvkkAcknowledged}
          onChange={(e) => setKvkkAcknowledged(e.target.checked)}
          style={{ marginTop: 4 }}
        />
        <span>
          KVKK Aydınlatma Metnini (v{consentVersion}) okudum ve anladım. *
        </span>
      </label>

      <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer' }}>
        <input
          type='checkbox'
          checked={emailConsentGranted}
          onChange={(e) => setEmailConsentGranted(e.target.checked)}
          style={{ marginTop: 4 }}
        />
        <span>
          egitim.today / learnconnect.net eğitim içeriklerinin, kullanım videolarının ve rehber
          bağlantılarının e-posta adresime gönderilmesine açık rıza veriyorum. (Çift onay gerekir;
          istediğim an tek tıkla çıkabilirim.) *
        </span>
      </label>

      {error && (
        <div
          role='alert'
          style={{
            padding: '0.75rem 0.9rem',
            borderRadius: 10,
            border: '1px solid var(--danger)',
            color: 'var(--danger)',
            background: 'rgba(243, 18, 96, 0.08)',
          }}
        >
          {error}
        </div>
      )}

      {successMsg && (
        <div
          role='status'
          style={{
            padding: '0.85rem 1rem',
            borderRadius: 10,
            border: '1px solid var(--ok)',
            color: 'var(--ok)',
            background: 'rgba(62, 207, 142, 0.1)',
          }}
        >
          {successMsg}
        </div>
      )}

      <button
        type='submit'
        disabled={busy}
        style={{
          padding: '0.8rem 1.2rem',
          borderRadius: 10,
          border: 'none',
          background: 'var(--accent)',
          color: 'var(--btn-primary-fg)',
          fontWeight: 600,
          fontSize: '1rem',
          cursor: busy ? 'not-allowed' : 'pointer',
          opacity: busy ? 0.7 : 1,
        }}
      >
        {busy ? 'Kaydediliyor…' : 'Açık Rıza ile Katıl ve Doğrulama E-postası Al'}
      </button>

      <p className='muted' style={{ fontSize: '0.85rem', margin: 0 }}>
        Daha önce kayıt olduysanız <a href='/abonelik-iptal'>buradan tek tıkla abonelikten çıkabilirsiniz</a>.
      </p>
    </form>
  )
}
