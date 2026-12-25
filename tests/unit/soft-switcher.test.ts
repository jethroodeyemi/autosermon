/**
 * This computer's switcher (main/services/stream/soft.ts), pressed as an
 * operator presses an ATEM's panel, with the clock and the timers here.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { SoftSwitcher, type PlayerMedia, type SoftContext } from '../../src/main/services/stream/soft'
import { coercePanel, defaultPanel, type SwitcherCommand, type SwitcherPanel, type SwitcherView } from '../../src/shared/switcher'
import { fadeAmount, transitionPosition } from '../../src/shared/switcher-picture'
import type { VideoInput } from '../../src/shared/types'

const camera = (id: string, name = id): VideoInput => ({ id, name, device: name, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false })
const context: SoftContext = { screens: [{ id: 'live', name: 'Livestream' }], cameras: {}, macros: [], outs: [] }

let now = 0
let waiting: Array<{ at: number; fn: () => void }> = []
let changes = 0
let saved: SwitcherPanel | null = null
let files: Record<string, PlayerMedia> = {}
let sw: SoftSwitcher

const pass = (ms: number): void => {
  const to = now + ms
  for (;;) {
    const due = waiting.filter((t) => t.at <= to).sort((a, b) => a.at - b.at)[0]
    if (!due) break
    waiting = waiting.filter((t) => t !== due)
    now = due.at
    due.fn()
  }
  now = to
}
const view = (): SwitcherView => sw.view(context)
const press = (c: SwitcherCommand): void => sw.command(c)
const buses = (): [string | null, string | null] => [view().program, view().preview]

beforeEach(() => {
  now = 1_000_000
  waiting = []
  changes = 0
  saved = null
  files = {
    loop: { id: 'loop', name: 'Loop', clip: true, durationMs: 10_000 },
    bumper: { id: 'bumper', name: 'Bumper', clip: true, durationMs: 4000 },
    logo: { id: 'logo', name: 'Logo', clip: false, durationMs: null }
  }
  sw = new SoftSwitcher({
    now: () => now,
    later: (ms, fn) => {
      const t = { at: now + ms, fn }
      waiting.push(t)
      return () => {
        waiting = waiting.filter((x) => x !== t)
      }
    },
    changed: () => {
      changes += 1
    },
    save: (panel) => {
      saved = panel
    },
    media: (id) => files[id] ?? null
  })
  sw.setInputs([camera('a'), camera('b'), camera('c')], [], 'cam:b')
})

describe('the buses', () => {
  it('begin on the lead camera, with another on Preview', () => {
    expect(buses()).toEqual(['cam:b', 'cam:a'])
    expect(view().sources.map((s) => s.key).slice(0, 4)).toEqual(['cam:a', 'cam:b', 'cam:c', 'slides'])
  })

  it('cut: Preview goes on air and what was there comes to Preview', () => {
    press({ kind: 'preview', source: 'cam:c' })
    press({ kind: 'cut' })
    expect(buses()).toEqual(['cam:c', 'cam:b'])
  })

  it('a press on Program puts it straight on air, and never leaves both buses on one source', () => {
    press({ kind: 'program', source: 'cam:a' })
    expect(buses()).toEqual(['cam:a', 'cam:b'])
    press({ kind: 'program', source: 'cam:c' })
    expect(buses()).toEqual(['cam:c', 'cam:b'])
  })

  it('a camera removed from Settings leaves the buses and whatever showed it', () => {
    press({ kind: 'key', key: 0, set: { fill: 'cam:c' } })
    press({ kind: 'program', source: 'cam:c' })
    sw.setInputs([camera('a'), camera('b')], [], 'cam:b')
    expect(buses()).toEqual(['cam:b', 'cam:a'])
    expect(view().keys[0].fill).toBeNull()
    expect(saved?.keys[0].fill).toBeNull()
  })

  it('with no cameras has the slides, and black behind them', () => {
    sw.setInputs([], [])
    expect(buses()).toEqual(['slides', 'black'])
  })

  it('refuses a source it has not got', () => {
    expect(() => press({ kind: 'program', source: 'atem:1' })).toThrow('That is not a source on the switcher.')
  })
})

describe('a transition', () => {
  it('runs for its rate on the wall clock, then swaps the buses', () => {
    press({ kind: 'auto' })
    expect(view().transition).toMatchObject({ active: true, clock: { at: now, from: 0, leftMs: 500 } })
    expect(buses()).toEqual(['cam:b', 'cam:a'])
    pass(250)
    expect(transitionPosition(view().transition, now)).toBe(0.5)
    // Auto again does nothing while it runs.
    press({ kind: 'auto' })
    pass(250)
    expect(buses()).toEqual(['cam:a', 'cam:b'])
    expect(view().transition).toMatchObject({ active: false, clock: null, position: 0 })
  })

  it('cut while it runs ends it at once', () => {
    press({ kind: 'auto' })
    pass(100)
    press({ kind: 'cut' })
    expect(buses()).toEqual(['cam:a', 'cam:b'])
    pass(1000)
    expect(buses()).toEqual(['cam:a', 'cam:b'])
  })

  it('each style keeps its own length, and the panel’s Duration sets the one chosen', () => {
    press({ kind: 'style', style: 'wipe', pattern: 'circle' })
    expect(view().transition).toMatchObject({ style: 'wipe', rateMs: 1000, wipe: { pattern: 'circle' } })
    press({ kind: 'rate', ms: 1500 })
    expect(view().transition.rateMs).toBe(1500)
    press({ kind: 'style', style: 'mix' })
    expect(view().transition.rateMs).toBe(500)
    expect(saved?.rates).toMatchObject({ mix: 500, wipe: 1500 })
  })

  it('the fader bar holds it part way, takes it back, or ends it; Auto goes on from there', () => {
    press({ kind: 'position', position: 0.4 })
    expect(view().transition).toMatchObject({ active: true, position: 0.4, clock: null })
    press({ kind: 'position', position: 0 })
    expect(view().transition.active).toBe(false)
    expect(buses()).toEqual(['cam:b', 'cam:a'])
    press({ kind: 'position', position: 0.4 })
    press({ kind: 'auto' })
    expect(view().transition.clock).toEqual({ at: now, from: 0.4, leftMs: 300 })
    pass(300)
    expect(buses()).toEqual(['cam:a', 'cam:b'])
    press({ kind: 'position', position: 0.9 })
    press({ kind: 'position', position: 1 })
    expect(buses()).toEqual(['cam:b', 'cam:a'])
  })

  it('previewed, it runs on Preview and changes nothing on air', () => {
    press({ kind: 'previewTransition', on: true })
    press({ kind: 'auto' })
    expect(view().transition).toMatchObject({ active: true, preview: true })
    pass(500)
    expect(buses()).toEqual(['cam:b', 'cam:a'])
    expect(view().transition).toMatchObject({ active: false, preview: true })
  })

  it('flip flop runs the next one the other way', () => {
    press({ kind: 'style', style: 'dve', move: 'pushLeft' })
    press({ kind: 'dve', set: { flipFlop: true } })
    press({ kind: 'auto' })
    pass(1000)
    expect(view().transition.dve.reverse).toBe(true)
    press({ kind: 'cut' })
    expect(view().transition.dve.reverse).toBe(true)
  })

  it('takes the keys chosen with it, with the background or alone, and always something', () => {
    press({ kind: 'next', part: 0, on: true })
    press({ kind: 'next', part: 'background', on: false })
    press({ kind: 'next', part: 0, on: false })
    expect(view().transition.next).toEqual({ background: false, keys: [true, false] })
    press({ kind: 'cut' })
    expect(buses()).toEqual(['cam:b', 'cam:a'])
    expect(view().keys.map((k) => k.onAir)).toEqual([true, false])
    press({ kind: 'auto' })
    pass(500)
    expect(view().keys[0].onAir).toBe(false)
  })
})

describe('the keys', () => {
  it('Picture in picture is Key 1 as a box: the first camera not on air, in the corner pressed', () => {
    press({ kind: 'pip', position: 'topRight', on: true })
    expect(view().keys[0]).toMatchObject({ type: 'dve', fill: 'cam:a', onAir: true })
    press({ kind: 'key', key: 0, set: { fill: 'cam:c' } })
    press({ kind: 'pip', position: 'bottomLeft' })
    expect(view().keys[0]).toMatchObject({ fill: 'cam:c', onAir: true, dve: { x: 0.19, y: 0.81 } })
    press({ kind: 'pip', on: false })
    expect(view().keys[0].onAir).toBe(false)
  })

  it('a downstream key cuts on, fades with its own Auto, or goes with the next transition', () => {
    press({ kind: 'dsk', dsk: 0, set: { fill: 'screen:live', rateMs: 800 } })
    press({ kind: 'dskOnAir', dsk: 0, on: true })
    expect(view().dsks[0]).toMatchObject({ fill: 'screen:live', onAir: true, active: false })
    press({ kind: 'dskAuto', dsk: 0 })
    expect(view().dsks[0]).toMatchObject({ onAir: true, active: true, clock: { leftMs: 800 } })
    pass(800)
    expect(view().dsks[0]).toMatchObject({ onAir: false, active: false })
    press({ kind: 'dskTie', dsk: 0, on: true })
    press({ kind: 'auto' })
    pass(500)
    expect(view().dsks[0].onAir).toBe(true)
    // What is over the picture is kept for the next service.
    expect(saved?.dsks[0].onAir).toBe(true)
  })

  it('there are two of each', () => {
    expect(() => press({ kind: 'keyOnAir', key: 2, on: true })).toThrow('There is no key 3.')
    expect(() => press({ kind: 'dskOnAir', dsk: 5, on: true })).toThrow('There is no downstream key 6.')
  })
})

describe('fade to black', () => {
  it('goes to black, back up, and turns round part way', () => {
    const amount = (): number => fadeAmount(view().fade, now)
    press({ kind: 'fadeRate', ms: 1000 })
    press({ kind: 'fadeToBlack' })
    pass(400)
    expect(amount()).toBeCloseTo(0.4)
    press({ kind: 'fadeToBlack' })
    expect(amount()).toBeCloseTo(0.4)
    pass(200)
    expect(amount()).toBeCloseTo(0.2)
    pass(200)
    expect(view().fade).toMatchObject({ black: false, active: false })
    press({ kind: 'fadeToBlack' })
    pass(1000)
    expect(view().fade).toMatchObject({ black: true, active: false })
    press({ kind: 'fadeToBlack' })
    pass(1000)
    expect(amount()).toBe(0)
  })
})

describe('the media players', () => {
  it('a clip plays from its start as it goes on air, and stops at its end', () => {
    press({ kind: 'player', player: 0, media: 'bumper', loop: false })
    expect(view().players[0]).toMatchObject({ media: { id: 'bumper', name: 'Bumper' }, clip: true, playing: false, pausedAt: 0 })
    press({ kind: 'preview', source: 'media:1' })
    expect(view().players[0].playing).toBe(false)
    press({ kind: 'auto' })
    // It is seen from the start of the transition, so it plays from there.
    expect(view().players[0]).toMatchObject({ playing: true, startedAt: now, pausedAt: null })
    const began = now
    pass(500)
    expect(view().players[0].startedAt).toBe(began)
    pass(3500)
    expect(view().players[0]).toMatchObject({ playing: false, pausedAt: 4 })
    // Off and on again: from the start.
    press({ kind: 'program', source: 'cam:a' })
    press({ kind: 'program', source: 'media:1' })
    expect(view().players[0]).toMatchObject({ playing: true, startedAt: now })
  })

  it('one stopped by hand while it is up stays stopped, and goes on where it was', () => {
    press({ kind: 'player', player: 1, media: 'loop' })
    press({ kind: 'program', source: 'media:2' })
    pass(12_500)
    press({ kind: 'player', player: 1, playing: false })
    expect(view().players[1]).toMatchObject({ playing: false, pausedAt: 2.5 })
    press({ kind: 'preview', source: 'cam:c' })
    expect(view().players[1].playing).toBe(false)
    press({ kind: 'player', player: 1, playing: true })
    expect(view().players[1].startedAt).toBe(now - 2500)
  })

  it('Restart takes a clip back to its first frame: one playing plays on from there, one stopped waits there', () => {
    press({ kind: 'player', player: 1, media: 'loop' })
    press({ kind: 'program', source: 'media:2' })
    pass(2500)
    press({ kind: 'player', player: 1, begin: true })
    expect(view().players[1]).toMatchObject({ playing: true, startedAt: now, pausedAt: null })
    pass(1500)
    press({ kind: 'player', player: 1, playing: false })
    press({ kind: 'player', player: 1, begin: true })
    expect(view().players[1]).toMatchObject({ playing: false, startedAt: null, pausedAt: 0 })
  })

  it('a still has nothing to play', () => {
    press({ kind: 'player', player: 0, media: 'logo' })
    press({ kind: 'program', source: 'media:1' })
    expect(view().players[0]).toMatchObject({ clip: false, playing: false, startedAt: null, pausedAt: null })
    expect(() => press({ kind: 'player', player: 0, media: 'gone' })).toThrow('That file is not in the media library.')
  })
})

describe('its set-up', () => {
  it('is saved as it is worked, and read back whole', () => {
    press({ kind: 'color', color: 1, value: '#FF0000' })
    press({ kind: 'dip', source: 'color:2' })
    press({ kind: 'super', set: { layout: 'four' } })
    press({ kind: 'superBox', box: 2, set: { source: 'cam:c' } })
    press({ kind: 'master', gainDb: -200 })
    expect(saved).toMatchObject({ colors: ['#000000', '#ff0000'], dip: 'color:2', audio: { masterDb: -60 } })
    expect(coercePanel(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
    sw.load(defaultPanel())
    expect(view().colors[1].color).toBe('#ffffff')
  })

  it('has the sound of each input, the slides and the players', () => {
    sw.setInputs([{ ...camera('a'), audioInputId: 'mic' }], [{ id: 'mic', name: 'Camera sound', device: 'Mic' }])
    press({ kind: 'audio', channel: 'mic', gainDb: -12 })
    press({ kind: 'audio', channel: 'app', mix: 'on' })
    expect(view().audio?.channels.map((c) => [c.id, c.mix, c.gainDb])).toEqual([
      ['mic', 'afv', -12],
      ['app', 'on', 0],
      ['media:1', 'afv', 0],
      ['media:2', 'afv', 0]
    ])
    expect(() => press({ kind: 'audio', channel: 'gone', mix: 'on' })).toThrow('That is not a sound on the switcher.')
  })

  it('tells the windows after every press', () => {
    const before = changes
    press({ kind: 'keyOnAir', key: 1, on: true })
    press({ kind: 'position', position: 0.2 })
    expect(changes).toBe(before + 2)
  })
})
