/**
 * Two identical cameras or capture cards on the stream (Settings → Stream):
 * the settings keep which of the same-named devices each camera, the sound
 * input and the ATEM's capture devices are, and a file from 1.0.7 or earlier,
 * which has no such index, reads exactly as it did.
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
    const s = store.get().stream
    expect(s.cameras).toEqual([
      { id: 'a', name: 'Pulpit', device: 'USB Video' },
      { id: 'b', name: 'Choir', device: 'USB Video' }
    ])
    expect('audioDeviceIndex' in s).toBe(false)
    expect('multiviewDeviceIndex' in s.atem).toBe(false)
    expect('programDeviceIndex' in s.atem).toBe(false)
    await store.flush()
  })

  it('is kept for each camera, the sound input and the ATEM’s devices, and the first is kept as none', async () => {
    const store = await profile()
    let s = (
      await store.patch({
        stream: {
          audioDevice: 'USB Audio',
          audioDeviceIndex: 1,
          cameras: [
            { id: 'a', name: 'Pulpit', device: 'USB Video' },
            { id: 'b', name: 'Choir', device: 'USB Video', deviceIndex: 1 }
          ],
          atem: { multiviewDevice: 'Cam Link 4K', multiviewDeviceIndex: 2, programDevice: 'Cam Link 4K', programDeviceIndex: 1 }
        }
      })
    ).stream
    expect(s.cameras.map((c) => c.deviceIndex)).toEqual([undefined, 1])
    expect(s.audioDeviceIndex).toBe(1)
    expect(s.atem).toMatchObject({ multiviewDeviceIndex: 2, programDeviceIndex: 1 })

    // The first of the name chosen again: sent as 0, kept as none.
    s = (await store.patch({ stream: { audioDeviceIndex: 0, atem: { ...s.atem, programDeviceIndex: 0 } } })).stream
    expect('audioDeviceIndex' in s).toBe(false)
    expect('programDeviceIndex' in s.atem).toBe(false)
    expect(s.atem.multiviewDeviceIndex).toBe(2)
    await store.flush()
  })

  it('is dropped when it is not a small whole number, or names no device', async () => {
    const store = await profile()
    const s = (
      await store.patch({
        stream: {
          audioDevice: '',
          audioDeviceIndex: 3,
          cameras: [
            { id: 'a', name: 'A', device: 'USB Video', deviceIndex: -1 },
            { id: 'b', name: 'B', device: 'USB Video', deviceIndex: 1.5 },
            { id: 'c', name: 'C', device: 'USB Video', deviceIndex: '2' },
            { id: 'd', name: 'D', device: 'USB Video', deviceIndex: 9999 }
          ],
          atem: { multiviewDevice: '', multiviewDeviceIndex: 1 }
        }
      })
    ).stream
    expect(s.cameras.map((c) => c.deviceIndex)).toEqual([undefined, undefined, undefined, undefined])
    expect('audioDeviceIndex' in s).toBe(false)
    expect('multiviewDeviceIndex' in s.atem).toBe(false)
    await store.flush()
  })
})
