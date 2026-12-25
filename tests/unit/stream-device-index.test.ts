/**
 * Two identical cameras or capture cards on the switcher: the settings keep
 * which of the same-named devices each video input, sound input and capture
 * device of an ATEM is, and a file from 1.0.7 or earlier, which has no such
 * index, reads as the first of each name.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  dialog: {},
  safeStorage: { isEncryptionAvailable: () => false }
}))

import { initSettings } from '../../src/main/services/settings'

const root = mkdtempSync(join(tmpdir(), 'as-stream-index-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const profile = async (file?: Record<string, unknown>): Promise<Awaited<ReturnType<typeof initSettings>>> => {
  const dir = mkdtempSync(join(root, 'p-'))
  const paths = {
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
  }
  for (const d of Object.values(paths)) if (!d.endsWith('.json')) mkdirSync(d, { recursive: true })
  if (file) writeFileSync(paths.settingsFile, JSON.stringify(file))
  return initSettings(paths)
}

describe('which of two identical devices', () => {
  it('a settings file from before has none, and reads as the first of each name', async () => {
    const store = await profile({
      version: 5,
      stream: {
        audioDevice: 'USB Audio',
        cameras: [
          { id: 'a', name: 'Pulpit', device: 'USB Video' },
          { id: 'b', name: 'Choir', device: 'USB Video' }
        ],
        atem: { address: '', multiviewDevice: 'Cam Link 4K', programDevice: 'Cam Link 4K' }
      }
    })
    const { stream: s, inputs } = store.get()
    // Both name the first camera of that name, so they were one camera.
    expect(inputs.video.map((v) => [v.id, v.device, v.deviceIndex])).toEqual([
      ['a', 'USB Video', undefined],
      ['b', 'USB Video', undefined]
    ])
    expect(inputs.audio).toEqual([{ id: 'live-sound', name: 'USB Audio', device: 'USB Audio' }])
    expect('multiviewDeviceIndex' in s.atem).toBe(false)
    expect('programDeviceIndex' in s.atem).toBe(false)
    await store.flush()
  })

  it('a later file’s index comes over with its camera and its sound', async () => {
    const store = await profile({
      version: 8,
      stream: {
        audioDevice: 'USB Audio',
        audioDeviceIndex: 1,
        cameras: [
          { id: 'a', name: 'Pulpit', device: 'USB Video' },
          { id: 'b', name: 'Choir', device: 'USB Video', deviceIndex: 1 }
        ]
      }
    })
    const { inputs } = store.get()
    expect(inputs.video.map((v) => v.deviceIndex)).toEqual([undefined, 1])
    expect(inputs.audio.map((a) => a.deviceIndex)).toEqual([1])
    await store.flush()
  })

  it('is kept for the ATEM’s devices, and the first is kept as none', async () => {
    const store = await profile()
    let s = (
      await store.patch({
        stream: { atem: { multiviewDevice: 'Cam Link 4K', multiviewDeviceIndex: 2, programDevice: 'Cam Link 4K', programDeviceIndex: 1 } }
      })
    ).stream
    expect(s.atem).toMatchObject({ multiviewDeviceIndex: 2, programDeviceIndex: 1 })

    // The first of the name chosen again: sent as 0, kept as none.
    s = (await store.patch({ stream: { atem: { ...s.atem, programDeviceIndex: 0 } } })).stream
    expect('programDeviceIndex' in s.atem).toBe(false)
    expect(s.atem.multiviewDeviceIndex).toBe(2)
    await store.flush()
  })

  it('is dropped when it is not a small whole number, or names no device', async () => {
    const store = await profile()
    const read = async (deviceIndex: unknown, device = 'USB Video'): Promise<boolean> => {
      const { atem } = (await store.patch({ stream: { atem: { multiviewDevice: device, multiviewDeviceIndex: deviceIndex as number } } })).stream
      return 'multiviewDeviceIndex' in atem
    }
    for (const bad of [-1, 1.5, '2', 9999]) expect(await read(bad), String(bad)).toBe(false)
    expect(await read(1, '')).toBe(false)
    expect(await read(1)).toBe(true)
    await store.flush()
  })
})
