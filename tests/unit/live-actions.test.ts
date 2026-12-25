/**
 * The Live page's actions, run against the real stream and recorder services:
 * this computer's switcher, a recording made in a (pretend) stream window,
 * and a (pretend) ATEM Mini Extreme. What each one did is read back from the
 * service, never from its own reply.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ActionEnv, ActionOutcome, ConversationScope } from '../../src/main/services/ai/actions/types'
import type { SwitcherView } from '../../src/shared/switcher'
import type { MediaAsset, Output, RecorderStatus, StreamState, VideoInput } from '../../src/shared/types'

/** The stream window: what is asked of it, and what it answers. */
const page = vi.hoisted(() => ({
  open: false,
  heard: false,
  calls: [] as string[],
  answer: (_call: string): unknown => undefined,
  opened: () => undefined as void,
  win: null as unknown,
  hear: (_event: unknown): void => undefined
}))

vi.mock('electron', () => {
  const display = { id: 1, label: 'Screen', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, size: { width: 1920, height: 1080 }, scaleFactor: 1, internal: true }
  class BrowserWindow {
    static getAllWindows(): unknown[] {
      return []
    }
    constructor() {
      throw new Error('no windows in a unit test')
    }
  }
  // A 2×1 picture: a blue pixel, then a clear one, in the order Windows keeps them.
  const picture = { isEmpty: () => false, getSize: () => ({ width: 2, height: 1 }), resize: () => ({ toBitmap: () => Buffer.alloc(1920 * 960 * 4, 0x7f), toJPEG: () => Buffer.from('thumb') }), toBitmap: () => Buffer.alloc(8), toJPEG: () => Buffer.from('thumb') }
  return {
    app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false, getName: () => 'AutoSermon' },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    shell: { showItemInFolder: () => undefined, openExternal: async () => undefined, openPath: async () => '' },
    nativeImage: { createFromBuffer: () => picture, createFromPath: () => picture },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    BrowserWindow,
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display, on: () => undefined, removeListener: () => undefined }
  }
})
vi.mock('../../src/main/windows', async (original) => ({
  ...(await original<object>()),
  getStreamWindow: () => (page.open ? page.win : null),
  openStreamWindow: () => {
    if (!page.open) {
      page.open = true
      setTimeout(page.opened, 5)
    }
    return page.win
  },
  closeStreamWindow: () => {
    page.open = false
  },
  hearStreamWindow: (on: boolean) => {
    page.heard = on
  }
}))
// What the app tells its windows reaches the services that listen for it too, as in the app.
vi.mock('../../src/main/ipc', async (original) => ({
  ...(await original<object>()),
  onMainEvent: (fn: (event: unknown) => void) => {
    page.hear = fn
    return () => undefined
  }
}))
vi.mock('../../src/main/closeGuard', () => ({ addLeaveCheck: () => undefined }))
vi.mock('../../src/main/log', () => ({ log: { info: () => undefined, warn: () => undefined, error: () => undefined } }))

const { startApp, pngBytes } = await import('./assistant-harness')
const { actionNamed } = await import('../../src/main/services/ai/actions/catalog')
const { checkArgs } = await import('../../src/main/services/ai/actions/schema')
const { UndoLog } = await import('../../src/main/services/ai/actions/undo')
const { readScope } = await import('../../src/main/services/ai/actions/reads')
const stream = (await import('../../src/main/services/stream')).default
const recorder = (await import('../../src/main/services/recorder')).default

let dir = ''
let app: Awaited<ReturnType<typeof startApp>>
let key: string | null = null
const undo = new UndoLog()
const scope: ConversationScope = { attachments: [], stock: new Map(), files: new Set() }
const env = (): ActionEnv => ({ ctx: app.ctx, undo, scope, deps: { proofread: async (text) => ({ text, changes: [] }) } })

