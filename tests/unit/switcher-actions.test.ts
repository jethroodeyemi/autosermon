/**
 * What a slide, a macro or a timer can do on the Live page's switcher
 * (shared/switcher-actions.ts): kept only when it is whole, named in a few
 * words, and pressed on this computer's switcher as the panel's keys are.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { coerceSlideAction, describeSlideAction } from '../../src/shared/slide-actions'
import { readSwitcherAction, switcherOffers, switcherPress, type SwitcherCall } from '../../src/shared/switcher-actions'
import { PIP_POSITIONS, SUPER_LAYOUTS, SWITCHER_STYLES, type SwitcherView } from '../../src/shared/switcher'
import { SoftSwitcher, type SoftContext } from '../../src/main/services/stream/soft'
import { offView } from '../../src/main/services/stream/atem-view'
import type { VideoInput } from '../../src/shared/types'

const WHOLE: SwitcherCall[] = [
  { op: 'cut', source: 'cam:a' },
  { op: 'preview', source: 'slides' },
  { op: 'auto' },
  { op: 'style', style: 'wipe' },
  { op: 'key', index: 1, on: true },
  { op: 'dsk', index: 0, on: false },
  { op: 'pip', position: 'topLeft' },
  { op: 'pip', position: null },
  { op: 'super', layout: 'four' },
  { op: 'player', index: 1, do: 'restart' },
  { op: 'audio', channel: 'app', mix: 'afv' },
  { op: 'macro', index: 3 },
  { op: 'black', on: true }
]

describe('one saved', () => {
  it('is read back as it was, and nothing else with it', () => {
    for (const call of WHOLE) {
      expect(readSwitcherAction({ ...call, extra: 1 }), JSON.stringify(call)).toEqual(call)
      expect(coerceSlideAction({ id: 'a', kind: 'switcher', ...call })).toEqual({ id: 'a', kind: 'switcher', ...call })
    }
  })

  it('is dropped when it is not whole', () => {
    for (const raw of [
      {},
      { op: 'nothing' },
      { op: 'cut' },
      { op: 'preview', source: '  ' },
      { op: 'style', style: 'spin' },
      { op: 'key', index: 0 },
      { op: 'key', index: -1, on: true },
      { op: 'key', index: 0.5, on: true },
      { op: 'dsk', index: 99, on: true },
      { op: 'pip' },
      { op: 'pip', position: 'middle' },
      { op: 'super', layout: 'nine' },
      { op: 'player', index: 0, do: 'eject' },
      { op: 'player', do: 'play' },
      { op: 'audio', channel: 'app', mix: 'loud' },
      { op: 'audio', mix: 'on' },
      { op: 'macro', index: 100 },
      { op: 'black' }
    ])
      expect(readSwitcherAction(raw), JSON.stringify(raw)).toBeNull()
  })

  it('is named in a few words', () => {
    const names = { source: () => 'Choir', channel: () => 'Pulpit mic' }
    expect(WHOLE.map((call) => describeSlideAction({ id: 'a', kind: 'switcher', ...call }, names))).toEqual([
      'Cut to “Choir”',
      'Preview “Choir”',
      'Auto (Preview to Program)',
      'Wipe transition',
      'Key 2 on',
      'DSK 1 off',
      'Picture in picture: Top left',
      'Picture in picture off',
      'Super source: Four',
      'Restart media player 2',
      'Audio “Pulpit mic” AFV',
      'ATEM macro 4',
      'Fade to black'
    ])
    expect(describeSlideAction({ id: 'a', kind: 'switcher', op: 'audio', channel: 'gone', mix: 'on' })).toBe('Audio (missing) on')
  })
})

describe('pressed on this computer', () => {
  const camera = (id: string): VideoInput => ({ id, name: id, device: id, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false })
  const context: SoftContext = { screens: [{ id: 'live', name: 'Livestream' }], cameras: {}, macros: [], outs: [] }
  let now = 0
  let waiting: Array<{ at: number; fn: () => void }> = []
  let sw: SoftSwitcher
  const view = (): SwitcherView => sw.view(context)
  const pass = (ms: number): void => {
    now += ms
    for (const t of waiting.filter((x) => x.at <= now)) {
      waiting = waiting.filter((x) => x !== t)
      t.fn()
    }
  }
  /** Does one, and says how it went. */
  const run = (call: SwitcherCall): 'pressed' | 'done' | null => {
    const press = switcherPress(call, view())
    if (press === null || press === 'done') return press
    sw.command(press)
    return 'pressed'
  }

  beforeEach(() => {
    now = 1_000_000
    waiting = []
    sw = new SoftSwitcher({
      now: () => now,
      later: (ms, fn) => {
        const t = { at: now + ms, fn }
        waiting.push(t)
        return () => {
          waiting = waiting.filter((x) => x !== t)
        }
      },
      changed: () => undefined,
      save: () => undefined,
      media: (id) => (id === 'loop' ? { id, name: 'Loop', clip: true, durationMs: 10_000 } : id === 'logo' ? { id, name: 'Logo', clip: false, durationMs: null } : null)
    })
    sw.setInputs([camera('pulpit'), camera('choir')], [], 'cam:pulpit')
  })

  it('Preview, a wipe and Auto, one after the other, as a macro does them', () => {
    expect(run({ op: 'cut', source: 'cam:pulpit' })).toBe('pressed')
    expect(run({ op: 'preview', source: 'slides' })).toBe('pressed')
    expect(run({ op: 'style', style: 'wipe' })).toBe('pressed')
    expect(run({ op: 'auto' })).toBe('pressed')
    expect(view().transition).toMatchObject({ style: 'wipe', active: true })
    pass(view().transition.rateMs)
    expect([view().program, view().preview]).toEqual(['slides', 'cam:pulpit'])
    expect(run({ op: 'cut', source: 'cam:gone' })).toBeNull()
  })

  it('a key only with something in it; off always', () => {
    expect(run({ op: 'dsk', index: 0, on: true })).toBeNull()
    sw.command({ kind: 'dsk', dsk: 0, set: { fill: 'screen:live' } })
    expect(run({ op: 'dsk', index: 0, on: true })).toBe('pressed')
    expect(view().dsks[0]!.onAir).toBe(true)
    expect(run({ op: 'dsk', index: 0, on: false })).toBe('pressed')
    expect(view().dsks[0]!.onAir).toBe(false)
    expect(run({ op: 'key', index: 1, on: true })).toBeNull()
    expect(run({ op: 'key', index: 5, on: false })).toBeNull()
  })

  it('picture in picture at each place, then off, still the box it was', () => {
    for (const p of PIP_POSITIONS) {
      expect(run({ op: 'pip', position: p.id }), p.label).toBe('pressed')
      expect(view().keys[0]).toMatchObject({ onAir: true, type: 'dve', dve: { x: p.place.x, y: p.place.y } })
    }
    expect(run({ op: 'pip', position: null })).toBe('pressed')
    expect(view().keys[0]).toMatchObject({ onAir: false, type: 'dve', dve: { x: PIP_POSITIONS.at(-1)!.place.x } })
  })

  it('a clip plays, pauses and starts again; a picture has nothing to play', () => {
    expect(run({ op: 'player', index: 0, do: 'play' })).toBeNull()
    sw.command({ kind: 'player', player: 0, media: 'logo' })
    expect(run({ op: 'player', index: 0, do: 'play' })).toBeNull()
    sw.command({ kind: 'player', player: 0, media: 'loop' })
    expect(run({ op: 'player', index: 0, do: 'play' })).toBe('pressed')
    expect(view().players[0]).toMatchObject({ playing: true, startedAt: now })
    const began = now
    pass(3000)
    expect(run({ op: 'player', index: 0, do: 'pause' })).toBe('pressed')
    expect(view().players[0]).toMatchObject({ playing: false, pausedAt: 3 })
    expect(began).toBe(now - 3000)
    // From its first frame, and playing, though it was stopped.
    expect(run({ op: 'player', index: 0, do: 'restart' })).toBe('pressed')
    expect(view().players[0]).toMatchObject({ playing: true, startedAt: now })
  })

  it('a sound, a layout, and black only when it is not that way already', () => {
    expect(run({ op: 'audio', channel: 'app', mix: 'on' })).toBe('pressed')
    expect(view().audio!.channels.find((c) => c.id === 'app')!.mix).toBe('on')
    expect(run({ op: 'audio', channel: 'gone', mix: 'on' })).toBeNull()
    expect(run({ op: 'super', layout: 'four' })).toBe('pressed')
    expect(view().super!.boxes.filter((b) => b.on)).toHaveLength(4)
    expect(run({ op: 'black', on: false })).toBe('done')
    expect(run({ op: 'black', on: true })).toBe('pressed')
    // On its way there already.
    expect(run({ op: 'black', on: true })).toBe('done')
    pass(view().fade.rateMs)
    expect(view().fade.black).toBe(true)
    expect(run({ op: 'black', on: false })).toBe('pressed')
    // An ATEM's own macros are only an ATEM's.
    expect(run({ op: 'macro', index: 0 })).toBeNull()
  })

  it('the menus offer what it has', () => {
    const has = switcherOffers(view())
    expect(has).toMatchObject({ atem: false, keys: 2, dsks: 2, players: 2, layouts: true, macros: [] })
    expect(has.styles).toEqual(SWITCHER_STYLES.map((s) => s.id))
    expect(has.sources).toContainEqual(['cam:choir', 'choir'])
    expect(has.channels).toContainEqual(['app', 'Slides'])
    expect(SUPER_LAYOUTS.length).toBeGreaterThan(0)
  })
})

it('nothing can be done on an ATEM that is not connected', () => {
  for (const call of WHOLE) expect(switcherPress(call, offView()), JSON.stringify(call)).toBeNull()
})
