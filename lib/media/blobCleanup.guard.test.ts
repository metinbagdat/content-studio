/**
 * Guard: MediaFile / DerivedContent / ContentSource must not be deleted without cleaning their blobs.
 * A raw prisma delete is allowed only inside a withBlobCleanup(...) call (or the blobCleanup helper itself),
 * and @vercel/blob del() may only be used by the helper and the reviewed-orphan delete script.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '..', '..')
const SKIP_DIR = new Set(['node_modules', '.next', 'legacy', 'dist', 'build', 'coverage', '.git', 'storage', 'blob-r2-out'])

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue
    const p = path.join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !/\.(test|selftest)\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(p)
  }
  return out
}

const files = ['lib', 'scripts', 'apps', 'packages'].flatMap((d) => {
  try {
    return walk(path.join(ROOT, d))
  } catch {
    return []
  }
})
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/')

const DELETE_RE = /\.(mediaFile|derivedContent|contentSource)\.(delete|deleteMany)\s*\(/g
const RAW_SQL_RE = /DELETE\s+FROM\s+["']?(MediaFile|DerivedContent|ContentSource)["']?/gi

function offendersIn(src: string, name: string): string[] {
  const out: string[] = []
  for (const m of src.matchAll(DELETE_RE)) {
    const before = src.slice(Math.max(0, (m.index ?? 0) - 500), m.index)
    if (!/withBlobCleanup\s*\(/.test(before)) out.push(name + ':' + (src.slice(0, m.index).split('\n').length) + ' → ' + m[0])
  }
  for (const m of src.matchAll(RAW_SQL_RE)) out.push(name + ':' + (src.slice(0, m.index).split('\n').length) + ' → raw SQL ' + m[0])
  return out
}

describe('blob cleanup guard', () => {
  it('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files.some((f) => rel(f) === 'lib/media/blobCleanup.ts')).toBe(true)
  })

  it('the detector flags raw deletes and accepts wrapped ones', () => {
    const raw = "await prisma.mediaFile.delete({ where: { id } })"
    const wrapped = "await withBlobCleanup(\n  () => collect(),\n  () => prisma.derivedContent.deleteMany({ where }),\n)"
    const farAway = "await withBlobCleanup(a, b)\n" + 'x'.repeat(700) + "\nawait prisma.contentSource.delete({ where: { id } })"
    expect(offendersIn(raw, 'x.ts')).toHaveLength(1)
    expect(offendersIn(wrapped, 'x.ts')).toHaveLength(0)
    expect(offendersIn(farAway, 'x.ts')).toHaveLength(1)
    expect(offendersIn('await prisma.$executeRawUnsafe(\'DELETE FROM "MediaFile"\')', 'x.ts')).toHaveLength(1)
  })

  it('every MediaFile/DerivedContent/ContentSource delete goes through withBlobCleanup()', () => {
    const offenders = files.flatMap((f) => offendersIn(readFileSync(f, 'utf8'), rel(f)))
    expect(offenders, 'Bu silmeler lib/media/blobCleanup.ts (withBlobCleanup / deleteMediaFileWithBlob / deleteMediaFilesWithBlobs) üzerinden geçmeli:\n' + offenders.join('\n')).toEqual([])
  })

  it('@vercel/blob del() is used only by the cleanup helper the reviewed delete script and the admin delete route deps', () => {
    const allowed = new Set(['lib/media/blobCleanup.ts', 'scripts/blob-delete-orphans.ts', 'lib/blobMigration/adminApiDeps.ts'])
    const offenders = files
      .filter((f) => /import\s*\{[^}]*\bdel\b[^}]*\}\s*from\s*['"]@vercel\/blob['"]|\bdel\s*\}\s*=\s*await\s+import\(\s*['"]@vercel\/blob['"]|\{\s*del\s*\}\s*=\s*await\s+import/.test(readFileSync(f, 'utf8')))
      .map(rel)
      .filter((f) => !allowed.has(f))
    expect(offenders).toEqual([])
  })

  it('blob:inventory needs no R2 settings (it must not touch the R2 module or R2_* vars)', () => {
    const src = readFileSync(path.join(ROOT, 'scripts/blob-inventory.ts'), 'utf8')
    expect(src).not.toMatch(/R2_|blobMigration\/r2|R2Client/)
  })
})
