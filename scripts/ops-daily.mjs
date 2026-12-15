/**
 * Daily Content Studio ops checklist (egress-safe).
 *
 * Default: print playbook. Subcommands run prod HTTP (no CS_ALLOW) or one-shot
 * local video drain (CS_ALLOW only for that child process).
 *
 *   npm run ops:daily
 *   npm run ops:daily -- status
 *   npm run ops:daily -- social
 *   npm run ops:daily -- social:LINKEDIN
 *   npm run ops:daily -- video -- --limit=5 --type=SHORT_VIDEO_SCRIPT --approve
 *   npm run ops:daily -- audio              (missing podcast MP3s; --dry-run to list)
 *   npm run ops:daily -- drain              (audio + Arı short + Arı long; --approve optional)
 *   npm run ops:daily -- media-status
 *   npm run ops:daily -- health             (podcast kalite raporu, salt-okunur)
 *   npm run ops:daily -- triage -- --apply  (kapıyı geçemeyen IN_REVIEW → Arı, tekrarlar → REJECTED)
 *   npm run ops:daily -- triage -- --regenerate --limit=3   (LLM ile yeniden üret; Groq)
 *   npm run ops:daily -- queue                               (otomatik: regenerate → ses → TPD bekle → devam)
 *   npm run ops:daily -- queue -- --limit=4 --max-hours=12
 *
 * Env:
 *   ADMIN_API_KEY  — Vercel production admin key (status/social/media)
 *   PROD_URL       — default https://studio.egitim.today
 *   BLOB_READ_WRITE_TOKEN — from .env for video drain
 *
 * Never leave CS_ALLOW_SUPABASE_WORKER set in the parent shell after video.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ensureFfmpeg } from './ensure-ffmpeg.mjs'

const root = resolve(import.meta.dirname, '..')

function readEnvFile(name) {
  const p = resolve(root, name)
  if (!existsSync(p)) return {}
  const out = {}
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    if (!line || line.trim().startsWith('#')) continue
    const i = line.indexOf('=')
    if (i < 0) continue
    const k = line.slice(0, i).trim()
    let v = line.slice(i + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    if (v && !/SENSITIVE/i.test(v)) out[k] = v
  }
  return out
}

const localEnvEarly = readEnvFile('.env')
const key = process.env.ADMIN_API_KEY || localEnvEarly.ADMIN_API_KEY || ''
const base = process.env.PROD_URL || localEnvEarly.PROD_URL || 'https://studio.egitim.today'
const cmd = process.argv[2] || 'help'
const passthrough = process.argv.slice(3)

function printPlaybook() {
  console.log(`Content Studio — günlük ops (Hobby egress güvenli)

Sıra:
  1) Onay          studio.egitim.today /admin/review  (temiz Onay; Arı engellemez)
  2) Arı + MP3     npm run ops:daily -- drain            (tek komut: podcast MP3 + Arı short + Arı long)
                   npm run ops:daily -- drain -- --approve   (Arı videoları üretilince onayla)
                   Tek tek: audio [-- --dry-run] | video -- --limit=10 --type=SHORT_VIDEO_SCRIPT --approve
                   (yerel ffmpeg otomatik indirilir → Blob; CS_ALLOW yalnız child process’te)
  3) Sosyal sync   npm run ops:daily -- social
                   (prod HTTP; CS_ALLOW yok — LI/FB bulk; X kredi yoksa atlanır)
  4) YT SEO        npm run ops:daily -- youtube-seo
                   (Blob URL hazır long-form)
  4b) Kalite       npm run ops:daily -- health      (kapı kararı + kısa/tekrarlı podcast raporu)
                   npm run ops:daily -- triage -- --apply | --regenerate --limit=3
                   npm run ops:daily -- queue -- --limit=4 --max-hours=12
                   (Groq kotası bitince bekler, seslendiri, sırayla devam — OpenAI yok)
  5) Pinterest     Trial Standard onayına kadar production Pin yok

Kurallar:
  · Günlük browse / npm run dev → Docker localhost:5434 (CS_ALLOW yok)
  · npm run worker:loop + Supabase → YAPMA (Hobby egress)
  · Video one-shot bitince parent shell’de CS_ALLOW bırakılmaz

Komutlar: help | status | social | social:PLATFORM | youtube-seo | media-status | video | audio | drain | health | triage | queue
`)
}

async function api(path, { method = 'GET', body } = {}) {
  if (!key) {
    console.error('ADMIN_API_KEY gerekli (.env veya Vercel Production admin key)')
    process.exit(1)
  }
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'x-admin-key': key,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text.slice(0, 400) }
  }
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(json).slice(0, 400)}`)
  return json
}

/** Best-effort API — logs and returns null on timeout/5xx so social can continue. */
async function apiSoft(path, opts = {}) {
  try {
    return await api(path, opts)
  } catch (err) {
    console.error(`[ops:daily] ${path} atlandı:`, err instanceof Error ? err.message.slice(0, 200) : err)
    return null
  }
}

