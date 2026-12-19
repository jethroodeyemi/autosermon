/**
 * Macros as stored and as run: what a saved macro is read back as, the rules
 * the collections are kept to, the Macros tab's moves, and a macro's actions
 * expanded in place on a slide or in another macro (never round in circles).
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MACRO_COLLECTION,
  DEFAULT_MACRO_COLOR,
  coerceMacro,
  coerceMacroCollection,
  copyOfMacro,
  macrosIn,
  newMacro,
  nextMacroName,
  settleMacroCollections,
  withMacroAdded,
  withMacroAt,
  withMacroMoved
} from '../../src/shared/macros'
import { MAX_EXPANDED_ACTIONS, coerceSlideAction, describeSlideAction, expandMacros } from '../../src/shared/slide-actions'
import type { Macro, MacroCollection, SlideAction } from '../../src/shared/types'

const macro = (id: string, actions: SlideAction[], name = id): Macro => ({ ...newMacro(name, 1), id, actions })
const clear = (id: string): SlideAction => ({ id, kind: 'clear', target: 'all' })
const run = (id: string, macroId: string): SlideAction => ({ id, kind: 'macro', macroId })

describe('a stored macro', () => {
  it('is read back whole, with what cannot be read set to the defaults', () => {
    expect(coerceMacro(null)).toBeNull()
    expect(coerceMacro([])).toBeNull()
    const m = coerceMacro({ id: 'm1', name: '  Walk in  ', color: '#B91C1C', icon: 'bell', startup: true, createdAt: 5, actions: [{ id: 'a', kind: 'clear', target: 'media' }, { kind: 'nonsense' }] })
    expect(m).toMatchObject({ id: 'm1', name: 'Walk in', color: '#b91c1c', icon: 'bell', startup: true, createdAt: 5, updatedAt: 5 })
    expect(m?.actions).toEqual([{ id: 'a', kind: 'clear', target: 'media' }])
    expect(coerceMacro({ name: '', color: 'red', icon: 'spaceship', startup: 'yes' })).toMatchObject({ name: 'Macro', color: DEFAULT_MACRO_COLOR, icon: 'macro', startup: false })
    expect(coerceMacro({ name: 'x'.repeat(200) })?.name).toHaveLength(80)
  })

  it('keeps the new kinds a macro can run, and drops them when they are not whole', () => {
    expect(coerceSlideAction({ id: 'a', kind: 'macro', macroId: 'm2' })).toEqual({ id: 'a', kind: 'macro', macroId: 'm2' })
    expect(coerceSlideAction({ id: 'a', kind: 'macro' })).toBeNull()
    expect(coerceSlideAction({ id: 'a', kind: 'capture', target: 'recording', op: 'start' })).toEqual({ id: 'a', kind: 'capture', target: 'recording', op: 'start' })
    expect(coerceSlideAction({ id: 'a', kind: 'capture', target: 'tape', op: 'start' })).toBeNull()
    expect(coerceSlideAction({ id: 'a', kind: 'switcher', op: 'cut', source: 'camera-1' })).toMatchObject({ op: 'cut', source: 'camera-1' })
    expect(coerceSlideAction({ id: 'a', kind: 'switcher', op: 'macro', index: 2 })).toMatchObject({ op: 'macro', index: 2 })
    expect(coerceSlideAction({ id: 'a', kind: 'switcher', op: 'macro', index: -1 })).toBeNull()
    expect(coerceSlideAction({ id: 'a', kind: 'switcher', op: 'macro', index: 1.5 })).toBeNull()
    expect(coerceSlideAction({ id: 'a', kind: 'video-input', inputId: 'cam' })).toEqual({ id: 'a', kind: 'video-input', inputId: 'cam' })
    expect(coerceSlideAction({ id: 'a', kind: 'audio', assetId: 'song' })).toEqual({ id: 'a', kind: 'audio', assetId: 'song' })
  })

  it('names each kind in a few words', () => {
    const names = { macro: () => 'Walk in', source: () => 'Camera 2', atemMacro: (i: number) => (i === 0 ? 'Intro' : undefined) }
    expect(describeSlideAction({ id: 'a', kind: 'macro', macroId: 'm' }, names)).toBe('Macro “Walk in”')
    expect(describeSlideAction({ id: 'a', kind: 'macro', macroId: 'm' })).toBe('Macro (missing)')
    expect(describeSlideAction({ id: 'a', kind: 'capture', target: 'stream', op: 'stop' })).toBe('End stream')
    expect(describeSlideAction({ id: 'a', kind: 'switcher', op: 'cut', source: 'c2' }, names)).toBe('Cut to “Camera 2”')
    expect(describeSlideAction({ id: 'a', kind: 'switcher', op: 'macro', index: 0 }, names)).toBe('ATEM macro “Intro”')
    expect(describeSlideAction({ id: 'a', kind: 'switcher', op: 'macro', index: 4 }, names)).toBe('ATEM macro 5')
    expect(describeSlideAction({ id: 'a', kind: 'switcher', op: 'black', on: false })).toBe('Up from black')
  })

  it('is copied with ids of its own, doing the same', () => {
    const source = macro('m1', [clear('a1')], 'Walk in')
    const copy = copyOfMacro(source, 'Walk in copy', 9)
    expect(copy.id).not.toBe('m1')
    expect(copy.actions[0].id).not.toBe('a1')
    expect(copy).toMatchObject({ name: 'Walk in copy', actions: [{ kind: 'clear', target: 'all' }], createdAt: 9 })
  })

  it('gets the next free name', () => {
    expect(nextMacroName([])).toBe('Macro')
    expect(nextMacroName([macro('a', [], 'Macro'), macro('b', [], 'macro 2')])).toBe('Macro 3')
  })
})

describe('collections', () => {
  const m1 = macro('m1', [])
  const m2 = macro('m2', [])
  const m3 = macro('m3', [])

  it('always has one, names only macros there are, each once, and puts a macro in none into the first', () => {
    expect(settleMacroCollections([], [])).toEqual({ collections: [{ ...DEFAULT_MACRO_COLLECTION, macroIds: [] }], changed: true })
    const kept: MacroCollection[] = [
      { id: 'c1', name: 'A', macroIds: ['m1', 'gone'] },
      { id: 'c1', name: 'Twin', macroIds: [] },
      { id: 'c2', name: 'B', macroIds: ['m2'] }
    ]
    expect(settleMacroCollections([m1, m2, m3], kept)).toEqual({
      collections: [
        { id: 'c1', name: 'A', macroIds: ['m1', 'm3'] },
        { id: 'c2', name: 'B', macroIds: ['m2'] }
      ],
      changed: true
    })
    const settled = [{ id: 'c1', name: 'A', macroIds: ['m1', 'm2', 'm3'] }]
    expect(settleMacroCollections([m1, m2, m3], settled)).toEqual({ collections: settled, changed: false })
  })

  it('reads a stored collection with each id once', () => {
    expect(coerceMacroCollection({ id: 'c', name: '', macroIds: ['a', 'a', 7, 'b'] })).toEqual({ id: 'c', name: 'Collection', macroIds: ['a', 'b'] })
    expect(coerceMacroCollection('c')).toBeNull()
  })

  it('adds, moves and places as the Macros tab does', () => {
    const list: MacroCollection[] = [
      { id: 'c1', name: 'A', macroIds: ['m1', 'm2'] },
      { id: 'c2', name: 'B', macroIds: ['m3'] }
    ]
    expect(withMacroAdded(list, 'c2', 'm1')[1].macroIds).toEqual(['m3', 'm1'])
    expect(withMacroAdded(list, 'c1', 'm1')).toEqual(list)
    expect(withMacroMoved(list, 'c1', 'c2', 'm2').map((c) => c.macroIds)).toEqual([['m1'], ['m3', 'm2']])
    expect(withMacroMoved(list, 'c1', 'c1', 'm2')).toEqual(list)
    expect(withMacroAt(list, 'c1', 'm2', 0)[0].macroIds).toEqual(['m2', 'm1'])
    expect(withMacroAt(list, 'c1', 'm1', 99)[0].macroIds).toEqual(['m2', 'm1'])
    expect(macrosIn(list[0], [m2, m1, m3]).map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(macrosIn(undefined, [m1])).toEqual([])
  })
})

describe('a macro run from a slide or another macro', () => {
  it('runs in place, all the way down', () => {
    const inner = macro('inner', [clear('i1')])
    const outer = macro('outer', [run('o1', 'inner'), { id: 'o2', kind: 'clear', target: 'media' }])
    const byId = new Map([inner, outer].map((m) => [m.id, m]))
    const why: string[] = []
    const out = expandMacros([{ id: 's1', kind: 'clear', target: 'slide' }, run('s2', 'outer'), { id: 's3', kind: 'clear', target: 'props' }], (id) => byId.get(id), (w) => why.push(w))
    expect(out.map((a) => a.id)).toEqual(['s1', 'i1', 'o2', 's3'])
    expect(why).toEqual([])
  })

  it('leaves out a macro that runs itself, however far down, and one that was deleted', () => {
    const a = macro('a', [clear('a1'), run('a2', 'b')], 'A')
    const b = macro('b', [clear('b1'), run('b2', 'a'), run('b3', 'deleted')], 'B')
    const byId = new Map([a, b].map((m) => [m.id, m]))
    const why: string[] = []
    const out = expandMacros([run('s', 'a')], (id) => byId.get(id), (w) => why.push(w))
    expect(out.map((x) => x.id)).toEqual(['a1', 'b1'])
    expect(why).toEqual(['macro “A” runs itself, so it was not run again', 'macro deleted is no longer in the library'])
    // A macro run by its own tile starts with itself on the trail.
    expect(expandMacros(a.actions, (id) => byId.get(id), () => undefined, new Set(['a'])).map((x) => x.id)).toEqual(['a1', 'b1'])
  })

  it('stops at its cap, once, however many macros fan out', () => {
    const wide = macro('wide', Array.from({ length: 50 }, (_, i) => clear(`w${i}`)))
    const fan = macro('fan', Array.from({ length: 10 }, (_, i) => run(`f${i}`, 'wide')))
    const byId = new Map([wide, fan].map((m) => [m.id, m]))
    const why: string[] = []
    const out = expandMacros([run('s', 'fan')], (id) => byId.get(id), (w) => why.push(w))
    expect(out).toHaveLength(MAX_EXPANDED_ACTIONS)
    expect(why).toEqual([`actions past the first ${MAX_EXPANDED_ACTIONS} left out`])
  })
})