const exercise = async (name: string, args: Record<string, unknown> = {}): Promise<ActionOutcome> => {
  const spec = actionNamed(name)
  if (!spec?.run) throw new Error(`${name} is not a main-process action`)
  const checked = checkArgs(spec.args, args)
  if (!checked.ok) throw new Error(checked.error)
  undo.begin(name)
  try {
    const out = await spec.run(checked.value, env())
    await undo.seal(app.ctx)
    undo.end(out.summary)
    return out
  } catch (err) {
    await undo.seal(app.ctx)
    undo.end(name)
    throw err
  }
}
const state = (): Promise<StreamState> => app.call<StreamState>('stream:state')
const view = async (): Promise<SwitcherView> => (await state()).switcher
const recording = (): Promise<RecorderStatus> => app.call<RecorderStatus>('recorder:status')
const soon = <T>(read: () => Promise<T>, is: (v: T) => void): Promise<void> => vi.waitFor(async () => is(await read()), { timeout: 4000, interval: 20 })

const camera = (id: string, name: string): VideoInput => ({ id, name, device: name, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-live-'))
  process.env.AUTOSERMON_FAKE_ATEM = '1'
  app = await startApp(dir)
  const { emit } = app.ctx
  app.ctx.emit = (event) => {
    emit(event)
    page.hear(event)
  }
  app.ctx.services.secrets = {
    getNamed: () => key,
    setNamed: async (_name: string, value: string) => {
      key = value
      app.settings.stream.hasKey = true
    },
    clearNamed: async () => {
      key = null
      app.settings.stream.hasKey = false
    }
  } as never
  await app.ctx.patchSettings({
    inputs: { video: [camera('a', 'Pulpit'), camera('b', 'Choir')], audio: [{ id: 'desk', name: 'Desk feed', device: 'USB Audio' }] },
    stream: { auto: { mode: 'off', lead: 'cam:a' } }
  } as never)
  page.win = {
    webContents: {
      on: () => undefined,
      executeJavaScript: async (code: string) => {
        const call = code.split('window.__live.').at(-1) ?? ''
        page.calls.push(call)
        return page.answer(call)
      }
    }
  }
  const engine = { ready: true, devices: { Pulpit: 'ok', Choir: 'ok' }, error: null, h264: true, recording: null, cameras: { 'cam:a': [{ id: 'focus', value: 0.4, text: '40', auto: true }] } }
  page.opened = () => void app.call('stream:engineStatus', engine)
  await stream.register(app.ctx)
  await recorder.register(app.ctx)
  await stream.ready?.()
  await app.call('stream:watch', true)
  await soon(state, (s) => expect(s.engine.ready).toBe(true))
})

afterAll(async () => {
  await recorder.dispose?.()
  await stream.dispose?.()
  await app?.close()
  delete process.env.AUTOSERMON_FAKE_ATEM
  rmSync(dir, { recursive: true, force: true })
})

/* ------------------------------------------------- this computer's own */

