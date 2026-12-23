/**
 * What the desk keeps between one clip, one session and one launch and the
 * next (user, Nov 2026):
 *
 *  - a clip's sound as the media controls last left it, for the next clip;
 *  - the sound of a slide's own video, set from the same controls while no
 *    clip is on the media layer, and gone with the slide;
 *  - "Time up" put on the stage screens by a timer's action, and down again
 *    when the timer is reset or the next session starts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProgramState, Slide } from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'
import { SESSION_TIMER_ID } from '../../src/shared/timers'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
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
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { showItemInFolder: () => undefined },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    BrowserWindow,
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      getDisplayNearestPoint: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { startApp } = await import('./assistant-harness')
type App = Awaited<ReturnType<typeof startApp>>

let root = ''
let app: App

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'autosermon-memory-'))
  app = await startApp(root)
})

afterAll(async () => {
  await app.close()
  rmSync(root, { recursive: true, force: true })
})

const program = (): Promise<ProgramState> => app.call<ProgramState>('program:state')
const clip = (id: string) => ({ type: 'video', value: `asset://media/${id}.mp4`, assetId: id, loop: true, autoplay: true })

describe('a clip’s sound', () => {
  it('goes up silent until the controls turn it on, and the next clip keeps what they were left at', async () => {
    await app.call('program:showMedia', clip('one'))
    expect((await program()).media?.muted).toBe(true)

    await app.call('program:mediaTransport', { action: 'sound', on: true })
    await app.call('program:mediaTransport', { action: 'volume', level: 0.6 })
    expect(app.settings.display.mediaSound).toEqual({ muted: false, volume: 0.6 })

    await app.call('program:showMedia', clip('two'))
    expect((await program()).media).toMatchObject({ muted: false, volume: 0.6 })

    // A clip sent with a sound of its own (the LAN API, say) keeps it.
    await app.call('program:showMedia', { ...clip('three'), muted: true })
    expect((await program()).media?.muted).toBe(true)
    await app.call('program:clearMedia')
  })
})

describe('a slide’s own video', () => {
  const videoSlide = (id: string, muted: boolean): Slide => ({
    id,
    kind: 'text',
    background: { type: 'none', value: '' },
    layers: [
      {
        id: `${id}-v`,
        kind: 'video',
        name: 'Video',
        rect: { x: 0, y: 0, w: 1920, h: 1080 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        assetId: 'clip',
        url: 'asset://media/clip.mp4',
        fit: 'cover',
        loop: true,
        autoplay: true,
        muted,
        radius: 0
      } as Slide['layers'][number],
      {
        id: `${id}-t`,
        kind: 'text',
        name: 'Words',
        rect: { x: 0, y: 0, w: 100, h: 100 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text: id,
        style: defaultTextStyle(),
        highlights: [],
        linkedKey: null
      }
    ],
    transition: { kind: 'none', duration: 0 }
  })
  const showSlide = (slide: Slide) =>
    app.call('program:show', { type: 'slide', itemId: `item-${slide.id}`, slideIndex: 0, slide })

  it('is given its sound by the media controls while no clip is up, until the slide changes', async () => {
    await showSlide(videoSlide('first', true))
    await app.call('program:mediaTransport', { action: 'sound', on: true })
    expect((await program()).slideSound).toEqual({ muted: false, volume: 1 })
    await app.call('program:mediaTransport', { action: 'volume', level: 0.4 })
    expect((await program()).slideSound).toEqual({ muted: false, volume: 0.4 })
    // The clips' remembered sound is the media layer's, not changed by this.
    expect(app.settings.display.mediaSound).toEqual({ muted: false, volume: 0.6 })

    await showSlide(videoSlide('second', true))
    expect((await program()).slideSound ?? null).toBeNull()
  })

  it('does nothing on a slide with no video', async () => {
    const plain = videoSlide('plain', true)
    plain.layers = plain.layers.filter((l) => l.kind !== 'video')
    await showSlide(plain)
    await app.call('program:mediaTransport', { action: 'sound', on: true })
    expect((await program()).slideSound ?? null).toBeNull()
  })
})

describe('a stage message as a timer’s action', () => {
  afterEach(async () => {
    vi.useRealTimers()
    await app.call('timer:reset')
    await app.call('program:stageMessage', null)
  })

  /** The Session timer at `duration`, saying "Time up" with ninety seconds left. */
  const warnAt = async (duration: number): Promise<void> => {
    const timers = app.ctx.services.library!.timers()
    const session = timers.find((t) => t.id === SESSION_TIMER_ID)!
    await app.call('timers:save', { ...session, mode: 'countdown', duration, cues: [{ id: 'warn', at: 90, action: { kind: 'stage-message', text: 'Time up' } }] })
  }

  /** The clock moved on by `seconds`, and a real moment for the timers' own tick to see it. */
  const pass = async (seconds: number): Promise<void> => {
    vi.setSystemTime(Date.now() + seconds * 1000)
    await new Promise((resolve) => setTimeout(resolve, 400))
  }

  it('goes up at its time, once, and comes down at a reset', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await warnAt(120)
    await app.call('timer:start')
    await pass(20)
    expect((await program()).stageMessage ?? null, 'up with 100 s left').toBeNull()
    await pass(15)
    expect((await program()).stageMessage?.text).toBe('Time up')

    // Taken down by hand, it is not put back up by the same run of the clock.
    await app.call('program:stageMessage', null)
    await pass(5)
    expect((await program()).stageMessage ?? null).toBeNull()

    await app.call('program:stageMessage', 'Time up')
    await app.call('timer:reset')
    expect((await program()).stageMessage ?? null, 'still up after the reset').toBeNull()
  })

  it('leaves a message the operator typed over it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await warnAt(100)
    await app.call('timer:start')
    await pass(15)
    expect((await program()).stageMessage?.text).toBe('Time up')
    await app.call('program:stageMessage', 'Wrap up now')
    await app.call('timer:reset')
    expect((await program()).stageMessage?.text).toBe('Wrap up now')
  })
})
