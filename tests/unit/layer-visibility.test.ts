/**
 * A layer's Visibility (shared/visibility.ts): shown on the screens only
 * while its conditions on the slide's text boxes hold, as ProPresenter's.
 */
import { describe, expect, it } from 'vitest'
import { coerceShowWhen, conditionsHold, shownLayers } from '../../src/shared/visibility'
import { coerceLayer } from '../../src/main/services/formats'
import { displayPage } from '../../src/main/services/server/pages'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Layer, LayerShowWhen, TextLayer } from '../../src/shared/types'

const box = (id: string, name: string, text: string): TextLayer => ({
  id,
  kind: 'text',
  name,
  rect: { x: 100, y: 100, w: 800, h: 200 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle(),
  highlights: [],
  linkedKey: null
})

const accent = (showWhen?: LayerShowWhen): Layer =>
  ({
    id: 'accent',
    kind: 'shape',
    name: 'Accent',
    rect: { x: 96, y: 684, w: 12, h: 348 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill: '#f5b942',
    stroke: null,
    radius: 0,
    ...(showWhen ? { showWhen } : {})
  }) as Layer

const onlyWithWords: LayerShowWhen = { match: 'all', conditions: [{ box: 'Text', test: 'has-text' }] }

describe('a layer’s Visibility', () => {
  it('shows a theme’s accent bar beside words and hides it on a slide without any', () => {
    // Reported from the desk: the bar stood alone on the livestream between songs.
    expect(conditionsHold(accent(onlyWithWords), [box('w', 'Text', 'Amazing grace')])).toBe(true)
    expect(conditionsHold(accent(onlyWithWords), [box('w', 'Text', '   ')])).toBe(false)
    expect(conditionsHold(accent(onlyWithWords), [])).toBe(false)
  })

  it('finds the box the way a theme does: by name, then by what the name says', () => {
    // A song's "Lyrics" box is the words; "points-title" is a title; an old "Slide text 1" says nothing, and is the main box.
    expect(conditionsHold(accent(onlyWithWords), [box('w', 'Lyrics', 'How sweet')])).toBe(true)
    expect(conditionsHold(accent({ match: 'all', conditions: [{ box: 'Title', test: 'has-text' }] }), [box('t', 'points-title', 'Notices')])).toBe(true)
    expect(conditionsHold(accent(onlyWithWords), [box('w', 'Slide 1', 'Words')])).toBe(true)
  })

  it('needs all of its conditions, or any one', () => {
    const both = (match: 'all' | 'any'): Layer =>
      accent({ match, conditions: [{ box: 'Title', test: 'has-text' }, { box: 'Text', test: 'no-text' }] })
    const layers = [box('t', 'Title', 'Welcome'), box('w', 'Text', 'And words')]
    expect(conditionsHold(both('all'), layers)).toBe(false)
    expect(conditionsHold(both('any'), layers)).toBe(true)
  })

  it('leaves a layer without conditions alone, and the list as it was when none has any', () => {
    const layers = [box('w', 'Text', ''), accent()]
    expect(shownLayers(layers)).toBe(layers)
    expect(shownLayers([box('w', 'Text', ''), accent(onlyWithWords)]).map((l) => l.id)).toEqual(['w'])
  })

  it('keeps conditions on disk, and drops what is not one', () => {
    expect(coerceShowWhen({ match: 'any', conditions: [{ box: ' Title ', test: 'no-text' }, { box: '', test: 'has-text' }, { box: 'X', test: 'maybe' }] })).toEqual({
      match: 'any',
      conditions: [{ box: 'Title', test: 'no-text' }]
    })
    expect(coerceShowWhen({ match: 'all', conditions: [] })).toBeNull()
    expect(coerceShowWhen('always')).toBeNull()
    expect(coerceLayer({ ...accent(onlyWithWords) })?.showWhen).toEqual(onlyWithWords)
    expect(coerceLayer({ ...accent(), showWhen: { conditions: 'x' } })).not.toHaveProperty('showWhen')
  })
})

describe('the browser display’s script', () => {
  it('still parses with Visibility in it', () => {
    const html = displayPage({} as never)
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!)
    expect(scripts.length).toBeGreaterThan(0)
    for (const js of scripts) expect(() => new Function(js)).not.toThrow()
    expect(html).toContain('function shownLayers')
  })
})
