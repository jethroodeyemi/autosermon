/**
 * A file or folder the app has just written takes its final name, even while
 * Windows lets something else hold it a moment longer.
 *
 * Installing the speech engine failed with "EPERM: operation not permitted,
 * rename" now and then: the engine is run from the folder it was unpacked
 * into, and the folder was renamed before Windows had let go of it.
 */
import { mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INSTALL_MS, renameWhenFree } from '../../src/main/rename'

const refusals = vi.hoisted(() => ({ codes: [] as string[] }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    rename: async (from: string, to: string) => {
      const code = refusals.codes.shift()
      if (code) throw Object.assign(new Error(`${code}: operation not permitted, rename`), { code })
      return real.rename(from, to)
    }
  }
})

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'autosermon-rename-'))
})
afterEach(async () => {
  refusals.codes = []
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

describe('renaming what was just written', () => {
  it('tries again while the file is held, and leaves nothing under the old name', async () => {
    await writeFile(join(dir, 'a.tmp'), 'new')
    await writeFile(join(dir, 'a'), 'old')
    refusals.codes = ['EPERM', 'EBUSY', 'EACCES']
    await renameWhenFree(join(dir, 'a.tmp'), join(dir, 'a'))
    expect(await readFile(join(dir, 'a'), 'utf8')).toBe('new')
    await expect(readFile(join(dir, 'a.tmp'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('gives up when it is held for longer than the time given, with the reason', async () => {
    await writeFile(join(dir, 'a.tmp'), 'new')
    refusals.codes = Array.from({ length: 50 }, () => 'EBUSY')
    await expect(renameWhenFree(join(dir, 'a.tmp'), join(dir, 'a'), 200)).rejects.toMatchObject({ code: 'EBUSY' })
    expect(refusals.codes.length, 'it was tried once only').toBeLessThan(49)
  })

  it('says at once what waiting cannot help', async () => {
    const started = Date.now()
    await expect(renameWhenFree(join(dir, 'not-there'), join(dir, 'a'), INSTALL_MS)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it.runIf(process.platform === 'win32')('renames a folder once a file in it is let go', async () => {
    const part = join(dir, 'bin.part')
    await mkdir(part)
    await writeFile(join(part, 'engine.dll'), 'x')
    const held = await open(join(part, 'engine.dll'))
    await expect(rename(part, join(dir, 'bin')), 'Windows renames a folder in use').rejects.toMatchObject({ code: 'EPERM' })
    const letGo = setTimeout(() => void held.close(), 300)
    await renameWhenFree(part, join(dir, 'bin'), INSTALL_MS)
    clearTimeout(letGo)
    expect(await readFile(join(dir, 'bin', 'engine.dll'), 'utf8')).toBe('x')
  })
})
