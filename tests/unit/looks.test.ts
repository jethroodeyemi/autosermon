/**
 * Looks: what every audience screen shows, saved under a name and switched to
 * in one go (shared/looks.ts).
 *
 * A look is made from the audience screens as they are, written back onto
 * them when it goes live, and kept up to date when a screen is changed by hand
 * while it is live. Stage screens are never in one. A look read from a file is
 * kept only when it can be read, and a name already taken gets a number.
 */
import { describe, expect, it } from 'vitest'
import type { Look, Output } from '../../src/shared/types'
import {
  MAX_LOOKS,
  applyLook,
  coerceLook,
  coerceLooks,
  freeLookName,
  lookFromOutputs,
  lookIsShowing,
  lookScreenOf,
  withScreen,
  withoutScreen
} from '../../src/shared/looks'

const ALL = { videoInput: true, media: true, slides: true, props: true, messages: true }

const output = (id: string, over: Partial<Output> = {}): Output => ({
  id,
  name: id,
  displayId: null,
  windowed: true,
  enabled: true,
  scriptureLayoutId: null,
  notesLayoutId: null,
  themeId: null,
  blackout: false,
  showTimer: false,
  layers: { ...ALL },
  role: 'audience',
  stageLayoutId: null,
  background: null,
  ...over
})

const screens = (): Output[] => [
  output('main', { themeId: 'theme-full' }),
  output('live', { themeId: 'theme-lower-third', scriptureLayoutId: 'layout-lower', layers: { ...ALL, media: false } }),
  output('stage', { role: 'stage', stageLayoutId: 'stage-1' })
]

describe('making a look', () => {
  it('keeps every audience screen as it is, and no stage screen', () => {
    const look = lookFromOutputs('  Sermon   look ', screens(), 'look-1')
    expect(look.id).toBe('look-1')
    expect(look.name).toBe('Sermon look')
    expect(Object.keys(look.screens)).toEqual(['main', 'live'])
    expect(look.screens.live).toEqual({
      layers: { ...ALL, media: false },
      themeId: 'theme-lower-third',
      scriptureLayoutId: 'layout-lower',
      scriptureBoxes: null,
      notesLayoutId: null,
      notesBoxes: null
    })
  })

  it('keeps which of its themes’ boxes a screen sets the verse, the reference, the note and its label in', () => {
    const mapped = output('main', {
      scriptureLayoutId: 'theme-beside',
      scriptureBoxes: { verse: 'slot-words', reference: null },
      notesBoxes: { note: 'slot-point', label: 'slot-kind' }
    })
    const look = lookFromOutputs('Sermon', [mapped])
    expect(look.screens.main).toMatchObject({
      scriptureBoxes: { verse: 'slot-words', reference: null },
      notesBoxes: { note: 'slot-point', label: 'slot-kind' }
    })
    // A mapping that names nothing is none, so a screen with no mapping reads one way.
    expect(lookScreenOf(output('x', { scriptureBoxes: {}, notesBoxes: { note: '' } }))).toMatchObject({ scriptureBoxes: null, notesBoxes: null })
  })

  it('a look without a name is called Look', () => {
    expect(lookFromOutputs('   ', screens()).name).toBe('Look')
  })

  it('reads a screen saved before layers existed as showing every layer', () => {
    const old = { ...output('old'), layers: undefined } as unknown as Output
    expect(lookScreenOf(old).layers).toEqual(ALL)
  })
})

describe('switching to a look', () => {
  const worship: Look = {
    id: 'worship',
    name: 'Worship',
    screens: {
      main: { layers: { ...ALL, props: false }, themeId: null, scriptureLayoutId: null, notesLayoutId: 'layout-notes' },
      live: { layers: { ...ALL }, themeId: 'theme-lyrics', scriptureLayoutId: null, notesLayoutId: null },
      stage: { layers: { ...ALL, slides: false }, themeId: 'theme-x', scriptureLayoutId: null, notesLayoutId: null }
    }
  }

  it('writes each screen’s layers and themes onto it, and leaves the stage screen alone', () => {
    const before = screens()
    const after = applyLook(worship, before)
    expect(after.find((o) => o.id === 'main')).toMatchObject({ layers: { ...ALL, props: false }, themeId: null, notesLayoutId: 'layout-notes' })
    expect(after.find((o) => o.id === 'live')).toMatchObject({ layers: ALL, themeId: 'theme-lyrics', scriptureLayoutId: null })
    expect(after.find((o) => o.id === 'stage')).toBe(before[2])
    expect(lookIsShowing(worship, after)).toBe(true)
    expect(lookIsShowing(worship, before)).toBe(false)
  })

  it('keeps the rest of a screen: its name, colour, monitor and blackout', () => {
    const before = screens().map((o) => (o.id === 'main' ? { ...o, background: '#00b140', blackout: true, displayId: 2 } : o))
    const main = applyLook(worship, before).find((o) => o.id === 'main')
    expect(main).toMatchObject({ name: 'main', background: '#00b140', blackout: true, displayId: 2 })
  })

  it('a screen added after the look was made keeps what it has', () => {
    const before = [...screens(), output('foyer', { themeId: 'theme-foyer' })]
    expect(applyLook(worship, before).find((o) => o.id === 'foyer')).toBe(before[3])
  })

  it('gives the very same screens back when the look is already showing', () => {
    const now = screens()
    expect(applyLook(lookFromOutputs('Same', now), now)).toBe(now)
  })

  it('writes the boxes it maps onto a screen, and a different mapping is a different look', () => {
    const look: Look = {
      id: 'beside',
      name: 'Beside',
      screens: {
        main: { layers: { ...ALL }, themeId: null, scriptureLayoutId: 'theme-beside', scriptureBoxes: { verse: 'slot-words', reference: 'slot-ref' }, notesLayoutId: null }
      }
    }
    const after = applyLook(look, screens())
    expect(after.find((o) => o.id === 'main')).toMatchObject({ scriptureLayoutId: 'theme-beside', scriptureBoxes: { verse: 'slot-words', reference: 'slot-ref' }, notesBoxes: null })
    expect(lookIsShowing(look, after)).toBe(true)
    const moved = after.map((o) => (o.id === 'main' ? { ...o, scriptureBoxes: { verse: 'slot-words', reference: null } } : o))
    expect(lookIsShowing(look, moved)).toBe(false)
  })

  it('does not share its layers with the screens it was written onto', () => {
    const after = applyLook(worship, screens())
    after.find((o) => o.id === 'live')!.layers.media = false
    expect(worship.screens.live.layers.media).toBe(true)
  })
})

