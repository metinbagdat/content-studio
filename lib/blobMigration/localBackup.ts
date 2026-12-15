import { mkdir, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { DstObject } from './copyPlan'

/**
 * Absolute local path for a blob key under dir (Windows-friendly: key "videos/a.mp4" → dir\videos\a.mp4).
 * Rejects anything that could escape dir.
 */
export function localPathForKey(dir: string, key: string): string {
  const segs = key.split('/')
  if (!key || key.startsWith('/') || key.includes('\\') || segs.some((s) => s === '' || s === '.' || s === '..' || /[<>:"|?*\u0000-\u001f]/.test(s))) {
    throw new Error('Güvensiz blob anahtarı: ' + JSON.stringify(key))
  }
  const root = path.resolve(dir)
  const full = path.resolve(root, ...segs)
  if (!full.startsWith(root + path.sep)) throw new Error('Anahtar hedef klasörün dışına çıkıyor: ' + key)
  return full
}

/** Files already in the backup dir as {key,size} (skips our own _summary/_manifest files and *.part temp files). */
export async function scanLocalDir(dir: string): Promise<DstObject[]> {
  const root = path.resolve(dir)
  const out: DstObject[] = []
  async function walk(d: string, prefix: string) {
    let names: string[]
    try {
      names = await readdir(d)
    } catch {
      return
    }
    for (const name of names) {
      const full = path.join(d, name)
      const st = await stat(full)
      if (st.isDirectory()) await walk(full, prefix + name + '/')
      else if (!prefix && name.startsWith('_')) continue
      else if (name.endsWith('.part')) continue
      else out.push({ key: prefix + name, size: st.size })
    }
  }
  await walk(root, '')
  return out
}

export async function ensureParentDir(file: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
}

/** key → size for specific keys (null = missing). Used by the delete script's local verification. */
export async function localSizes(dir: string, keys: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>()
  for (const k of keys) {
    try {
      const st = await stat(localPathForKey(dir, k))
      out.set(k, st.isFile() ? st.size : null)
    } catch {
      out.set(k, null)
    }
  }
  return out
}