describe('this computer as the switcher', () => {
  it('cut_to_source, preview_source, take_preview', async () => {
    expect(await view()).toMatchObject({ kind: 'app', status: 'connected', program: 'cam:a', preview: 'cam:b' })
    await exercise('preview_source', { source: 'Slides' })
    expect((await view()).preview).toBe('slides')
    await exercise('take_preview')
    expect(await view()).toMatchObject({ program: 'slides', preview: 'cam:a' })
    // By its button's number.
    await exercise('cut_to_source', { source: '2' })
    expect((await view()).program).toBe('cam:b')
    await expect(exercise('cut_to_source', { source: 'Balcony' })).rejects.toThrow(/There is no source “Balcony”|There is no source "Balcony"/)
    await exercise('cut_to_source', { source: 'Pulpit', transition: true })
    await soon(view, (v) => expect(v).toMatchObject({ program: 'cam:a', transition: { active: false } }))
  })

  it('switcher_transition', async () => {
    expect((await exercise('switcher_transition', { pattern: 'circle', seconds: 1.5, softness: 0.2, x: 0.25, reverse: true })).summary).toBe('Next transition: Wipe, circle iris, 1.5s, the wipe’s settings')
    expect((await view()).transition).toMatchObject({ style: 'wipe', rateMs: 1500, wipe: { pattern: 'circle', softness: 0.2, x: 0.25, reverse: true } })
    await exercise('switcher_transition', { move: 'pushLeft', flipFlop: true })
    expect((await view()).transition).toMatchObject({ style: 'dve', dve: { move: 'pushLeft', flipFlop: true } })
    await exercise('switcher_transition', { style: 'dip', dipSource: 'Black', key: 1, keyOn: true })
    expect((await view()).transition).toMatchObject({ style: 'dip', dip: 'black', next: { background: true, keys: [true, false] } })
    await exercise('switcher_transition', { style: 'sting', player: 2, cutAt: 0.75, mixSeconds: 0.5 })
    expect((await view()).transition.sting).toMatchObject({ player: 1, triggerMs: 750, mixMs: 500 })
    await exercise('switcher_transition', { preview: true })
    expect((await view()).transition.preview).toBe(true)
    await exercise('switcher_transition', { preview: false, style: 'mix', key: 1, keyOn: false })
    await expect(exercise('switcher_transition', { reverse: true })).rejects.toThrow(/belong to a wipe or a DVE/)
    await expect(exercise('switcher_transition', { pattern: 'leftToRight', x: 0.2 })).rejects.toThrow(/circle, rectangle or diamond/)
  })

  it('switcher_fader and fade_to_black', async () => {
    const before = await view()
    await exercise('switcher_fader', { percent: 40 })
    expect((await view()).transition).toMatchObject({ active: true, position: 0.4 })
    await exercise('switcher_fader', { percent: 100 })
    expect(await view()).toMatchObject({ program: before.preview, preview: before.program, transition: { active: false } })
    await exercise('fade_to_black', { seconds: 0.1 })
    expect((await view()).fade).toMatchObject({ rateMs: 100, active: false, black: false })
    await exercise('fade_to_black', { on: true })
    await soon(view, (v) => expect(v.fade).toMatchObject({ black: true, active: false }))
    expect((await exercise('fade_to_black', { on: true })).summary).toBe('The program is already black')
    await exercise('fade_to_black')
    await soon(view, (v) => expect(v.fade).toMatchObject({ black: false, active: false }))
  })

  it('switcher_key and picture_in_picture', async () => {
    await expect(exercise('switcher_key', { on: true, source: null })).rejects.toThrow(/nothing in it/)
    await exercise('switcher_key', { type: 'chroma', source: 'Choir', chroma: { color: '#00ff00', spill: 0.4 }, on: true })
    expect((await view()).keys[0]).toMatchObject({ type: 'chroma', fill: 'cam:b', onAir: true, chroma: { color: '#00ff00', spill: 0.4 } })
    await exercise('picture_in_picture', { source: 'Slides', position: 'topRight' })
    const pip = (await view()).keys[0]
    expect(pip).toMatchObject({ type: 'dve', fill: 'slides' })
    expect(pip.dve.x).toBeGreaterThan(0.7)
    expect(pip.dve.y).toBeLessThan(0.3)
    await exercise('picture_in_picture', { on: false })
    expect((await view()).keys[0].onAir).toBe(false)
  })

  it('switcher_dsk with a screen’s lyrics over the cameras', async () => {
    const screen = (await app.call<Output[]>('program:outputs')).find((o) => o.role !== 'stage')!
    const out = await exercise('switcher_dsk', { source: screen.name, action: 'on', seconds: 1 })
    expect(out.summary).toContain(screen.name)
    expect((await view()).dsks[0]).toMatchObject({ fill: `screen:${screen.id}`, onAir: true, rateMs: 1000 })
    await exercise('switcher_dsk', { dsk: 2, source: 'Media player 1', action: 'tie' })
    expect((await view()).dsks[1]).toMatchObject({ fill: 'media:1', tie: true, onAir: false })
    await exercise('switcher_dsk', { action: 'off' })
    expect((await view()).dsks[0].onAir).toBe(false)
  })

  it('super_source, switcher_color and switcher_media_player', async () => {
    await exercise('super_source', { layout: 'sideBySide', background: 'Color 1', border: { on: true, color: '#ffffff' }, box: 1, source: 'Pulpit' })
    const s = (await view()).super!
    expect(s).toMatchObject({ background: 'color:1', border: { on: true, color: '#ffffff' } })
    expect(s.boxes[0]).toMatchObject({ on: true, source: 'cam:a' })
    expect(s.boxes[0].x).toBeLessThan(0.5)
    await exercise('switcher_color', { generator: 2, color: '#C8102E' })
    expect((await view()).colors[1]).toEqual({ source: 'color:2', color: '#c8102e' })
    writeFileSync(join(dir, 'title.png'), pngBytes('title', 640, 360))
    const [asset] = await app.call<MediaAsset[]>('media:import', [join(dir, 'title.png')])
    const out = await exercise('switcher_media_player', { player: 1, media: asset.name, loop: true })
    expect(out.summary).toContain('Media player 1')
    expect((await view()).players[0]).toMatchObject({ media: { id: asset.id, name: asset.name }, clip: false, loop: true })
    await exercise('switcher_media_player', { player: 1, media: null })
    expect((await view()).players[0].media).toBeNull()
  })

  it('live_audio', async () => {
    await exercise('live_audio', { channel: 'Desk feed', mix: 'afv', levelDb: -6, delayMs: 120 })
    expect((await view()).audio!.channels.find((c) => c.name === 'Desk feed')).toMatchObject({ mix: 'afv', gainDb: -6, delayMs: 120 })
    await exercise('live_audio', { channel: 'master', levelDb: -3 })
    expect((await view()).audio!.masterDb).toBe(-3)
    await exercise('live_audio', { channel: 'headphones', mix: 'on', levelDb: -12, device: 'USB Headset' })
    expect((await view()).audio!.headphones).toEqual({ on: true, gainDb: -12 })
    // The window that mixes is heard for as long as they are on.
    expect(page.heard).toBe(true)
    // Which output they are plugged into is kept with the panel, saved a moment after the last press.
    await vi.waitFor(() => expect(app.settings.stream.panel.audio.headphones).toEqual({ on: true, gainDb: -12, device: 'USB Headset' }), { timeout: 3000 })
    await expect(exercise('live_audio', { channel: 'Organ', mix: 'on' })).rejects.toThrow(/No channel is called/)
  })

  it('camera_control: the picture of the input itself, and what the camera says it has', async () => {
    const input = (): VideoInput => app.settings.inputs.video[0]
    await exercise('camera_control', { camera: 'Pulpit', control: 'gain', step: 4 })
    expect(input().picture?.gain).toBeCloseTo(0.6)
    await exercise('camera_control', { camera: 'Pulpit', control: 'focus', value: 0.7 })
    expect(input().camera?.focus).toEqual({ value: 0.7, auto: false })
    await exercise('camera_control', { camera: 'Pulpit', control: 'focus', auto: true })
    expect(input().camera?.focus?.auto).toBe(true)
    await expect(exercise('camera_control', { camera: 'Pulpit', control: 'iris', value: 1 })).rejects.toThrow(/has no iris to set. It has: gain, black, contrast, saturation, zoom, focus/)
    await exercise('camera_control', { camera: 'Pulpit', reset: true })
    expect(input().picture).toBeUndefined()
  })

  it('a screen made live shows what it is told, and is the switcher’s video out', async () => {
    expect((await view()).outs).toEqual([])
    await expect(exercise('switcher_output', { output: '1', source: 'Program' })).rejects.toThrow(/no outputs/)
    const made = await exercise('add_output', { name: 'Lobby TV' })
    const id = (made.data as { outputId: string }).outputId
    await expect(exercise('update_output', { outputId: id, source: 'Multiview' })).rejects.toThrow(/not a live screen/)
    await exercise('update_output', { outputId: id, role: 'live' })
    await soon(view, (v) => expect(v.outs).toEqual([{ id, name: 'Lobby TV', source: 'program' }]))
    await exercise('update_output', { outputId: 'Lobby TV', source: 'Multiview' })
    await soon(view, (v) => expect(v.outs[0].source).toBe('multiview'))
    await exercise('switcher_output', { output: 'Lobby TV', source: 'Choir' })
    await soon(view, (v) => expect(v.outs[0].source).toBe('cam:b'))
    const kept = async (): Promise<Output | undefined> => (await app.call<Output[]>('program:outputs')).find((o) => o.id === id)
    expect(await kept()).toMatchObject({ role: 'live', liveSource: 'cam:b' })
    expect((await readScope({ scope: 'outputs' }, env())) as unknown[]).toContainEqual(expect.objectContaining({ name: 'Lobby TV', role: 'live', source: 'cam:b' }))
    // It has no look and no verses of its own, and lies over no program.
    await expect(exercise('update_output', { outputId: id, look: 'Lower third' })).rejects.toThrow(/live screen/)
    await expect(exercise('set_scripture_theme', { outputId: id, themeId: null })).rejects.toThrow(/live screen/)
    expect((await view()).keySources.map((s) => s.key)).not.toContain(`screen:${id}`)
    await expect(app.call('stream:command', { kind: 'out', out: id, source: 'cam:nobody' })).rejects.toThrow()
    // A screen for the room again: what it showed is let go of.
    await exercise('update_output', { outputId: id, role: 'audience' })
    await soon(view, (v) => expect(v.outs).toEqual([]))
    await exercise('remove_output', { outputId: id })
  })

  it('switcher_macro runs one of the app’s own', async () => {
    await app.call('macros:save', { id: 'welcome', name: 'Welcome look', color: null, collectionId: null, actions: [] })
    await exercise('preview_source', { source: 'Color 2' })
    expect((await exercise('switcher_macro', { macro: 'Welcome look' })).summary).toBe('Ran the macro “Welcome look”')
    expect((await view()).macros.map((m) => m.name)).toContain('Welcome look')
    await expect(exercise('switcher_macro', { macro: 'Nothing like it' })).rejects.toThrow(/has no macro/)
    await expect(exercise('switcher_macro', { record: 'New one' })).rejects.toThrow(/create_macro/)
  })

  it('reads it all back', async () => {
    const read = (await readScope({ scope: 'live' }, env())) as Record<string, any>
    expect(read.switcher).toMatchObject({ is: 'this computer', preview: expect.any(String), superSource: { background: 'Color 1' } })
    expect(read.switcher.devices).toEqual([
      { key: 'cam:a', name: 'Pulpit', device: 'Pulpit', state: 'ok' },
      { key: 'cam:b', name: 'Choir', device: 'Choir', state: 'ok' }
    ])
    expect(read.recording).toMatchObject({ state: 'idle', recordedBy: 'this computer' })
    expect(read.stream).toMatchObject({ status: 'idle', destination: 'YouTube', sentBy: 'this computer' })
  })
})