describe('keeping a live look up to date', () => {
  it('a screen changed by hand is written into the look', () => {
    const look = lookFromOutputs('Sermon', screens())
    const changed = output('main', { themeId: 'theme-other', layers: { ...ALL, messages: false } })
    const next = withScreen(look, changed)
    expect(next).not.toBe(look)
    expect(next.screens.main).toMatchObject({ themeId: 'theme-other', layers: { ...ALL, messages: false } })
    expect(next.screens.live).toBe(look.screens.live)
  })

  it('an unchanged screen, or a stage screen, leaves the look as it was', () => {
    const now = screens()
    const look = lookFromOutputs('Sermon', now)
    expect(withScreen(look, now[0])).toBe(look)
    expect(withScreen(look, now[2])).toBe(look)
  })

  it('a new screen joins the look', () => {
    const look = lookFromOutputs('Sermon', screens())
    expect(Object.keys(withScreen(look, output('foyer')).screens)).toEqual(['main', 'live', 'foyer'])
  })

  it('a screen removed leaves every look', () => {
    const a = lookFromOutputs('A', screens())
    const b: Look = { id: 'b', name: 'B', screens: {} }
    const [a2, b2] = withoutScreen([a, b], 'live')
    expect(Object.keys(a2.screens)).toEqual(['main'])
    expect(b2).toBe(b)
    expect(Object.keys(a.screens)).toEqual(['main', 'live'])
  })
})

describe('reading looks', () => {
  it('keeps a whole look, and the screens in it that can be read', () => {
    const look = coerceLook({
      id: 'l1',
      name: 'Announcements',
      screens: {
        main: { layers: { media: false }, themeId: 'theme-a', scriptureLayoutId: '', notesLayoutId: 7 },
        bad: 'not a screen',
        list: [1, 2]
      }
    })
    expect(look).toEqual({
      id: 'l1',
      name: 'Announcements',
      screens: {
        main: { layers: { ...ALL, media: false }, themeId: 'theme-a', scriptureLayoutId: null, scriptureBoxes: null, notesLayoutId: null, notesBoxes: null }
      }
    })
  })

  it('a look without an id or a name is not one', () => {
    expect(coerceLook({ id: 'x', name: '  ' })).toBeNull()
    expect(coerceLook({ name: 'Worship' })).toBeNull()
    expect(coerceLook('Worship')).toBeNull()
    expect(coerceLook([])).toBeNull()
  })

  it('a look with no screens has none', () => {
    expect(coerceLook({ id: 'x', name: 'Empty', screens: null })).toEqual({ id: 'x', name: 'Empty', screens: {} })
  })

  it('a list drops junk and a repeated id, and keeps no more than the cap', () => {
    expect(coerceLooks('nope')).toEqual([])
    const read = coerceLooks([{ id: 'a', name: 'A' }, null, { id: 'a', name: 'Again' }, { id: 'b', name: 'B' }])
    expect(read.map((l) => l.name)).toEqual(['A', 'B'])
    const many = Array.from({ length: MAX_LOOKS + 5 }, (_, i) => ({ id: `l${i}`, name: `Look ${i}` }))
    expect(coerceLooks(many)).toHaveLength(MAX_LOOKS)
  })

  it('a name too long is cut short', () => {
    expect(coerceLook({ id: 'x', name: 'W'.repeat(200) })?.name).toHaveLength(60)
  })
})

describe('naming a look', () => {
  const looks: Look[] = [
    { id: '1', name: 'Worship', screens: {} },
    { id: '2', name: 'worship 2', screens: {} }
  ]

  it('a free name is kept; a taken one gets the next number, whatever its case', () => {
    expect(freeLookName(looks, 'Sermon')).toBe('Sermon')
    expect(freeLookName(looks, 'WORSHIP')).toBe('WORSHIP 3')
    expect(freeLookName([], '  ')).toBe('Look')
  })
})
