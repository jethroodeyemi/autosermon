/**
 * Which tiles of the Program panel's All outputs view play (18 Oct).
 *
 * The panel lets one screen move and draws the rest still, so it opens one
 * decoder. The slot goes to a screen the room watches: a stage monitor listed
 * before the projector, which is common, took it and left the projector's
 * tile as a poster.
 */
import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Output, ProgramState } from '@shared/types'
import { MultiviewView } from '@/components/slide/MultiviewView'

// Each tile says only which screen it is and whether it is drawn still.
vi.mock('@/components/slide/ProgramView', () => ({
  ProgramView: ({ output, still }: { output: Output; still?: boolean }) =>
    React.createElement('i', { 'data-tile': output.id, 'data-still': String(Boolean(still)) })
}))
vi.mock('@/components/slide/StageView', () => ({
  StageView: ({ output, still }: { output: Output; still?: boolean }) =>
    React.createElement('i', { 'data-tile': output.id, 'data-still': String(Boolean(still)) })
}))

const screen = (id: string, role: 'audience' | 'stage', enabled = true): Output =>
  ({ id, name: id, role, enabled, blackout: false }) as unknown as Output

/** Each tile's screen and whether it is still, in the order drawn. */
const tiles = (outputs: Output[], live?: number): Array<[string, boolean]> => {
  const html = renderToStaticMarkup(
    React.createElement(MultiviewView, { state: { outputs } as unknown as ProgramState, self: null, width: 640, layouts: [], live })
  )
  return Array.from(html.matchAll(/data-tile="([^"]+)" data-still="(true|false)"/g), (m) => [m[1], m[2] === 'true'])
}

describe('the live tiles of a multiview', () => {
  it('gives the one player to the projector when the stage monitor is listed first', () => {
    expect(tiles([screen('stage', 'stage'), screen('projector', 'audience'), screen('lobby', 'audience')], 1)).toEqual([
      ['stage', true],
      ['projector', false],
      ['lobby', true]
    ])
  })

  it('passes over screens switched off', () => {
    expect(tiles([screen('desk', 'audience', false), screen('stage', 'stage'), screen('projector', 'audience')], 1)).toEqual([
      ['desk', true],
      ['stage', true],
      ['projector', false]
    ])
  })

  it('lets a stage screen move when no audience screen is on', () => {
    expect(tiles([screen('projector', 'audience', false), screen('stage', 'stage')], 1)).toEqual([
      ['projector', true],
      ['stage', false]
    ])
  })

  it('moves every screen that is on when not limited, and none when the limit is nought', () => {
    const outputs = [screen('stage', 'stage'), screen('desk', 'audience', false), screen('projector', 'audience')]
    expect(tiles(outputs)).toEqual([
      ['stage', false],
      ['desk', true],
      ['projector', false]
    ])
    expect(tiles(outputs, 0).every(([, still]) => still)).toBe(true)
  })
})
