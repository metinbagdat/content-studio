'use client'

import { useCallback, useEffect, useState } from 'react'
import { DEFAULT_ADMIN_API_KEY } from '@content-studio/core/adminKey'
import { HoverExpandList, HoverExpandRow } from '@/components/admin/HoverExpandList'

type PipelineRow = {
  id: string
  name: string
  status: string
  source?: { id: string; title: string }
  distributionAppliedAt?: string | null
  distributionScheduledCount?: number | null
}

type PreviewSlot = {
  slotIndex: number
  platform: string
  contentKind: string
  dayOffset: number
  scheduledAt: string
  derivativeTitle?: string
  derivativeStatus?: string
  accountReady: boolean
  schedulable: boolean
  skipReason?: string
}

type Preview = {
  pipelineId: string
  sourceTitle: string
  distributionDays: number
  totalSlots: number
  readyCount: number
  pendingApprovalCount: number
  skippedCount: number
  slots: PreviewSlot[]
}

type AdaptiveRow = {
  platform: string
  weekend: boolean
  samples: number
  minSamples: number
  adaptive: boolean
  slots: string[]
}

function headers(key: string, json = false): HeadersInit {
  const h: Record<string, string> = { 'x-admin-key': key }
  if (json) h['Content-Type'] = 'application/json'
  return h
}

