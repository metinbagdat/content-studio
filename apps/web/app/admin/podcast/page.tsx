'use client'

import { useCallback, useEffect, useState } from 'react'
import { upload } from '@vercel/blob/client'
import { DEFAULT_ADMIN_API_KEY } from '@content-studio/core/adminKey'

type Audio = {
  url: string
  mimeType: string
  sizeBytes: number | null
  durationSeconds: number | null
  storage: string
}

type Item = {
  id: string
  title: string
  status: string
  audioFile: string | null
  duration: string | null
  seriesOrder: number | null
  audio: Audio | null
}

type ListResponse = {
  storage: string
  blobClientUpload: boolean
  maxBytes: number
  feedUrl: string
  items: Item[]
}

function fmtSize(n: number | null | undefined) {
  if (!n) return '—'
  return (n / 1024 / 1024).toFixed(2) + ' MB'
}

function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const el = document.createElement('audio')
    const url = URL.createObjectURL(file)
    el.preload = 'metadata'
    el.onloadedmetadata = () => {
      URL.revokeObjectURL(url)
      resolve(Number.isFinite(el.duration) ? Math.round(el.duration) : null)
    }
    el.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    el.src = url
  })
}

export default function AdminPodcastPage() {
  const [adminKey, setAdminKey] = useState('')
  const [data, setData] = useState<ListResponse | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [external, setExternal] = useState<Record<string, { url: string; size: string }>>({})

  useEffect(() => {
    setAdminKey(localStorage.getItem('cs_admin_key') || DEFAULT_ADMIN_API_KEY)
  }, [])

  const load = useCallback(async () => {
    if (!adminKey) return
    const res = await fetch('/api/podcast/audio', { headers: { 'x-admin-key': adminKey }, cache: 'no-store' })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      setMsg('Liste alınamadı: ' + (json.error || res.status))
      return
    }
    setData(json)
  }, [adminKey])

  useEffect(() => {
    void load()
  }, [load])

  async function attach(id: string, body: Record<string, unknown>) {
    const res = await fetch('/api/podcast/audio', {
      method: 'POST',
      headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...body }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || String(res.status))
  }

  async function onFile(item: Item, file: File | undefined) {
    if (!file) return
    setBusy(item.id)
    setMsg('')
    try {
      if (!/\.mp3$/i.test(file.name) && file.type !== 'audio/mpeg') throw new Error('Yalnız MP3 dosyası')
      if (data && file.size > data.maxBytes) throw new Error('Dosya sınırı aşıyor')
      const durationSeconds = await readDuration(file)
      const blob = await upload('podcast-audio/' + item.id + '/' + file.name, file, {
        access: 'public',
        handleUploadUrl: '/api/podcast/audio/client-upload',
        clientPayload: JSON.stringify({
          contentId: item.id,
          sizeBytes: file.size,
          durationSeconds,
          originalFilename: file.name,
        }),
        headers: { 'x-admin-key': adminKey },
        contentType: 'audio/mpeg',
      })
      await attach(item.id, {
        url: blob.url,
        pathname: blob.pathname,
        storage: 'vercel-blob',
        mimeType: 'audio/mpeg',
        sizeBytes: file.size,
        durationSeconds,
        originalFilename: file.name,
      })
      setMsg(item.title + ': ses yüklendi ve bağlandı (durum değişmedi).')
      await load()
    } catch (err) {
      setMsg('Hata: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setBusy(null)
    }
  }

  async function onExternal(item: Item) {
    const ext = external[item.id]
    if (!ext?.url) return
    setBusy(item.id)
    setMsg('')
    try {
      await attach(item.id, {
        url: ext.url.trim(),
        storage: 'external',
        mimeType: 'audio/mpeg',
        sizeBytes: ext.size ? Number(ext.size) : undefined,
        originalFilename: item.audioFile || undefined,
      })
      setMsg(item.title + ': harici ses adresi bağlandı (durum değişmedi).')
      await load()
    } catch (err) {
      setMsg('Hata: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setBusy(null)
    }
  }

  async function onDetach(item: Item) {
    if (!confirm('Ses bağlantısı kaldırılsın mı? (Blob dosyası silinmez)')) return
    setBusy(item.id)
    try {
      const res = await fetch('/api/podcast/audio?id=' + item.id, { method: 'DELETE', headers: { 'x-admin-key': adminKey } })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || String(res.status))
      await load()
    } catch (err) {
      setMsg('Hata: ' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setBusy(null)
    }
  }

  return (
    <main style={{ padding: 24, maxWidth: 1100 }}>
      <h1>Podcast sesleri</h1>
      <p>
        PODCAST_SCRIPT kayıtlarına MP3 bağlar. Kayıt durumu değişmez; RSS feed yalnız <b>PUBLISHED</b> ve sesi bağlı
        bölümleri listeler. Feed: {data ? <a href="/podcast.xml">{data.feedUrl}</a> : '…'}
      </p>
      {data && (
        <p>
          Depo: <b>{data.storage}</b> · Blob istemci yüklemesi: <b>{data.blobClientUpload ? 'açık' : 'kapalı'}</b> · üst
          sınır: {fmtSize(data.maxBytes)}
        </p>
      )}
      {msg && <p role="status">{msg}</p>}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th align="left">#</th>
            <th align="left">Başlık</th>
            <th align="left">Durum</th>
            <th align="left">Ses</th>
            <th align="left">MP3 yükle (Blob)</th>
            <th align="left">Harici URL</th>
          </tr>
        </thead>
        <tbody>
          {(data?.items || []).map((item) => (
            <tr key={item.id} style={{ borderTop: '1px solid #ddd', verticalAlign: 'top' }}>
              <td>{item.seriesOrder ?? ''}</td>
              <td>
                {item.title}
                <br />
                <small>{item.id}</small>
              </td>
              <td>{item.status}</td>
              <td>
                {item.audio ? (
                  <>
                    <a href={item.audio.url} target="_blank" rel="noreferrer">
                      {item.audio.storage}
                    </a>{' '}
                    · {fmtSize(item.audio.sizeBytes)} · {item.audio.durationSeconds ?? '—'} sn{' '}
                    <button disabled={busy === item.id} onClick={() => onDetach(item)}>
                      Kaldır
                    </button>
                    <br />
                    <audio controls preload="none" src={item.audio.url} style={{ width: 220 }} />
                  </>
                ) : (
                  'bağlı değil'
                )}
              </td>
              <td>
                <input
                  type="file"
                  accept="audio/mpeg,.mp3"
                  disabled={busy === item.id || !data?.blobClientUpload}
                  onChange={(e) => onFile(item, e.target.files?.[0])}
                />
              </td>
              <td>
                <input
                  placeholder="https://…/bolum.mp3"
                  value={external[item.id]?.url || ''}
                  onChange={(e) => setExternal({ ...external, [item.id]: { url: e.target.value, size: external[item.id]?.size || '' } })}
                  style={{ width: 200 }}
                />
                <input
                  placeholder="boyut (bayt)"
                  value={external[item.id]?.size || ''}
                  onChange={(e) => setExternal({ ...external, [item.id]: { url: external[item.id]?.url || '', size: e.target.value } })}
                  style={{ width: 100 }}
                />
                <button disabled={busy === item.id} onClick={() => onExternal(item)}>
                  Bağla
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  )
}
