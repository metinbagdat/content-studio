import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localPathForKey, localSizes, scanLocalDir } from './localBackup'
import { planCopy, verifyBackup } from './copyPlan'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'blob-bk-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('localPathForKey', () => {
  it('keeps the key layout under the backup dir', () => {
    const p = localPathForKey(dir, 'videos/abc.mp4')
    expect(p).toBe(path.join(path.resolve(dir), 'videos', 'abc.mp4'))
  })
  it('rejects traversal and odd keys', () => {
    for (const k of ['../x', 'videos/../../x', '/abs/x', 'a//b', 'a\\b', '', 'videos/a:b.mp4']) {
      expect(() => localPathForKey(dir, k)).toThrow()
    }
  })
})

describe('scanLocalDir + idempotent plan', () => {
  it('lists existing files by key and ignores _summary / .part files', async () => {
    await mkdir(path.join(dir, 'videos'), { recursive: true })
    await writeFile(path.join(dir, 'videos', 'a.mp4'), Buffer.alloc(100))
    await writeFile(path.join(dir, 'videos', 'b.mp4.part'), Buffer.alloc(5))
    await writeFile(path.join(dir, '_backup-summary.txt'), 'x')
    const found = await scanLocalDir(dir)
    expect(found).toEqual([{ key: 'videos/a.mp4', size: 100 }])
  })

  it('skips same size, re-downloads different size, downloads missing; verify matches count + bytes', async () => {
    await mkdir(path.join(dir, 'audio'), { recursive: true })
    await writeFile(path.join(dir, 'audio', 'x.mp3'), Buffer.alloc(50))
    await writeFile(path.join(dir, 'audio', 'y.mp3'), Buffer.alloc(10)) // truncated copy
    const src = [
      { pathname: 'audio/x.mp3', size: 50 },
      { pathname: 'audio/y.mp3', size: 20 },
      { pathname: 'images/z.png', size: 7 },
    ]
    const plan = planCopy(src, await scanLocalDir(dir))
    expect(plan.skipped.map((s) => s.pathname)).toEqual(['audio/x.mp3'])
    expect(plan.toCopy.map((s) => [s.pathname, s.reason])).toEqual([
      ['audio/y.mp3', 'size-mismatch'],
      ['images/z.png', 'missing'],
    ])
    // simulate the downloads
    await writeFile(path.join(dir, 'audio', 'y.mp3'), Buffer.alloc(20))
    await mkdir(path.join(dir, 'images'), { recursive: true })
    await writeFile(path.join(dir, 'images', 'z.png'), Buffer.alloc(7))
    const v = verifyBackup(src, await scanLocalDir(dir))
    expect(v.ok).toBe(true)
    expect(v.blobBytes).toBe(77)
    expect(v.r2MatchBytes).toBe(77)
    // a re-run now has nothing to do
    expect(planCopy(src, await scanLocalDir(dir)).toCopy).toHaveLength(0)
  })
})

describe('localSizes', () => {
  it('returns size or null per key', async () => {
    await mkdir(path.join(dir, 'videos'), { recursive: true })
    await writeFile(path.join(dir, 'videos', 'a.mp4'), Buffer.alloc(9))
    const m = await localSizes(dir, ['videos/a.mp4', 'videos/none.mp4', '../evil'])
    expect(m.get('videos/a.mp4')).toBe(9)
    expect(m.get('videos/none.mp4')).toBeNull()
    expect(m.get('../evil')).toBeNull()
  })
})