export default function CalendarPage() {
  const [adminKey, setAdminKey] = useState('')
  const [posts, setPosts] = useState<any[]>([])
  const [pipelines, setPipelines] = useState<PipelineRow[]>([])
  const [adaptiveSlots, setAdaptiveSlots] = useState<AdaptiveRow[]>([])
  const [weeklyAnalizCta, setWeeklyAnalizCta] = useState<any>(null)
  const [pipelineId, setPipelineId] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [approvedOnly, setApprovedOnly] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const loadPosts = useCallback(async () => {
    if (!adminKey) return
    const res = await fetch('/api/social', { headers: headers(adminKey), cache: 'no-store' })
    if (!res.ok) return
    const data = await res.json()
    const sorted = (data.posts || []).slice().sort((a: any, b: any) => {
      const ta = a.scheduledAt || a.publishedAt || a.createdAt
      const tb = b.scheduledAt || b.publishedAt || b.createdAt
      return new Date(ta).getTime() - new Date(tb).getTime()
    })
    setPosts(sorted)
  }, [adminKey])

  const loadPipelines = useCallback(async () => {
    if (!adminKey) return
    const res = await fetch('/api/scheduling', { headers: headers(adminKey), cache: 'no-store' })
    if (!res.ok) {
      setMsg(`Scheduling API ${res.status}`)
      return
    }
    const data = await res.json()
    setPipelines(data.pipelines || [])
    setAdaptiveSlots(data.adaptiveSlots || [])
    setWeeklyAnalizCta(data.weeklyAnalizCta || null)
  }, [adminKey])

  const load = useCallback(async () => {
    await Promise.all([loadPosts(), loadPipelines()])
  }, [loadPosts, loadPipelines])

  useEffect(() => {
    const saved = localStorage.getItem('cs_admin_key')
    if (saved) setAdminKey(saved)
    else setAdminKey(DEFAULT_ADMIN_API_KEY)
  }, [])

  useEffect(() => {
    if (adminKey) {
      localStorage.setItem('cs_admin_key', adminKey)
      load()
    }
  }, [adminKey, load])

  async function runPreview() {
    if (!pipelineId) {
      setMsg('Pipeline seç')
      return
    }
    setBusy(true)
    setMsg('')
    try {
      const q = new URLSearchParams({
        pipelineId,
        approvedOnly: approvedOnly ? 'true' : 'false',
      })
      const res = await fetch(`/api/scheduling?${q}`, {
        headers: headers(adminKey),
        cache: 'no-store',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      setPreview(data.preview)
      setMsg(
        `Önizleme: ${data.preview.readyCount} hazır · ${data.preview.pendingApprovalCount} onay bekliyor · ${data.preview.skippedCount} atlandı`,
      )
    } catch (e) {
      setPreview(null)
      setMsg(e instanceof Error ? e.message : 'Preview hatası')
    } finally {
      setBusy(false)
    }
  }

  async function applySchedule() {
    if (!pipelineId) {
      setMsg('Pipeline seç')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/scheduling', {
        method: 'POST',
        headers: headers(adminKey, true),
        body: JSON.stringify({
          action: 'apply',
          pipelineId,
          approvedOnly,
          reschedule: false,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      const r = data.result || {}
      setMsg(`Uygulandı: ${r.scheduled ?? 0} zamanlandı · ${r.skipped ?? 0} atlandı` +
        (r.errors?.length ? ` · ${r.errors.length} hata` : ''))
      await loadPosts()
      await runPreview()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Apply hatası')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <h1>Takvim</h1>
      <p className="lead">14 günlük dağıtım önizlemesi + onaylı içerikleri zamanla; planlanan/yayınlanan postlar. Saatler ≥5 metrikli yayından sonra etkileşime göre kayar.</p>

      <div className="keybar">
        <div style={{ flex: 1 }}>
          <label>Admin API key (varsayılan: {DEFAULT_ADMIN_API_KEY})</label>
          <input
            type="password"
            value={adminKey}
            onChange={(e) => setAdminKey(e.target.value)}
            placeholder={DEFAULT_ADMIN_API_KEY}
          />
        </div>
        <button type="button" className="secondary" onClick={load} disabled={busy}>
          Yenile
        </button>
      </div>
      {msg ? <p className="muted">{msg}</p> : null}

      {adaptiveSlots.length ? (
        <section className="panel" style={{ marginBottom: '1.25rem' }}>
          <h2>Öğrenilen saatler (CS-08)</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Hafta içi / sonu ayrı. Adaptive = o dilimde en az 5 yayın + metrik.
          </p>
          <ul className="muted" style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {adaptiveSlots
              .filter((r) => !r.weekend)
              .map((r) => (
                <li key={`${r.platform}-wd`}>
                  {r.platform}: {r.adaptive ? 'adaptive' : `statik (${r.samples}/${r.minSamples})`} ·{' '}
                  {r.slots.join(', ')}
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      <section className="panel" style={{ marginBottom: '1.25rem' }}>
        <h2>Dağıtım takvimi uygula</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Uygulandı mı? Dropdown’da <strong>Uygulandı</strong> rozeti = daha önce «Takvime uygula»
          çalıştı. Alttaki listede <code>SCHEDULED</code> / <code>PUBLISHED</code> gerçek
          zamanlama. Tek checkbox yalnızca «sadece onaylı türev» filtresidir — slot seçimi yok.
        </p>
        <label>COMPLETED pipeline (calendar’lı)</label>
        <select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}>
          <option value="">Seç…</option>
          {pipelines.map((p) => {
            const applied = Boolean(p.distributionAppliedAt)
            const n = p.distributionScheduledCount
            const stamp = p.distributionAppliedAt
              ? new Date(p.distributionAppliedAt).toLocaleString('tr-TR')
              : ''
            return (
              <option key={p.id} value={p.id}>
                {applied ? `✓ Uygulandı (${n ?? '?'} slot · ${stamp}) — ` : '○ Uygulanmadı — '}
                {p.source?.title || p.name || p.id}
              </option>
            )
          })}
        </select>
        {!pipelines.length ? (
          <p className="muted">Calendar’lı tamamlanmış pipeline yok — önce Pipeline çalıştır.</p>
        ) : null}
        {pipelineId ? (
          <p className="muted">
            {(() => {
              const p = pipelines.find((x) => x.id === pipelineId)
              if (!p) return null
              if (p.distributionAppliedAt) {
                return (
                  <span className="badge ok">
                    Uygulandı · {p.distributionScheduledCount ?? '?'} slot ·{' '}
                    {new Date(p.distributionAppliedAt).toLocaleString('tr-TR')}
                  </span>
                )
              }
              return <span className="badge warn">Henüz uygulanmadı — Önizle → Takvime uygula</span>
            })()}
          </p>
        ) : null}
        <label className="row" style={{ margin: '0.75rem 0' }}>
          <input
            type="checkbox"
            checked={approvedOnly}
            onChange={(e) => setApprovedOnly(e.target.checked)}
          />
          <span className="muted">Sadece onaylı türevleri zamanla</span>
        </label>
        <div className="row" style={{ gap: '0.5rem' }}>
          <button
            type="button"
            className="secondary has-info"
            disabled={busy || !pipelineId}
            onClick={runPreview}
            title="Dağıtım slotlarını kaydetmeden gösterir (Uygulanmadı kalır)."
          >
            Önizle
          </button>
          <button
            type="button"
            className="has-info"
            disabled={busy || !pipelineId}
            onClick={applySchedule}
            title="Slotları SCHEDULED olarak yazar; «Zamanlanmışları yayınla» veya Sıradaki adım ile çıkar."
          >
            Takvime uygula
          </button>
        </div>

        {preview ? (
          <div style={{ marginTop: '1rem' }}>
            <p className="muted">
              {preview.sourceTitle} · {preview.distributionDays} gün · {preview.totalSlots} slot
            </p>
            <HoverExpandList>
              {preview.slots.slice(0, 40).map((s) => (
                <HoverExpandRow
                  key={s.slotIndex}
                  summary={
                    <>
                      <span className="badge">{s.platform}</span>
                      <span className="badge">{s.contentKind}</span>
                      <span className={`badge ${s.schedulable ? 'ready' : 'skip'}`}>
                        {s.schedulable ? 'hazır' : 'atla'}
                      </span>
                      <span className="hover-row-line">{s.derivativeTitle || '—'}</span>
                      <span className="muted hover-row-when">+{s.dayOffset}g</span>
                    </>
                  }
                >
                  <div className="muted">
                    {new Date(s.scheduledAt).toLocaleString('tr-TR')}
                    {s.derivativeStatus ? ` · ${s.derivativeStatus}` : ''}
                    {s.skipReason ? ` · ${s.skipReason}` : ''}
                  </div>
                </HoverExpandRow>
              ))}
            </HoverExpandList>
          </div>
        ) : null}
      </section>

      <section data-testid="weekly-analiz-cta" style={{ margin: '1rem 0' }}>
        <h2>Haftalık SM → /analiz CTA (#2153)</h2>
        {weeklyAnalizCta ? (
          <>
            <p className="muted">
              Bu hafta (Pazartesi–Pazar, İstanbul) TikTok / Instagram / YouTube: {weeklyAnalizCta.withAnalizCta} /{' '}
              {weeklyAnalizCta.totalPosts} post /analiz + UTM CTA taşıyor.
              {weeklyAnalizCta.minimum
                ? ` Haftalık minimum: ${weeklyAnalizCta.minimum} — ${weeklyAnalizCta.meetsMinimum ? 'karşılandı' : 'eksik'}.`
                : ' Haftalık minimum (N) tanımlı değil; SM_ANALIZ_WEEKLY_MIN ile ayarlanır.'}
            </p>
            <ul className="muted">
              {(weeklyAnalizCta.rows || []).map((r: any) => (
                <li key={r.platform}>
                  {r.platform}: {r.withAnalizCta} / {r.posts}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">Haftalık CTA özeti yüklenmedi.</p>
        )}
      </section>

      <h2>Planlanan / yayınlanan postlar</h2>
      <HoverExpandList>
        {posts.map((p) => (
          <HoverExpandRow
            key={p.id}
            summary={
              <>
                <span className="badge">{p.platform}</span>
                <span className="badge">{p.status}</span>
                <span className="hover-row-line">{(p.postContent || '').slice(0, 80)}</span>
                <span className="muted hover-row-when">
                  {p.scheduledAt
                    ? new Date(p.scheduledAt).toLocaleString('tr-TR')
                    : p.publishedAt
                      ? new Date(p.publishedAt).toLocaleString('tr-TR')
                      : new Date(p.createdAt).toLocaleString('tr-TR')}
                </span>
              </>
            }
          >
            <div className="pre">{(p.postContent || '').slice(0, 400)}</div>
          </HoverExpandRow>
        ))}
        {!posts.length ? <li className="muted hover-row" style={{ border: 'none', boxShadow: 'none' }}>Henüz post yok</li> : null}
      </HoverExpandList>
    </div>
  )
}
