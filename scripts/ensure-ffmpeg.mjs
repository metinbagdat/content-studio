/**
 * Makes sure a local ffmpeg binary exists (ffmpeg-static downloads it in its own
 * install step, which silently leaves no binary behind after `--ignore-scripts`,
 * a flaky network, or a restored node_modules).
 *
 *   npm run ffmpeg:ensure
 *
 * Also imported by scripts/ops-daily.mjs so video/audio drains self-heal.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const requireFromRoot = createRequire(resolve(root, 'package.json'))

/** Path to a usable ffmpeg binary, or null. FFMPEG_PATH wins like in lib/media/ffmpegPaths.ts. */
export function ffmpegBinary() {
  const override = process.env.FFMPEG_PATH?.trim()
  if (override && existsSync(override)) return override
  try {
    const p = requireFromRoot('ffmpeg-static')
    return typeof p === 'string' && existsSync(p) ? p : null
  } catch {
    return null
  }
}

/** Download the binary when missing. Returns true when ffmpeg is usable afterwards. */
export function ensureFfmpeg() {
  const found = ffmpegBinary()
  if (found) return true

  const installer = resolve(root, 'node_modules', 'ffmpeg-static', 'install.js')
  if (!existsSync(installer)) {
    console.error('[ffmpeg] ffmpeg-static paketi yok — önce: npm install')
    return false
  }

  console.log('[ffmpeg] binary eksik — ffmpeg-static indiriliyor (tek seferlik, ~80 MB)…')
  const r = spawnSync(process.execPath, [installer], { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) {
    console.error('[ffmpeg] indirme başarısız (ağ/proxy?). Elle: FFMPEG_PATH=C:\\path\\ffmpeg.exe')
    return false
  }
  const ok = Boolean(ffmpegBinary())
  console.log(ok ? `[ffmpeg] hazır: ${ffmpegBinary()}` : '[ffmpeg] indirme bitti ama binary bulunamadı')
  return ok
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isCli) {
  if (ensureFfmpeg()) {
    console.log(`[ffmpeg] OK ${ffmpegBinary()}`)
  } else {
    process.exit(1)
  }
}
