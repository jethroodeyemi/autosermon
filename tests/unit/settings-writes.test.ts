/**
 * When the settings are written and announced (main/services/settings.ts):
 * a change that changes nothing is neither, a key replaced behind the same
 * hasKey still is, a launch whose file is already as it would be written
 * leaves it alone, and an imported file or a reset keeps this machine's
 * name, id and check-in choice.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  dialog: {},
  safeStorage: { isEncryptionAvailable: () => false }
}))

import { initSettings } from '../../src/main/services/settings'

const root = mkdtempSync(join(tmpdir(), 'as-settings-writes-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const pathsIn = (dir: string) => ({
  root: dir,
  library: join(dir, 'library'),
  media: join(dir, 'media'),
  bibles: join(dir, 'bibles'),
  transcripts: join(dir, 'transcripts'),
  recordings: join(dir, 'recordings'),
  trash: join(dir, 'trash'),
  models: join(dir, 'models'),
  logs: join(dir, 'logs'),
  settingsFile: join(dir, 'settings.json')
})

const newProfile = (file?: Record<string, unknown>): ReturnType<typeof pathsIn> => {
  const paths = pathsIn(mkdtempSync(join(root, 'p-')))
  for (const d of Object.values(paths)) if (!d.endsWith('.json')) mkdirSync(d, { recursive: true })
  if (file) writeFileSync(paths.settingsFile, JSON.stringify(file))
  return paths
}

/** A store, and how many times it has announced a change since it was made. */
const opened = async (paths: ReturnType<typeof pathsIn>) => {
  const store = await initSettings(paths)
  let told = 0
  const off = store.onChange(() => (told += 1))
  return { store, told: () => told, off }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('a change that changes nothing', () => {
  it('is not announced or written, and hands back the settings already held', async () => {
    const paths = newProfile()
    const { store, told, off } = await opened(paths)
    const before = store.get()
    const same = await store.patch({ ui: { thumbWidth: before.ui.thumbWidth }, bible: { threshold: before.bible.threshold } })
    expect(same).toBe(before)
    expect(told()).toBe(0)

    // Out of range, so it is tidied back to what it was: still nothing.
    await store.patch({ network: { remote: { pin: '12' } } })
    expect(told()).toBe(0)

    const changed = await store.patch({ ui: { thumbWidth: before.ui.thumbWidth === 200 ? 210 : 200 } })
    expect(changed).not.toBe(before)
    expect(told()).toBe(1)
    await store.flush()
    expect(JSON.parse(readFileSync(paths.settingsFile, 'utf8')).ui.thumbWidth).toBe(changed.ui.thumbWidth)
    off()
  })

  it('a key put in place of another, which leaves hasKey as it was, is still announced', async () => {
    const { store, told, off } = await opened(newProfile())
    await store.secrets.set('groq', 'first-made-up-key')
    expect(told()).toBe(1)
    await store.secrets.set('groq', 'second-made-up-key')
    expect(told()).toBe(2)
    await store.secrets.setNamed('stream-key', 'made-up-stream-key')
    expect(told()).toBe(3)
    await store.secrets.clearNamed('stream-key')
    expect(told()).toBe(4)
    // Nothing there to clear.
    await store.secrets.clearNamed('stream-key')
    expect(told()).toBe(4)
    await store.flush()
    off()
  })
})

describe('keys saved together', () => {
  it('are each saved, in one whole file', async () => {
    const paths = newProfile()
    const { store, off } = await opened(paths)
    const providers = ['groq', 'openai', 'gemini', 'anthropic'] as const
    await Promise.all([
      ...providers.map((provider, i) => store.secrets.set(provider, `made-up-${provider}-${'x'.repeat(400 * (4 - i))}`)),
      ...Array.from({ length: 8 }, (_, i) => store.secrets.setNamed(`made-up-${i}`, 'y'.repeat(50 * (8 - i))))
    ])
    await store.flush()
    off()

    const again = await opened(paths)
    for (const provider of providers) expect(again.store.secrets.get(provider)).toContain(`made-up-${provider}`)
    for (let i = 0; i < 8; i += 1) expect(again.store.secrets.getNamed(`made-up-${i}`)).toHaveLength(50 * (8 - i))
    again.off()
  })
})

describe('a launch', () => {
  it('writes a complete file on a first run', async () => {
    const paths = newProfile()
    const { store, off } = await opened(paths)
    await store.flush()
    expect(JSON.parse(readFileSync(paths.settingsFile, 'utf8'))).toEqual(JSON.parse(JSON.stringify(store.get())))
    off()
  })

  it('leaves a file alone that is already as it would be written', async () => {
    const paths = newProfile()
    const first = await opened(paths)
    await first.store.flush()
    first.off()
    const written = statSync(paths.settingsFile).mtimeMs
    await wait(30)

    const again = await opened(paths)
    await again.store.flush()
    again.off()
    expect(statSync(paths.settingsFile).mtimeMs).toBe(written)
  })

  it('writes one it had to bring up to date', async () => {
    const paths = newProfile({ version: 5, ui: { thumbWidth: 99_999 } })
    const { store, off } = await opened(paths)
    await store.flush()
    const onDisk = JSON.parse(readFileSync(paths.settingsFile, 'utf8'))
    expect(onDisk.ui.thumbWidth).toBe(store.get().ui.thumbWidth)
    // Clamped to the Size slider's right end, one slide across (DECK_SIZES.fill).
    expect(onDisk.ui.thumbWidth).toBeLessThanOrEqual(4000)
    expect(onDisk.bible).toBeTruthy()
    off()
  })
})

describe('this machine', () => {
  it('keeps its name, id, check-in and error report choices through an imported file and a reset', async () => {
    const { store, off } = await opened(newProfile())
    await store.patch({ account: { deviceName: 'Sound desk A', checkIn: false, errorReports: true } })
    const id = store.get().account.deviceId
    expect(id).toBeTruthy()

    const elsewhere = { ...store.get(), account: { deviceName: 'Other desk B', deviceId: 'someone-else', checkIn: true, errorReports: false }, ui: { ...store.get().ui, thumbWidth: 300 } }
    const imported = await store.replace(elsewhere)
    expect(imported.ui.thumbWidth).toBe(300)
    expect(imported.account).toEqual({ deviceName: 'Sound desk A', deviceId: id, checkIn: false, errorReports: true })

    const reset = await store.reset()
    expect(reset.ui.thumbWidth).not.toBe(300)
    expect(reset.account).toEqual({ deviceName: 'Sound desk A', deviceId: id, checkIn: false, errorReports: true })
    await store.flush()
    off()
  })
})
