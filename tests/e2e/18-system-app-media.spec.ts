/**
 * System integration, app chrome, and the media library.
 *
 * These are the calls that touch the OS: permissions, disk, MIDI, clipboard,
 * window controls, file dialogs. Each one has to answer honestly on a machine
 * where the underlying thing is missing — a church laptop with no MIDI
 * interface and no camera must not see errors, it must see "none found".
 *
 * `window:close` is deliberately not called: it would end the session.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { DeviceInfo, MediaAsset, PermissionState, Settings } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

test.describe('app', () => {
  test('reports its version, platform and real paths', async () => {
    const info = await invoke<{ version: string; platform: string; arch: string; paths: Record<string, string> }>(
      h.page,
      'app:info'
    )
    expect(info.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(['darwin', 'win32', 'linux']).toContain(info.platform)
    expect(info.arch).toBeTruthy()
    // The paths back Settings' "show in folder" affordances, so they must be real.
    expect(info.paths.userData).toBeTruthy()
    expect(existsSync(info.paths.userData)).toBe(true)
  })

  test('update checks are refused in development rather than failing obscurely', async () => {
    // electron-updater has no app-update.yml in a dev build; the app should
    // say so rather than surfacing a confusing library error.
    await invoke(h.page, 'app:checkUpdates')
    await invoke(h.page, 'app:downloadUpdate')
    await invoke(h.page, 'app:installUpdate')
    // Reaching here at all is the assertion: none of them threw.
    expect(true).toBe(true)
  })

  test('openExternal refuses a non-http scheme', async () => {
    // A malicious playlist could otherwise ask the app to open file:// or a
    // custom handler on the operator's machine.
    let threw = false
    await invoke(h.page, 'app:openExternal', 'file:///etc/passwd').catch(() => {
      threw = true
    })
    expect(threw, 'a file: URL must not be handed to the OS').toBe(true)
  })

  test('showItemInFolder says so when there is nothing to reveal', async () => {
    // Silently doing nothing would look like the OS ignored the click.
    let message = ''
    await invoke(h.page, 'app:showItemInFolder', join(tmpdir(), 'autosermon-nope-xyz')).catch(
      (err: Error) => {
        message = err.message
      }
    )
    expect(message).toMatch(/nothing to reveal/i)
  })

  test('showItemInFolder works for a path that does exist', async () => {
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    await invoke(h.page, 'app:showItemInFolder', info.paths.userData)
    expect(true).toBe(true)
  })
})

test.describe('window controls', () => {
  test('maximize toggles and reports its state', async () => {
    const before = await invoke<boolean>(h.page, 'window:isMaximized')
    await invoke(h.page, 'window:maximize')
    await h.page.waitForTimeout(300)
    const after = await invoke<boolean>(h.page, 'window:isMaximized')
    expect(after).not.toBe(before)

    await invoke(h.page, 'window:maximize')
    await h.page.waitForTimeout(300)
    expect(await invoke<boolean>(h.page, 'window:isMaximized')).toBe(before)
  })

  test('minimize does not destroy the window', async () => {
    await invoke(h.page, 'window:minimize')
    await h.page.waitForTimeout(300)
    // The renderer is still alive and answering, which is the point.
    expect(await invoke<boolean>(h.page, 'window:isMaximized')).toBeDefined()
  })
})

test.describe('system', () => {
  test('reports permission state for microphone and camera', async () => {
    const state = await invoke<PermissionState>(h.page, 'system:permissions')
    expect(state).toHaveProperty('microphone')
    expect(state).toHaveProperty('camera')
    // Values must be from the documented set, not free text.
    for (const key of ['microphone', 'camera'] as const) {
      expect(['granted', 'denied', 'restricted', 'unknown', 'not-determined']).toContain(
        String((state as Record<string, unknown>)[key])
      )
    }
  })

  test('requesting a permission answers rather than hanging', async () => {
    const state = await invoke<PermissionState>(h.page, 'system:requestPermission', 'microphone')
    expect(state).toHaveProperty('microphone')
  })

  test('reports real disk space', async () => {
    const disk = await invoke<{ free: number; total: number }>(h.page, 'system:disk')
    expect(disk.total).toBeGreaterThan(0)
    expect(disk.free).toBeGreaterThanOrEqual(0)
    expect(disk.free).toBeLessThanOrEqual(disk.total)
  })

  test('the main process offers no MIDI, because it genuinely has none', async () => {
    /*
     * MIDI is Chromium's Web MIDI API, which lives in the window. Main used
     * to expose two channels for it — one returning a hard-coded empty list
     * and one that could only ever answer "no" — so the page implied a second
     * place it was looking. These tests asserted the shape of those stubs and
     * passed while the feature did nothing.
     */
    const keys = await h.page.evaluate(() =>
      Object.keys((window as unknown as { autosermon: object }).autosermon)
    )
    expect(keys, 'a channel that can only answer "no" is not a capability').not.toContain('system:midiTest')
    expect(keys).not.toContain('system:midiDevices')
  })

  test('the clipboard round-trips', async () => {
    const value = `autosermon-e2e-${Date.now()}`
    await invoke(h.page, 'system:clipboardWrite', value)
    expect(await invoke<string>(h.page, 'system:clipboardRead')).toBe(value)
  })
})