/* ---------------------------------------------------------- a recording */

describe('a recording on this computer', () => {
  const mp4 = (): ArrayBuffer => {
    const b = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.from('the picture and the sound')])
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  }
  const takeOf = (call: string): number => Number(/^\w+\((?:\{"take":)?(\d+)/.exec(call)?.[1])

  it('start_recording, pause_recording, stop_recording: the window’s pieces in one file', async () => {
    app.settings.recorder.audioOnlyEnabled = true
    page.answer = (call) => (call.startsWith('prepare(') ? { video: 'video/mp4;codecs=avc1', audio: 'audio/mp4' } : undefined)
    page.calls = []
    const out = await exercise('start_recording')
    expect(page.calls.map((c) => c.split('(')[0])).toEqual(['prepare', 'start'])
    expect(JSON.parse(page.calls[0].slice('prepare('.length, -1))).toMatchObject({ width: 1920, height: 1080, fps: 30, videoKbps: app.settings.recorder.videoBitrate / 1000, audioOnly: true })
    const take = takeOf(page.calls[0])
    const [video, audio] = out.data?.files as string[]
    expect(video).toMatch(/video[\\/].+\.mp4$/)
    expect(audio).toMatch(/audio[\\/].+\.mp4$/)
    expect(await recording()).toMatchObject({ video: { state: 'recording', file: video }, audio: { state: 'recording', file: audio } })
    await app.call('recorder:writeChunk', take, 'video', mp4())
    await app.call('recorder:writeChunk', take, 'audio', mp4())
    // A piece of a take that is over belongs to no file.
    await app.call('recorder:writeChunk', take - 1, 'video', mp4())
    expect((await exercise('start_recording')).summary).toBe('Already recording')
    expect((await exercise('pause_recording')).summary).toBe('Paused the recording')
    expect((await recording()).video.state).toBe('paused')
    await exercise('pause_recording')
    expect((await recording()).video.state).toBe('recording')
    // The last piece comes while it stops.
    page.answer = (call) => (call.startsWith('stop(') ? app.call('recorder:writeChunk', take, 'video', mp4()) : undefined)
    const stopped = await exercise('stop_recording')
    expect(stopped.data?.files).toEqual([video, audio])
    expect((await recording()).video.state).toBe('idle')
    expect(readFileSync(video).length).toBe(2 * mp4().byteLength)
    expect((await exercise('stop_recording')).summary).toBe('Nothing was recording')
    await expect(exercise('pause_recording')).rejects.toThrow(/Nothing is recording/)
    app.settings.recorder.audioOnlyEnabled = false
  })

  it('names the file by what the window really made, and leaves no empty one behind', async () => {
    page.answer = (call) => (call.startsWith('prepare(') ? { video: 'video/mp4', audio: null } : undefined)
    page.calls = []
    await exercise('start_recording')
    const take = takeOf(page.calls[0])
    const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]).buffer
    await app.call('recorder:writeChunk', take, 'video', webm)
    expect((await recording()).video.file).toMatch(/\.webm$/)
    await app.call('recorder:stop')
    const before = readdirSync(join(dir, 'recordings', 'video')).length
    await exercise('start_recording')
    const empty = (await recording()).video.file!
    await exercise('stop_recording')
    expect(existsSync(empty)).toBe(false)
    expect(readdirSync(join(dir, 'recordings', 'video'))).toHaveLength(before)
  })

  it('a window that cannot record says so, and nothing is left recording', async () => {
    page.answer = () => {
      throw new Error('No encoder.')
    }
    await expect(exercise('start_recording')).rejects.toThrow('Could not start the recording: No encoder.')
    expect((await recording()).video.state).toBe('idle')
    page.answer = () => undefined
  })

  it('a stream window that crashes ends the file and goes on in a new one', async () => {
    page.answer = (call) => (call.startsWith('prepare(') ? { video: 'video/mp4', audio: null } : undefined)
    page.calls = []
    await exercise('start_recording')
    const first = (await recording()).video.file!
    await app.call('recorder:writeChunk', takeOf(page.calls[0]), 'video', mp4())
    app.ctx.services.recorder!.windowLost()
    await soon(recording, (r) => {
      expect(r.video.state).toBe('recording')
      expect(r.video.file).not.toBe(first)
    })
    expect(existsSync(first)).toBe(true)
    await app.call('recorder:stop')
  })
})

