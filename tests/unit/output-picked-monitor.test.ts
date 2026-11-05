/**
 * A screen put on another monitor by hand stays there.
 *
 * Screens know their monitor by what they remember of it (shared/monitors.ts),
 * and a screen moved in Settings, by Choose Display or in setup still
 * remembered the monitor it left: the next match read the new one as a
 * stranger's, marked the screen not connected and made the monitor it left a
 * screen of its own. Two real monitors on the release laptop showed it; the
 * single-monitor CI machines could not (Nov 2026).
 *
 * Run against the real services in a temp profile.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Output } from '../../src/shared/types'

vi.mock('electron', () => {
  const laptop = {
    id: 1,
    label: 'Laptop',
    bounds: { x: 0, y: 0, width: 1707, height: 1067 },
    workArea: { x: 0, y: 0, width: 1707, height: 1027 },
    size: { width: 1707, height: 1067 },
    scaleFactor: 1.5,
    internal: true
  }
  const projector = {
    id: 2,
    label: 'Projector',
    bounds: { x: 2560, y: 291, width: 1920, height: 1080 },
    workArea: { x: 2560, y: 291, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: false
  }
  class BrowserWindow {
    static getAllWindows(): unknown[] {
      return []
    }
    constructor() {
      throw new Error('no windows in a unit test')
    }
  }
  return {
    app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false, getName: () => 'AutoSermon' },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    shell: { showItemInFolder: () => undefined, openExternal: async () => undefined, openPath: async () => '' },
    nativeImage: {
      createFromBuffer: () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 1, height: 1 }),
        resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
        toJPEG: () => Buffer.from('thumb')
      })
    },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    BrowserWindow,
    screen: {
      getAllDisplays: () => [laptop, projector],
      getPrimaryDisplay: () => laptop,
      getDisplayNearestPoint: () => laptop,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { startApp } = await import('./assistant-harness')

let root: string
let app: Awaited<ReturnType<typeof startApp>>

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'autosermon-picked-monitor-'))
  app = await startApp(root)
})

afterAll(async () => {
  await app?.close()
  rmSync(root, { recursive: true, force: true })
})

const outputs = (): Promise<Output[]> => app.call<Output[]>('program:outputs')
const placed = async (): Promise<Array<[string, number | null]>> => (await outputs()).map((o) => [o.id, o.displayId])

describe('a screen moved to another monitor', () => {
  it('stays on the monitor it was put on, and no screen is made for the one it left', async () => {
    const [first, second] = await outputs()
    expect(first.displayId).toBe(1)
    expect(second.displayId).toBe(2)

    // The first screen onto the projector: it takes it, and the other screen takes the laptop.
    await app.call('program:updateOutput', first.id, { displayId: 2 })
    const after = await placed()
    expect(after).toEqual([
      [first.id, 2],
      [second.id, 1]
    ])
    expect((await outputs()).find((o) => o.id === first.id)?.monitor).toMatchObject({ label: 'Projector', width: 1920, height: 1080, x: 2560, y: 291 })

    // Read again, and again after a settings round trip: nothing moves.
    expect(await placed()).toEqual(after)
    expect(await placed()).toEqual(after)
  })

  it('stays on it when Choose Display moves the first screen', async () => {
    const [first] = await outputs()
    const other = first.displayId === 1 ? 2 : 1
    await app.call('program:setDisplay', other)
    const after = await placed()
    expect(after.find(([id]) => id === first.id)?.[1]).toBe(other)
    expect(after).toHaveLength(2)
    expect(after.every(([, d]) => d === 1 || d === 2)).toBe(true)
    expect(await placed()).toEqual(after)
  })
})