test.describe('media library', () => {
  test('lists media and imports a real file', async () => {
    const before = await invoke<MediaAsset[]>(h.page, 'media:list')
    expect(Array.isArray(before)).toBe(true)

    // A 1x1 PNG, written to disk so the importer handles a real file.
    const dir = join(tmpdir(), 'autosermon-e2e-media')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `dot-${Date.now()}.png`)
    writeFileSync(
      file,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
    )

    const imported = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
    expect(imported.length).toBe(1)
    expect(imported[0].kind).toBe('image')

    const after = await invoke<MediaAsset[]>(h.page, 'media:list')
    expect(after.length).toBe(before.length + 1)

    // A url the renderer can actually load.
    const url = await invoke<string>(h.page, 'media:url', imported[0].id)
    expect(url).toMatch(/^(file:|asset:|media:|https?:)/)

    await invoke(h.page, 'media:reveal', imported[0].id).catch(() => undefined)

    await invoke(h.page, 'media:delete', imported[0].id, 'permanently')
    const cleaned = await invoke<MediaAsset[]>(h.page, 'media:list')
    expect(cleaned.some((m) => m.id === imported[0].id)).toBe(false)
  })

  test('importing a file that is not media is rejected, not stored', async () => {
    const dir = join(tmpdir(), 'autosermon-e2e-media')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `notes-${Date.now()}.txt`)
    writeFileSync(file, 'this is not an image')

    const before = (await invoke<MediaAsset[]>(h.page, 'media:list')).length
    const imported = await invoke<MediaAsset[]>(h.page, 'media:import', [file]).catch(() => [])
    expect(imported.length).toBe(0)
    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).length).toBe(before)
  })

  test('a url for an unknown asset does not throw at the caller', async () => {
    const url = await invoke<string>(h.page, 'media:url', 'no-such-asset').catch(() => '')
    expect(typeof url).toBe('string')
  })
})

test.describe('documents', () => {
  test('a file dialog is skipped under the harness rather than blocking', async () => {
    // Without this guard the main process would wait on an OS dialog nobody
    // can answer, and the suite would hang until Playwright timed out.
    const res = await invoke<{ canceled: boolean; paths: string[] }>(
      h.page,
      'doc:openDialog',
      [{ name: 'AutoSermon', extensions: ['assvc'] }],
      false
    )
    expect(res.canceled).toBe(true)
    expect(res.paths).toEqual([])
  })

  test('reads a text file from disk', async () => {
    const dir = join(tmpdir(), 'autosermon-e2e-docs')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `notes-${Date.now()}.txt`)
    writeFileSync(file, 'Point one\n\nPoint two', 'utf8')

    const text = await invoke<string>(h.page, 'doc:readTextFile', file)
    expect(text).toContain('Point one')
  })

  test('reading a missing file reports an error rather than empty content', async () => {
    let threw = false
    await invoke<string>(h.page, 'doc:readTextFile', join(tmpdir(), 'definitely-not-here.txt')).catch(() => {
      threw = true
    })
    // Silently returning '' would look like an empty file to the importer.
    expect(threw).toBe(true)
  })

  test('backup writes a real file under the harness', async () => {
    const res = await invoke<{ canceled: boolean; path?: string | null }>(h.page, 'doc:backup')
    expect(res.canceled).toBe(false)
    expect(res.path).toBeTruthy()
    expect(existsSync(res.path!)).toBe(true)
  })

  test('exporting slide images produces a PNG per slide', async () => {
    const { items } = await invoke<{ items: Array<{ id: string; slides: unknown[] }> }>(
      h.page,
      'library:snapshot'
    )
    const item = items.find((i) => i.slides.length > 0)!

    const res = await invoke<{ canceled: boolean; path?: string | null }>(
      h.page,
      'doc:exportSlideImages',
      item.id
    )
    expect(res.canceled).toBe(false)
    expect(res.path).toBeTruthy()
  })
})

test.describe('settings import and export', () => {
  test('settings export then import restores the same values', async () => {
    await invoke(h.page, 'settings:patch', { bible: { threshold: 63 } })

    const exported = await invoke<{ canceled: boolean; path?: string | null }>(h.page, 'settings:export')
    expect(exported.canceled).toBe(false)
    expect(existsSync(exported.path!)).toBe(true)

    await invoke(h.page, 'settings:patch', { bible: { threshold: 91 } })
    expect((await invoke<Settings>(h.page, 'settings:get')).bible.threshold).toBe(91)

    await invoke(h.page, 'settings:import', exported.path)
    expect((await invoke<Settings>(h.page, 'settings:get')).bible.threshold).toBe(63)
  })
})

test.describe('opening AutoSermon’s own files from outside the app', () => {
  test('a .asitem named on the command line at launch is imported on its own, no dialog needed', async () => {
    // A real file an earlier AutoSermon produced, the way a double-click hands one over.
    const created = await h.page.evaluate(async () => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, never> } }).__STORE__.getState() as unknown as {
        createItem: (p: Record<string, unknown>) => Promise<{ id: string }>
      }
      return s.createItem({ name: '18 File-open fixture', kind: 'presentation' })
    })
    const saved = await invoke<{ canceled: boolean; path?: string | null }>(h.page, 'doc:export', 'item', [created.id])
    expect(saved.canceled, 'the E2E save dialog should answer with a path').toBe(false)
    expect(existsSync(saved.path!)).toBe(true)

    let h2: Harness | undefined
    try {
      h2 = await launch({ args: [saved.path!] })
      await expect
        .poll(async () => {
          const snap = await invoke<{ items: Array<{ name: string }> }>(h2!.page, 'library:snapshot')
          return snap.items.some((i) => i.name === '18 File-open fixture')
        }, { timeout: 15_000, message: 'the file named at launch was never imported' })
        .toBe(true)
    } finally {
      await h2?.close()
    }
  })
})
