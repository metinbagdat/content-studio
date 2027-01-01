'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { DEFAULT_ADMIN_API_KEY } from '@content-studio/core/adminKey'
import type { ChannelPreviewResult, ChannelStatusCard, OrganicChannelId } from '@/lib/distribution/channels/types'

interface ContentSummary {
  id: string
  title: string
  contentType: string
  status: string
  excerpt: string
  sourceTitle: string
  hasVideoMedia: boolean
  mediaUrls: string[]
  createdAt: string
}

interface AuditEntry {
  id: string
  action: string
  actor: string
  metadata: Record<string, unknown> | null
  createdAt: string
}

interface OverviewPayload {
  channels: ChannelStatusCard[]
  contents: ContentSummary[]
  auditLogs: AuditEntry[]
}

const ROLE_OPTIONS = [
  { value: 'OGRENCI', label: 'Öğrenci (/katil/ogrenci)' },
  { value: 'VELI', label: 'Veli (/katil/veli)' },
  { value: 'OGRETMEN', label: 'Öğretmen (/katil/ogretmen)' },
  { value: 'KURUM', label: 'Kurum / Okul (/katil/kurum)' },
  { value: 'UNIVERSITE', label: 'Üniversite (/katil/universite)' },
] as const

function stateLabel(state: ChannelStatusCard['state']): { text: string; color: string } {
  switch (state) {
    case 'ready':
      return { text: 'Hazır', color: 'var(--ok)' }
    case 'draft_mode':
      return { text: 'Taslak / Özel Mod', color: 'var(--warn)' }
    case 'needs_oauth':
      return { text: 'OAuth Bağlantısı Bekliyor', color: 'var(--warn)' }
    case 'unconfigured':
      return { text: 'Kapalı (Env Eksik)', color: 'var(--muted)' }
    case 'disabled':
      return { text: 'KAPALI (Politika)', color: 'var(--danger)' }
  }
}