/** Prod DB + Blob env for a local one-shot drain. CS_ALLOW lives only in the child env. */
function prodDrainEnv() {
  const prodPull = readEnvFile('.env.prod.pull')
  const localEnv = readEnvFile('.env')
  // Prefer .env.prod.pull over a leftover shell DATABASE_URL=localhost:5434
  const fromEnv = process.env.DATABASE_URL || ''
  const databaseUrl =
    fromEnv && !/localhost:5434/i.test(fromEnv) && !/SENSITIVE/i.test(fromEnv)
      ? fromEnv
      : prodPull.DATABASE_URL || ''
  // vercel env pull may write BLOB_READ_WRITE_TOKEN=[SENSITIVE]; never use that.
  const blobRaw =
    process.env.BLOB_READ_WRITE_TOKEN || localEnv.BLOB_READ_WRITE_TOKEN || prodPull.BLOB_READ_WRITE_TOKEN || ''
  const blob = /SENSITIVE/i.test(blobRaw) ? localEnv.BLOB_READ_WRITE_TOKEN || '' : blobRaw
  if (!blob) {
    console.error('BLOB_READ_WRITE_TOKEN gerekli (.env). vercel env pull placeholder ([SENSITIVE]) kullanılmaz.')
    process.exit(1)
  }

  if (!databaseUrl || /localhost:5434/i.test(databaseUrl) || /SENSITIVE/i.test(databaseUrl)) {
    console.error(
      'prod DATABASE_URL gerekli. Önce: npx vercel env pull .env.prod.pull --environment=production',
    )
    process.exit(1)
  }

  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    DIRECT_URL: process.env.DIRECT_URL || prodPull.DIRECT_URL || databaseUrl,
    CS_ALLOW_SUPABASE_WORKER: '1',
    BLOB_READ_WRITE_TOKEN: blob,
  }
  delete env.BLOB_STORE_ID
  delete env.VERCEL_OIDC_TOKEN
  return env
}

/** One local drain script as a child process (ffmpeg self-heals first). Returns its exit code. */
function runLocalDrain(label, script, args, { needsFfmpeg = true, timeoutMs } = {}) {
  // BLOB_UPLOADS_PAUSED=1: bulk drains that upload to Vercel Blob are skipped (read-only 'health' still runs;
  // 'triage' is skipped only when it can re-voice, i.e. with --regenerate).
  const paused = ['1', 'true', 'yes'].includes((process.env.BLOB_UPLOADS_PAUSED || '').trim().toLowerCase())
  const uploadsToBlob = label !== 'health' && !(label === 'triage' && !args.includes('--regenerate'))
  if (paused && uploadsToBlob) {
    console.log('[ops:daily ' + label + '] BLOB_UPLOADS_PAUSED=1 — Blob yüklemesi duraklatıldı, adım atlandı')
    return 0
  }
  if (needsFfmpeg && !ensureFfmpeg()) {
    console.error(`[ops:daily ${label}] ffmpeg yok — durduruldu`)
    return 1
  }
  const env = prodDrainEnv()
  console.log(`[ops:daily ${label}] CS_ALLOW=1 only in child; Blob OIDC cleared when RW token set`)
  const timeout =
    typeof timeoutMs === 'number'
      ? timeoutMs
      : Number(process.env.OPS_DRAIN_STEP_TIMEOUT_MIN || 60) * 60_000
  const r = spawnSync('npx', ['tsx', '--env-file=.env', script, ...args], {
    cwd: root,
    env,
    stdio: 'inherit',
    shell: true,
    // Safety net: a stuck step must not block the whole drain forever (queue overrides).
    timeout,
  })
  if (r.error?.code === 'ETIMEDOUT') console.error(`[ops:daily ${label}] zaman aşımı — adım sonlandırıldı`)
  return r.status ?? 1
}

function runVideoDrain() {
  const args = [...passthrough]
  if (!args.some((a) => a.startsWith('--limit='))) args.push('--limit=5')
  const code = runLocalDrain('video', 'scripts/prod-video-drain.ts', args)
  if (code !== 0) process.exit(code)
  console.log('[ops:daily video] done — parent CS_ALLOW untouched; Docker’a dön (.env localhost:5434)')
}

function runAudioDrain() {
  const args = [...passthrough]
  if (!args.some((a) => a.startsWith('--limit='))) args.push('--limit=20')
  const code = runLocalDrain('audio', 'scripts/prod-audio-drain.ts', args)
  if (code !== 0) process.exit(code)
  console.log('[ops:daily audio] done — parent CS_ALLOW untouched; Docker’a dön (.env localhost:5434)')
}