/* ------------------------------------------------- automatic switching */

describe('the rules', () => {
  it('add_switch_rule, update_switch_rule, move_switch_rule, remove_switch_rule, set_auto_switching', async () => {
    const rules = (): StreamRule[] => app.settings.stream.auto.rules
    type StreamRule = (typeof app.settings.stream.auto.rules)[number]
    const count = rules().length
    await exercise('add_switch_rule', { kind: 'event', event: 'scripture', to: 'Slides', holdSeconds: 8 })
    expect(rules().at(-1)).toMatchObject({ kind: 'event', event: 'scripture', to: 'slides', holdSeconds: 8 })
    await exercise('update_switch_rule', { rule: String(count + 1), enabled: false, to: 'Choir' })
    expect(rules().at(-1)).toMatchObject({ enabled: false, to: 'cam:b' })
    await exercise('move_switch_rule', { rule: String(count + 1), to: 1 })
    expect(rules()[0]).toMatchObject({ to: 'cam:b' })
    await exercise('remove_switch_rule', { rule: '1' })
    expect(rules()).toHaveLength(count)
    app.ctx.handle('stream:setAutoMode', async (mode) => void app.ctx.patchSettings({ stream: { auto: { mode } } }))
    await exercise('set_auto_switching', { mode: 'assist' })
    expect(app.settings.stream.auto.mode).toBe('assist')
    await exercise('set_auto_switching', { mode: 'off' })
  })
})

