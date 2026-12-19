/**
 * Themes and props with motion kept whole by the library (motion in and out,
 * the words' motion, a timed move to another theme), and AI notes set in a
 * slide theme (shared/verse-slide.ts noteSlide). The looks are a test
 * fixture made from a made-up brand.
 */
import { describe, expect, it } from 'vitest'
import { BROADCAST, broadcastLooks, dummyBrand } from '../fixtures/broadcast-looks'
import { defaultTextStyle } from '../../src/shared/defaults'
import { NOTE_LABEL, noteSlide } from '../../src/shared/verse-slide'
import { coerceProp, coerceTheme } from '../../src/main/services/formats'
import type { AiNote, Theme } from '../../src/shared/types'

const looks = broadcastLooks(dummyBrand({ name: 'Test Chapel' }), 'camera-1', 1000)

describe('looks with motion', () => {
  it('are kept whole by the library', () => {
    for (const t of looks.themes) {
      const kept = coerceTheme(t)!
      expect(kept.layers.map((l) => l.motion)).toEqual(t.layers.map((l) => l.motion))
      expect(kept.textMotion).toEqual(t.textMotion)
      expect(kept.next ?? null).toEqual(t.next ?? null)
      expect(kept.textSlots?.map((s) => s.motion)).toEqual(t.textSlots?.map((s) => s.motion))
    }
    for (const p of looks.props) {
      const kept = coerceProp(p)!
      expect(kept.slide.layers.map((l) => [l.kind, l.motion])).toEqual(p.slide.layers.map((l) => [l.kind, l.motion]))
    }
  })
})


describe('an AI note set in a slide theme', () => {
  const note = (id: string, type: AiNote['type'], text: string): AiNote => ({ id, text, type, at: 0, starred: false, shared: true })
  const point = looks.themes.find((t) => t.id === BROADCAST.point)!

  it('puts the note in the Text box and what it is in the theme’s Title box', () => {
    const s = noteSlide(note('n1', 'point', 'Faith responds to challenges'), point)
    expect(s.layers.map((l) => [l.name, l.kind === 'text' ? l.text : ''])).toEqual([
      ['Title', NOTE_LABEL.point],
      ['Text', 'Faith responds to challenges']
    ])
  })

  it('keeps the label as the same layer from note to note, so only the words come in again', () => {
    const a = noteSlide(note('n1', 'point', 'One'), point)
    const b = noteSlide(note('n2', 'point', 'Two'), point)
    expect(a.layers[0].id).toBe(b.layers[0].id)
    expect(a.layers[1].id).not.toBe(b.layers[1].id)
  })

  it('shows the words alone in a theme with no Title box', () => {
    const plain: Theme = { ...point, id: 'plain', textSlots: [], textStyle: defaultTextStyle() }
    expect(noteSlide(note('n1', 'quote', 'Words'), plain).layers.map((l) => l.name)).toEqual(['Text'])
  })
})