/** Podcast MP3 → Arı short videos → Arı long videos. Approval stays opt-in (--approve). */
function runFullDrain() {
  const approve = passthrough.includes('--approve') ? ['--approve'] : []
  const steps = [
    ['audio', 'scripts/prod-audio-drain.ts', ['--limit=20']],
    ['video:short', 'scripts/prod-video-drain.ts', ['--limit=10', '--type=SHORT_VIDEO_SCRIPT', ...approve]],
    ['video:long', 'scripts/prod-video-drain.ts', ['--limit=2', '--type=VIDEO_SCRIPT', ...approve]],
  ]
  const results = steps.map(([label, script, args]) => [label, runLocalDrain(label, script, args)])
  console.log(
    '[ops:daily drain] özet:',
    results.map(([l, c]) => `${l}=${c === 0 ? 'ok' : `exit ${c}`}`).join(' · '),
  )
  if (results.some(([, c]) => c !== 0)) process.exit(1)
  console.log('[ops:daily drain] done — parent CS_ALLOW untouched; Docker’a dön (.env localhost:5434)')
}

async function main() {
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printPlaybook()
    return
  }

  if (cmd === 'status') {
    const social = await api('/api/social')
    const d = social.diagnostics || social
    console.log(JSON.stringify({ host: base, diagnostics: d }, null, 2))
    return
  }

  if (cmd === 'media-status') {
    const j = await api('/api/media?needsAudio=1')
    const n = Array.isArray(j.pending) ? j.pending.length : Array.isArray(j.items) ? j.items.length : null
    console.log(JSON.stringify({ needsAudioHint: n, sample: j }, null, 2))
    return
  }

  if (cmd === 'social') {
    // sync-drafts often hits Vercel Hobby FUNCTION_INVOCATION_TIMEOUT — soft-fail and continue bulk.
    console.log('[ops:daily social] sync-drafts…')
    const sync = await apiSoft('/api/social', { method: 'POST', body: { action: 'sync-drafts' } })
    if (sync) console.log(JSON.stringify(sync, null, 2))
    for (const platform of ['LINKEDIN', 'FACEBOOK']) {
      console.log(`[ops:daily social] bulk:${platform}…`)
      const bulk = await apiSoft('/api/social', {
        method: 'POST',
        body: { action: 'bulk-publish', platform, includeDryRun: false, limit: 8 },
      })
      if (bulk) console.log(JSON.stringify(bulk, null, 2))
    }
    console.log('[ops:daily social] X/Pinterest atlandı (kredi / Trial). İstersen: social:TWITTER')
    return
  }

  if (cmd.startsWith('social:')) {
    const platform = cmd.slice('social:'.length).toUpperCase()
    console.log(
      JSON.stringify(
        await api('/api/social', {
          method: 'POST',
          body: { action: 'bulk-publish', platform, includeDryRun: false, limit: 8 },
        }),
        null,
        2,
      ),
    )
    return
  }

  if (cmd === 'youtube-seo') {
    console.log(
      JSON.stringify(
        await api('/api/social', {
          method: 'POST',
          body: {
            action: 'youtube-sync',
            limit: 5,
            maxPublish: 1,
            preferLongForm: true,
            generateVideo: false,
            requireDurableVideo: true,
            schedule: true,
            publishNow: true,
          },
        }),
        null,
        2,
      ),
    )
    return
  }

  if (cmd === 'video') {
    runVideoDrain()
    return
  }

  if (cmd === 'audio') {
    runAudioDrain()
    return
  }

  if (cmd === 'drain') {
    runFullDrain()
    return
  }

  if (cmd === 'health' || cmd === 'triage') {
    // health = read-only report; triage forwards --apply / --regenerate / --limit=N.
    const args = cmd === 'health' ? [] : [...passthrough]
    const code = runLocalDrain(cmd, 'scripts/prod-podcast-health.ts', args, { needsFfmpeg: false })
    if (code !== 0) process.exit(code)
    console.log(`[ops:daily ${cmd}] done — parent CS_ALLOW untouched`)
    return
  }

  if (cmd === 'queue') {
    // Auto: regenerate batches → Edge TTS for passers → sleep on Groq TPD → continue.
    const maxH = Number((passthrough.find((a) => a.startsWith('--max-hours=')) || '--max-hours=12').split('=')[1]) || 12
    const args = ['--queue', ...passthrough]
    if (!args.some((a) => a.startsWith('--limit='))) args.push('--limit=4')
    if (!args.some((a) => a.startsWith('--max-hours='))) args.push(`--max-hours=${maxH}`)
    const code = runLocalDrain('queue', 'scripts/prod-podcast-health.ts', args, {
      needsFfmpeg: true, // re-voice uses ffmpeg/jingles
      timeoutMs: (maxH + 1) * 3_600_000,
    })
    if (code !== 0) process.exit(code)
    console.log('[ops:daily queue] done — parent CS_ALLOW untouched')
    return
  }

  console.error('Unknown cmd:', cmd)
  printPlaybook()
  process.exit(1)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