export default function AdminDistributionPage() {
  const [adminKey, setAdminKey] = useState('')
  const [data, setData] = useState<OverviewPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [contentId, setContentId] = useState('')
  const [channel, setChannel] = useState<OrganicChannelId>('TELEGRAM')
  const [audienceRole, setAudienceRole] = useState('OGRENCI')
  const [customText, setCustomText] = useState('')
  const [appendLandingLink, setAppendLandingLink] = useState(true)
  const [preview, setPreview] = useState<ChannelPreviewResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionMsg, setActionMsg] = useState<string | null>(null)

  useEffect(() => {
    const saved = localStorage.getItem('cs_admin_key')
    setAdminKey(saved || DEFAULT_ADMIN_API_KEY)
  }, [])

  const load = useCallback(async () => {
    if (!adminKey) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/distribution/organic', {
        headers: { 'x-admin-key': adminKey },
        cache: 'no-store',
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.error || 'API hatası: ' + res.status)
        return
      }
      const payload = (await res.json()) as OverviewPayload
      setData(payload)
      if (!contentId && payload.contents.length > 0) {
        setContentId(payload.contents[0].id)
      }
    } catch {
      setError('Bağlantı hatası oluştu.')
    } finally {
      setLoading(false)
    }
  }, [adminKey, contentId])

  useEffect(() => {
    load()
  }, [load])

  async function runPreview() {
    if (!adminKey || !contentId) return
    setBusy(true)
    setActionMsg(null)
    setError(null)
    try {
      const res = await fetch('/api/admin/distribution/organic/preview', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          derivedContentId: contentId,
          channel,
          audienceRole,
          customText: customText.trim() || undefined,
          appendLandingLink,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(body.error || 'Önizleme alınamadı.')
        return
      }
      setPreview(body.preview)
    } finally {
      setBusy(false)
    }
  }

  async function runPublish(mode: 'publish_now' | 'queue') {
    if (!adminKey || !contentId) return
    setBusy(true)
    setActionMsg(null)
    setError(null)
    try {
      const res = await fetch('/api/admin/distribution/organic/publish', {
        method: 'POST',
        headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          derivedContentId: contentId,
          channel,
          audienceRole,
          mode,
          customText: customText.trim() || undefined,
          appendLandingLink,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(body.error || 'İşlem reddedildi.')
      } else {
        setActionMsg(body.message || 'İşlem tamamlandı.')
      }
      await load()
    } finally {
      setBusy(false)
    }
  }

  const selectedChannelCard = data?.channels.find((c) => c.channel === channel)

  return (
    <section style={{ display: 'grid', gap: '1rem' }}>
      <div className='panel'>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h1 style={{ margin: 0 }}>Organik Sosyal Medya Dağıtımı (Faz 2)</h1>
            <p className='muted' style={{ margin: '0.25rem 0 0' }}>
              Yalnızca sahibin kendi bağlı hesaplarına organik paylaşım. Kişilere DM veya izinsiz mesaj gönderilmez; yeni Vercel cron yoktur.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Link href='/admin/social'>OAuth Hesaplarını Yönet</Link>
            <button type='button' onClick={load} disabled={loading}>
              {loading ? 'Yükleniyor…' : 'Yenile'}
            </button>
          </div>
        </div>
      </div>

      <div className='panel'>
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Kanal Bağlantı Durumu ve Eksik Ortam Değişkenleri</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.75rem' }}>
          {(data?.channels || []).map((c) => {
            const badge = stateLabel(c.state)
            return (
              <div
                key={c.channel}
                style={{
                  padding: '0.85rem',
                  borderRadius: 10,
                  border: '1px solid var(--border)',
                  background: 'var(--card-bg)',
                  display: 'grid',
                  gap: '0.4rem',
                  fontSize: '0.86rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{c.label}</strong>
                  <span style={{ color: badge.color, fontWeight: 600 }}>{badge.text}</span>
                </div>
                {c.connectedAccountName && (
                  <div>Bağlı hesap: <code>{c.connectedAccountName}</code></div>
                )}
                {c.missingEnvVars.length > 0 && (
                  <div>
                    <span className='muted'>Eksik env: </span>
                    {c.missingEnvVars.map((v) => (
                      <code key={v} style={{ marginRight: 6 }}>{v}</code>
                    ))}
                  </div>
                )}
                <div className='muted'>Kota: {c.freeTierLimit}</div>
                <div className='muted'>Gereksinim: {c.approvalRequirement}</div>
                {c.warnings.map((w) => (
                  <div key={w} style={{ color: 'var(--warn)', fontSize: '0.8rem' }}>{w}</div>
                ))}
                {c.oauthConnectPath && c.state === 'needs_oauth' && (
                  <Link href={c.oauthConnectPath} style={{ color: 'var(--accent)', fontWeight: 600 }}>
                    OAuth ile Bağla →
                  </Link>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className='panel' style={{ display: 'grid', gap: '0.85rem' }}>
        <h2 style={{ margin: 0, fontSize: '1.05rem' }}>İçerik Kaydından Önizleme ve Manuel Yayın</h2>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
          <div>
            <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>İçerik Kaydı</label>
            <select value={contentId} onChange={(e) => setContentId(e.target.value)} style={{ width: '100%' }}>
              {(data?.contents || []).map((c) => (
                <option key={c.id} value={c.id}>
                  [{c.contentType}] {c.title.slice(0, 60)} ({c.status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Kanal</label>
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as OrganicChannelId)}
              style={{ width: '100%' }}
            >
              {(data?.channels || []).filter((c) => c.channel !== 'WHATSAPP').map((c) => (
                <option key={c.channel} value={c.channel}>
                  {c.label} — {stateLabel(c.state).text}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>Hedef Kitle / Segment Etiketi</label>
            <select value={audienceRole} onChange={(e) => setAudienceRole(e.target.value)} style={{ width: '100%' }}>
              {ROLE_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label style={{ display: 'block', marginBottom: 4, fontWeight: 600 }}>
            Özel Gönderi Metni (isteğe bağlı — boş bırakılırsa içerik kaydı kullanılır)
          </label>
          <textarea
            rows={3}
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            placeholder='Boş bırakırsanız seçilen DerivedContent metni kullanılır…'
            style={{ width: '100%' }}
          />
        </div>

        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type='checkbox'
            checked={appendLandingLink}
            onChange={(e) => setAppendLandingLink(e.target.checked)}
          />
          <span>Seçilen kitle açılış sayfası bağlantısını (/katil/…) UTM parametreleriyle ekle</span>
        </label>

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button type='button' onClick={runPreview} disabled={busy || !contentId}>
            Önizle
          </button>
          <button
            type='button'
            onClick={() => runPublish('queue')}
            disabled={busy || !contentId || !selectedChannelCard?.configured}
          >
            Kuyruğa Al (Cron&apos;suz)
          </button>
          <button
            type='button'
            onClick={() => runPublish('publish_now')}
            disabled={busy || !contentId || !selectedChannelCard?.configured}
          >
            Şimdi Yayınla
          </button>
        </div>

        {error && <p style={{ color: 'var(--danger)', margin: 0 }}>{error}</p>}
        {actionMsg && <p style={{ color: 'var(--ok)', margin: 0 }}>{actionMsg}</p>}

        {preview && (
          <div
            style={{
              padding: '0.9rem',
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: 'var(--surface-2)',
              display: 'grid',
              gap: '0.5rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem' }}>
              <strong>Önizleme: {preview.label}</strong>
              <span className='muted'>{preview.charCount} / {preview.maxChars} karakter</span>
            </div>
            <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }}>{preview.text}</pre>
            {preview.warnings.map((w) => (
              <div key={w} style={{ color: 'var(--warn)', fontSize: '0.85rem' }}>⚠ {w}</div>
            ))}
            {preview.blockingReasons.map((b) => (
              <div key={b} style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>✕ {b}</div>
            ))}
          </div>
        )}
      </div>

      <div className='panel'>
        <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Son Organik Dağıtım Denetim Kayıtları</h2>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border)' }}>
                <th style={{ padding: '0.45rem' }}>Zaman</th>
                <th style={{ padding: '0.45rem' }}>Olay</th>
                <th style={{ padding: '0.45rem' }}>Kanal / Rol</th>
                <th style={{ padding: '0.45rem' }}>Detay</th>
              </tr>
            </thead>
            <tbody>
              {(data?.auditLogs || []).map((l) => {
                const m = (l.metadata || {}) as Record<string, unknown>
                return (
                  <tr key={l.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '0.45rem' }}>{new Date(l.createdAt).toLocaleString('tr-TR')}</td>
                    <td style={{ padding: '0.45rem' }}><code>{l.action}</code></td>
                    <td style={{ padding: '0.45rem' }}>{String(m.channel || '-')} / {String(m.audienceRole || '-')}</td>
                    <td style={{ padding: '0.45rem' }} className='muted'>
                      {String(m.error || m.platformPostId || m.socialPostId || '-')}
                    </td>
                  </tr>
                )
              })}
              {data && data.auditLogs.length === 0 && (
                <tr>
                  <td colSpan={4} className='muted' style={{ padding: '0.8rem', textAlign: 'center' }}>
                    Henüz organik dağıtım denetim kaydı yok.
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
