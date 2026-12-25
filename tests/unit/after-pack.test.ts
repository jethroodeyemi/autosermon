/**
 * The packaged app holds the app and nothing else.
 *
 * scripts/after-pack.cjs runs after every electron-builder pack. The first
 * packaged build carried a church's recorded services, API keys and the
 * website's source inside app.asar; these build small archives both ways and
 * check the guard refuses the one and passes the other.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar') as { createPackage: (src: string, dest: string) => Promise<void> }

/** A Bible of one verse, and its hash in the place of the real one's: the real file is not in the repository. */
const bible = (t: string): string => JSON.stringify({ verses: [{ b: 1, c: 1, v: 1, t }] })
const kjv = require('../../scripts/kjv-text.cjs') as { KJV_SHA256: string; textHash: (verses: unknown) => string }
kjv.KJV_SHA256 = kjv.textHash(JSON.parse(bible('In the beginning')).verses)

const { default: afterPack } = require('../../scripts/after-pack.cjs') as {
  default: (context: unknown) => Promise<void>
}

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** A packed Windows app whose archive holds `files`, and whose resources folder holds `beside`. */
const packed = async (files: Record<string, string>, beside: Record<string, string> = {}): Promise<unknown> => {
  const root = mkdtempSync(join(tmpdir(), 'autosermon-afterpack-'))
  made.push(root)
  const src = join(root, 'src')
  const put = (base: string, entries: Record<string, string>): void => {
    for (const [path, body] of Object.entries(entries)) {
      mkdirSync(dirname(join(base, path)), { recursive: true })
      writeFileSync(join(base, path), body)
    }
  }
  put(src, files)
  const resources = join(root, 'win-unpacked', 'resources')
  mkdirSync(resources, { recursive: true })
  await asar.createPackage(src, join(resources, 'app.asar'))
  put(resources, beside)
  return { appOutDir: join(root, 'win-unpacked'), electronPlatformName: 'win32', packager: { appInfo: { productFilename: 'AutoSermon' } } }
}

const app = { 'package.json': '{}', 'out/main/index.js': '', 'node_modules/ws/index.js': '' }

describe('the packaged app', () => {
  it('passes when it is the app', async () => {
    await expect(afterPack(await packed(app, { 'resources/bibles/KJV.json': bible('In the beginning') }))).resolves.toBeUndefined()
  })

  it('is refused with anything else at the top of the archive', async () => {
    await expect(afterPack(await packed({ ...app, 'web/src/page.tsx': '' }))).rejects.toThrow('holds /web')
  })

  it('is refused with secrets, caches or recordings anywhere in it', async () => {
    await expect(afterPack(await packed({ ...app, 'out/.env.production': 'KEY=1' }))).rejects.toThrow('secrets or cache')
    await expect(afterPack(await packed({ ...app, 'node_modules/x/.secrets/do.token': 't' }))).rejects.toThrow('secrets or cache')
    await expect(afterPack(await packed({ ...app, 'out/.cache/runs/a.json': '' }))).rejects.toThrow('secrets or cache')
    await expect(afterPack(await packed({ ...app, 'out/renderer/service.wav': '' }))).rejects.toThrow('a recording')
  })

  it('is refused without the bundled Bible', async () => {
    await expect(afterPack(await packed(app))).rejects.toThrow('no bundled Bible')
  })

  it.each([
    ['another text', bible('At the start')],
    ['nothing in it', '{}'],
    ['half a file', bible('In the beginning').slice(0, 20)]
  ])('is refused with %s in its Bible', async (_name, body) => {
    await expect(afterPack(await packed(app, { 'resources/bibles/KJV.json': body }))).rejects.toThrow('KJV.json is not the text the app carries')
  })

  it('checks what is copied beside the archive too', async () => {
    await expect(afterPack(await packed(app, { 'resources/s16.wav': '' }))).rejects.toThrow('resources/s16.wav is a recording')
  })
})
