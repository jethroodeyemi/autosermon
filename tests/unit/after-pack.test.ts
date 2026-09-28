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
    await expect(afterPack(await packed(app, { 'resources/bibles/KJV.json': '{}' }))).resolves.toBeUndefined()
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

  it('checks what is copied beside the archive too', async () => {
    await expect(afterPack(await packed(app, { 'resources/s16.wav': '' }))).rejects.toThrow('resources/s16.wav is a recording')
  })
})