/* -------------------------------------------------------------- an ATEM */

describe('an ATEM as the switcher', () => {
  it('connect_atem', async () => {
    await expect(exercise('atem_multiview_window', { window: 1, source: 'Cam1' })).rejects.toThrow(/This computer is the switcher/)
    await exercise('connect_atem', { address: '10.9.9.9' })
    await soon(view, (v) => expect(v).toMatchObject({ kind: 'atem', status: 'connected', model: 'ATEM Mini Extreme', address: '10.9.9.9' }))
    expect(app.settings.stream).toMatchObject({ switcher: 'atem', sender: 'atem', atem: { address: '10.9.9.9' } })
  })

  it('takes the same presses', async () => {
    await exercise('cut_to_source', { source: 'Cam4' })
    await soon(view, (v) => expect(v.program).toBe('atem:4'))
    await exercise('switcher_transition', { style: 'dip', seconds: 1, key: 1, keyOn: true })
    await soon(view, (v) => expect(v.transition).toMatchObject({ style: 'dip', rateMs: 1000, next: { background: true, keys: [true, false, false, false] } }))
    await exercise('switcher_key', { key: 2, on: true })
    await soon(view, (v) => expect(v.keys[1].onAir).toBe(true))
    await exercise('switcher_dsk', { action: 'on' })
    await soon(view, (v) => expect(v.dsks[0].onAir).toBe(true))
    await exercise('live_audio', { channel: 'Camera 2', mix: 'on', levelDb: -6 })
    await soon(view, (v) => expect(v.audio!.channels.find((c) => c.source === 'atem:2')).toMatchObject({ mix: 'on', gainDb: -6 }))
    const [out] = (await view()).outs
    await exercise('switcher_output', { output: out.name, source: 'Cam3' })
    await soon(view, (v) => expect(v.outs[0].source).toBe('atem:3'))
    await exercise('camera_control', { camera: 'Camera 1', control: 'iris', value: 0.25 })
    await soon(view, (v) => expect(v.cameras['atem:1'].find((c) => c.id === 'iris')?.value).toBeCloseTo(0.25, 1))
    await exercise('switcher_macro', { macro: 'Wide shot' })
    await exercise('switcher_macro', { record: 'New look' })
    await soon(view, (v) => expect(v.macroRecording).not.toBeNull())
    await exercise('switcher_macro', { stop: true })
    await soon(view, (v) => expect(v.macros.map((m) => m.name)).toContain('New look'))
    await exercise('atem_multiview_window', { window: 9, source: 'Cam8' })
    await soon(view, (v) => expect(v.multiview!.windows[8].source).toBe('atem:8'))
  })

  it('switcher_media_player puts a library picture in its pool', async () => {
    const [asset] = (await app.call<MediaAsset[]>('media:list')).filter((m) => m.name.startsWith('title'))
    await exercise('switcher_media_player', { player: 2, media: asset.name })
    await soon(view, (v) => expect(v.pool!.map((p) => p.name)).toContain(asset.name))
    await soon(view, (v) => expect(v.players[1].media?.name).toBe(asset.name))
    await exercise('switcher_media_player', { player: 2, media: 'Welcome' })
    await soon(view, (v) => expect(v.players[1].media?.name).toBe('Welcome'))
  })

  it('records to its own disk, or here from its program', async () => {
    await expect(exercise('start_recording')).rejects.toThrow('Could not start the recording: Choose a Program device in Settings → Live.')
    await app.ctx.patchSettings({ recorder: { where: 'atem' } } as never)
    await exercise('start_recording')
    await soon(recording, (r) => expect(r.video).toMatchObject({ state: 'recording', file: null }))
    await exercise('atem_recording', { name: 'Sunday' })
    await soon(view, (v) => expect(v.recording).toMatchObject({ state: 'recording', name: 'Sunday' }))
    // Only an ISO model records its inputs too.
    await expect(exercise('atem_recording', { iso: true })).rejects.toThrow(/does not record its inputs/)
    await exercise('stop_recording')
    await soon(recording, (r) => expect(r.video.state).toBe('idle'))
  })

  it('start_stream and end_stream', async () => {
    await expect(exercise('start_stream')).rejects.toThrow(/SECRET/)
    await app.call('stream:setKey', 'a-stream-key')
    await exercise('start_stream')
    await soon(state, (s) => expect(s.status).toBe('live'))
    expect((await view()).streaming).toMatchObject({ state: 'streaming', service: 'YouTube' })
    await exercise('end_stream')
    await soon(state, (s) => expect(s.status).toBe('idle'))
    await exercise('forget_stream_key')
    expect(app.settings.stream.hasKey).toBe(false)
  })

  it('disconnect_atem', async () => {
    await exercise('disconnect_atem')
    await soon(view, (v) => expect(v.status).toBe('off'))
    await expect(exercise('cut_to_source', { source: 'Cam1' })).rejects.toThrow(/No switcher is connected/)
  })
})
