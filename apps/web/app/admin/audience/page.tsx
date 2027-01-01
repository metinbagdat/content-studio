'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { DEFAULT_ADMIN_API_KEY } from '@content-studio/core/adminKey'
import { AUDIENCE_DEFINITIONS, AUDIENCE_SLUGS } from '@/lib/distribution/audiences'

interface ContactRow {
  id: string
  email: string
  fullName: string | null
  audienceRole: string
  status: string
  isMinor: boolean
  guardianName: string | null
  guardianEmail: string | null
  organizationName: string | null
  city: string | null
  gradeLevel: string | null
  sourcePage: string
  segments: string[]
  emailConsentStatus: string
  consentVersion: string
  confirmedAt: string | null
  withdrawnAt: string | null
  iysStatus: string
  createdAt: string
}

interface AudienceApiResponse {
  contacts: ContactRow[]
  summary: {
    total: number
    byRole: Record<string, number>
    byStatus: Record<string, number>
  }
  safety: {
    bulkSendEnabled: boolean
    iysVerified: boolean
    canSendBulkCampaigns: boolean
    emailProvider: string
    blockReason: string | null
  }
}

const ROLE_LABELS: Record<string, string> = {
  OGRENCI: 'Öğrenci',
  VELI: 'Veli',
  OGRETMEN: 'Öğretmen',
  KURUM: 'Kurum / Okul',
  UNIVERSITE: 'Üniversite',
}

const STATUS_LABELS: Record<string, string> = {
  PENDING_CONFIRMATION: 'Onay Bekliyor',
  ACTIVE: 'Aktif (Çift Onaylı)',
  UNSUBSCRIBED: 'Abonelikten Çıktı',
  DELETED: 'Silindi',
}

