'use client'

import { useState, type FormEvent } from 'react'

export default function UnsubscribePage() {
  const [email, setEmail] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const isDoneFromLink =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('status') === 'done'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    setMsg(null)
    try {
      const res = await fetch('/api/distribution/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, reason }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErr(data.error || 'İşlem tamamlanamadı.')
        return
      }
      setMsg(data.message || 'Abonelik iptal talebiniz işlendi.')
      setEmail('')
      setReason('')
    } catch {
      setErr('Bağlantı hatası oluştu.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className='panel' style={{ maxWidth: 600, margin: '0 auto', display: 'grid', gap: '1rem' }}>
      <h1 style={{ margin: 0 }}>Abonelik İptali ve Rıza Geri Çekme</h1>
      <p className='muted' style={{ margin: 0 }}>
        egitim.today / learnconnect.net izinli içerik listesinden dilediğiniz an çıkabilirsiniz.
      </p>

      {isDoneFromLink && (
        <div
          role='status'
          style={{
            padding: '0.8rem 1rem',
            borderRadius: 10,
            border: '1px solid var(--ok)',
            color: 'var(--ok)',
          }}
        >
          Tek tıkla abonelik iptaliniz tamamlandı. E-posta izniniz geri çekildi.
        </div>
      )}

      <form onSubmit={onSubmit} style={{ display: 'grid', gap: '0.85rem' }}>
        <div>
          <label htmlFor='unsub-email' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            E-posta Adresiniz *
          </label>
          <input
            id='unsub-email'
            type='email'
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder='ornek@eposta.com'
            style={{
              width: '100%',
              padding: '0.65rem 0.8rem',
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: 'var(--input-bg)',
              color: 'var(--text)',
            }}
          />
        </div>
        <div>
          <label htmlFor='unsub-reason' style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Neden ayrılıyorsunuz? (isteğe bağlı)
          </label>
          <input
            id='unsub-reason'
            type='text'
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder='İsteğe bağlı kısa not'
            style={{
              width: '100%',
              padding: '0.65rem 0.8rem',
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: 'var(--input-bg)',
              color: 'var(--text)',
            }}
          />
        </div>
        {err && <p style={{ color: 'var(--danger)', margin: 0 }}>{err}</p>}
        {msg && <p style={{ color: 'var(--ok)', margin: 0 }}>{msg}</p>}
        <button
          type='submit'
          disabled={busy}
          style={{
            padding: '0.75rem 1rem',
            borderRadius: 10,
            border: '1px solid var(--border)',
            background: 'var(--surface-2)',
            color: 'var(--text)',
            fontWeight: 600,
            cursor: busy ? 'not-allowed' : 'pointer',
          }}
        >
          {busy ? 'İşleniyor…' : 'Abonelikten Çık ve İznimi Geri Çek'}
        </button>
      </form>
    </section>
  )
}
