/**
 * Picking layers in the editors as every desktop app does.
 *
 * On a Mac the editors added to the selection only with Shift, so Command-click
 * on a message theme's words dropped its bar: the two could not be picked
 * together.
 */
import { describe, expect, it } from 'vitest'
import { pickHow, pickLayers } from '../../src/renderer/src/overlays/editor/layer-select'
import { aligned } from '../../src/renderer/src/overlays/editor/layer-order'

const ORDER = ['bar', 'words', 'logo', 'line']

describe('pickHow', () => {
  it('reads Command and Ctrl as toggle, Shift as a range, nothing as one', () => {
    expect(pickHow({ metaKey: true, ctrlKey: false, shiftKey: false })).toBe('toggle')
    expect(pickHow({ metaKey: false, ctrlKey: true, shiftKey: false })).toBe('toggle')
    expect(pickHow({ metaKey: false, ctrlKey: false, shiftKey: true })).toBe('range')
    expect(pickHow({ metaKey: false, ctrlKey: false, shiftKey: false })).toBe('only')
  })
})

describe('pickLayers', () => {
  it('picks one layer alone', () => {
    expect(pickLayers(ORDER, ['bar', 'logo'], 'bar', 'words', 'only')).toEqual(['words'])
  })

  it('adds a layer with Command, and takes it out again', () => {
    const both = pickLayers(ORDER, ['bar'], 'bar', 'words', 'toggle')
    expect(both).toEqual(['bar', 'words'])
    expect(pickLayers(ORDER, both, 'words', 'bar', 'toggle')).toEqual(['words'])
  })

  it('takes every layer between the last one clicked and this one with Shift, either way', () => {
    expect(pickLayers(ORDER, ['bar'], 'bar', 'logo', 'range')).toEqual(['bar', 'words', 'logo'])
    expect(pickLayers(ORDER, ['line'], 'line', 'words', 'range')).toEqual(['words', 'logo', 'line'])
  })

  it('keeps layers picked with Command outside the range', () => {
    expect(pickLayers(ORDER, ['line', 'bar'], 'bar', 'words', 'range')).toEqual(['line', 'bar', 'words'])
  })

  it('runs from the last picked layer when nothing was clicked yet', () => {
    expect(pickLayers(ORDER, ['words'], null, 'line', 'range')).toEqual(['words', 'logo', 'line'])
    expect(pickLayers(ORDER, [], null, 'logo', 'range')).toEqual(['logo'])
  })
})

describe('aligned', () => {
  const CANVAS = { w: 1920, h: 1080 }
  const bar = { id: 'bar', rect: { x: 0, y: 980, w: 1920, h: 100 } }
  const words = { id: 'words', rect: { x: 300, y: 1000, w: 600, h: 60 } }

  it('lines several layers up against each other', () => {
    const centred = aligned([bar, words], ['bar', 'words'], 'center', CANVAS)
    expect(centred.find((l) => l.id === 'words')?.rect.x).toBe(660)
    const middled = aligned([bar, words], ['bar', 'words'], 'middle', CANVAS)
    expect(middled.find((l) => l.id === 'words')?.rect.y).toBe(1000)
    expect(middled.find((l) => l.id === 'bar')?.rect.y).toBe(980)
  })

  it('lines one layer up against the slide', () => {
    expect(aligned([words], ['words'], 'right', CANVAS)[0].rect.x).toBe(1320)
    expect(aligned([words], ['words'], 'top', CANVAS)[0].rect.y).toBe(0)
  })

  it('leaves a locked layer, and gives the same array back when nothing moves', () => {
    const locked = { ...words, locked: true }
    expect(aligned([bar, locked], ['bar', 'words'], 'left', CANVAS).find((l) => l.id === 'words')).toBe(locked)
    const layers = [bar, words]
    expect(aligned(layers, ['bar'], 'left', CANVAS)).toBe(layers)
  })
})