export default function AdminAudiencePage() {
  const [adminKey, setAdminKey] = useState('')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<AudienceApiResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const saved = localStorage.getItem('cs_admin_key')
    setAdminKey(saved || DEFAULT_ADMIN_API_KEY)
  }, [])

  const load = useCallback(async () => {
    if (!adminKey) return
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (role) params.set('role', role)
      if (status) params.set('status', status)
      if (search.trim()) params.set('search', search.trim())
      const res = await fetch('/api/admin/distribution/contacts?' + params.toString(), {
        headers: { 'x-admin-key': adminKey },
        cache: 'no-store',
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.error || 'API hatası: ' + res.status)
        setData(null)
        return
      }
      setData(await res.json())
    } catch {
      setError('Bağlantı hatası oluştu.')
    } finally {
      setLoading(false)
    }
  }, [adminKey, role, status, search])

  useEffect(() => {
    load()
  }, [load])

  async function downloadCsv() {
    if (!adminKey) return
    const params = new URLSearchParams()
    if (role) params.set('role', role)
    if (status) params.set('status', status)
    if (search.trim()) params.set('search', search.trim())
    const res = await fetch('/api/admin/distribution/contacts/export?' + params.toString(), {
      headers: { 'x-admin-key': adminKey },
    })
    if (!res.ok) {
      setError('CSV indirilemedi: HTTP ' + res.status)
      return
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'egitim-today-kitle.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section style={{ display: 'grid', gap: '1rem' }}>
      <div className='panel'>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h1 style={{ margin: 0 }}>Kitle Veritabanı ve KVKK İzin Yönetimi</h1>
            <p className='muted' style={{ margin: '0.25rem 0 0' }}>
              Öğrenci, veli, öğretmen, kurum ve üniversite açık rıza kayıtları (çift onay + İYS takibi).
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type='button' onClick={load} disabled={loading}>
              {loading ? 'Yükleniyor…' : 'Yenile'}
            </button>
            <button type='button' onClick={downloadCsv}>
              CSV Dışa Aktar
            </button>
          </div>
        </div>

        {data?.safety && (
          <div
            style={{
              marginTop: '1rem',
              padding: '0.75rem 1rem',
              borderRadius: 10,
              border: '1px solid ' + (data.safety.canSendBulkCampaigns ? 'var(--ok)' : 'var(--warn)'),
              background: data.safety.canSendBulkCampaigns
                ? 'rgba(62, 207, 142, 0.1)'
                : 'rgba(240, 180, 41, 0.1)',
              fontSize: '0.9rem',
            }}
          >
            <strong>
              {data.safety.canSendBulkCampaigns
                ? 'Toplu Gönderim AÇIK'
                : 'Toplu / Ticari Gönderim KAPALI (Güvenlik Kapısı Aktif)'}
            </strong>
            <div>
              {data.safety.blockReason || 'İYS ve özellik bayrağı doğrulandı.'}
            </div>
            <div className='muted' style={{ marginTop: 4 }}>
              E-posta sağlayıcı: <code>{data.safety.emailProvider}</code> (yalnızca bireysel çift-onay doğrulaması için)
            </div>
          </div>
        )}
      </div>

      <div className='panel'>
        <h2 style={{ marginTop: 0, fontSize: '1rem' }}>İzin Toplama Açılış Sayfaları</h2>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          {AUDIENCE_SLUGS.map((slug) => (
            <Link
              key={slug}
              href={'/katil/' + slug}
              style={{
                padding: '0.4rem 0.75rem',
                borderRadius: 8,
                border: '1px solid var(--border)',
                textDecoration: 'none',
                fontSize: '0.9rem',
              }}
            >
              {AUDIENCE_DEFINITIONS[slug].label} (/katil/{slug})
            </Link>
          ))}
          <Link
            href='/abonelik-iptal'
            className='muted'
            style={{
              padding: '0.4rem 0.75rem',
              borderRadius: 8,
              border: '1px solid var(--border)',
              textDecoration: 'none',
              fontSize: '0.9rem',
            }}
          >
            Abonelik İptali (/abonelik-iptal)
          </Link>
        </div>
      </div>

      {data?.summary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
          <div className='panel'>
            <div className='muted' style={{ fontSize: '0.8rem' }}>Toplam Kayıt</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{data.summary.total}</div>
          </div>
          <div className='panel'>
            <div className='muted' style={{ fontSize: '0.8rem' }}>Aktif (Çift Onaylı)</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--ok)' }}>
              {data.summary.byStatus.ACTIVE || 0}
            </div>
          </div>
          <div className='panel'>
            <div className='muted' style={{ fontSize: '0.8rem' }}>Onay Bekliyor</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--warn)' }}>
              {data.summary.byStatus.PENDING_CONFIRMATION || 0}
            </div>
          </div>
          {Object.entries(ROLE_LABELS).map(([k, lbl]) => (
            <div key={k} className='panel'>
              <div className='muted' style={{ fontSize: '0.8rem' }}>{lbl}</div>
              <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{data.summary.byRole[k] || 0}</div>
            </div>
          ))}
        </div>
      )}

      <div className='panel' style={{ display: 'grid', gap: '0.85rem' }}>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value=''>Tüm Roller</option>
            {Object.entries(ROLE_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value=''>Tüm Durumlar</option>
            {Object.entries(STATUS_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </select>
          <input
            type='search'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder='E-posta, ad veya kurum ara…'
          />
        </div>

        {error && <p style={{ color: 'var(--danger)', margin: 0 }}>{error}</p>}

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                <th style={{ padding: '0.5rem' }}>E-posta / Ad</th>
                <th style={{ padding: '0.5rem' }}>Rol</th>
                <th style={{ padding: '0.5rem' }}>Durum</th>
                <th style={{ padding: '0.5rem' }}>E-posta İzni</th>
                <th style={{ padding: '0.5rem' }}>18 Yaş Altı / Veli</th>
                <th style={{ padding: '0.5rem' }}>İYS</th>
                <th style={{ padding: '0.5rem' }}>Kaynak</th>
              </tr>
            </thead>
            <tbody>
              {(data?.contacts || []).map((c) => (
                <tr key={c.id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '0.5rem' }}>
                    <div><strong>{c.email}</strong></div>
                    <div className='muted'>{c.fullName || '-'} {c.organizationName ? '· ' + c.organizationName : ''}</div>
                  </td>
                  <td style={{ padding: '0.5rem' }}>{ROLE_LABELS[c.audienceRole] || c.audienceRole}</td>
                  <td style={{ padding: '0.5rem' }}>{STATUS_LABELS[c.status] || c.status}</td>
                  <td style={{ padding: '0.5rem' }}>
                    <div>{c.emailConsentStatus} (v{c.consentVersion})</div>
                    {c.confirmedAt && (
                      <div className='muted' style={{ fontSize: '0.78rem' }}>
                        Onay: {new Date(c.confirmedAt).toLocaleString('tr-TR')}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '0.5rem' }}>
                    {c.isMinor ? (c.guardianName || 'Veli') + ' (' + (c.guardianEmail || '-') + ')' : '—'}
                  </td>
                  <td style={{ padding: '0.5rem' }}>{c.iysStatus}</td>
                  <td style={{ padding: '0.5rem' }}>{c.sourcePage}</td>
                </tr>
              ))}
              {data && data.contacts.length === 0 && (
                <tr>
                  <td colSpan={7} className='muted' style={{ padding: '1rem', textAlign: 'center' }}>
                    Henüz kayıtlı kişi yok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
