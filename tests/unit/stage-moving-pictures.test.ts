/**
 * Which pictures in a stage layout play when only so many may (21 Dec).
 *
 * The Program panel shows a stage screen in its own layout, and a layout made
 * of four screens played one film four times over on the desk, on top of the
 * four screens themselves: each new film waited for all of them. The panel
 * lets one picture move, as its All outputs view does.
 */
import { describe, expect, it } from 'vitest'
import { movingPictures, newStageObject } from '@shared/stage'
import type { Output, StageObject, StageObjectKind } from '@shared/types'

const screen = (id: string, role: 'audience' | 'stage', enabled = true): Output =>
  ({ id, name: id, role, enabled, blackout: false }) as unknown as Output
const object = (id: string, kind: StageObjectKind, outputId: string | null = null): StageObject => ({ ...newStageObject(kind), id, outputId })
const OUTPUTS = [screen('monitor', 'stage'), screen('desk', 'audience', false), screen('house', 'audience'), screen('stream', 'audience')]
const moving = (objects: StageObject[], live: number, where?: { host?: string; depth?: number }): string[] => [...movingPictures(objects, OUTPUTS, live, where)]

describe('the moving pictures of a stage layout', () => {
  const four = [object('m', 'output', 'monitor'), object('d', 'output', 'desk'), object('now', 'current-slide'), object('h', 'output', 'house'), object('s', 'output', 'stream')]

  it('gives the one player to the first audience screen that is on', () => {
    expect(moving(four, 1)).toEqual(['h'])
  })

  it('then to the current slide, then to a stage screen, and never to one switched off', () => {
    expect(moving(four, 3)).toEqual(['h', 's', 'now'])
    expect(moving(four, 9)).toEqual(['h', 's', 'now', 'm'])
    expect(moving(four, 0)).toEqual([])
  })

  it('plays the current slide in a layout that shows no screens', () => {
    expect(moving([object('words', 'current-text'), object('next', 'next-slide'), object('now', 'current-slide')], 1)).toEqual(['now'])
  })

  it('passes over a screen not picked, not found, or the one it is drawn on', () => {
    const objects = [object('none', 'output'), object('gone', 'output', 'sold'), object('self', 'output', 'house'), object('s', 'output', 'stream')]
    expect(moving(objects, 1, { host: 'house' })).toEqual(['s'])
  })

  it('passes over the screens of a layout already inside one, which are only named', () => {
    expect(moving([object('h', 'output', 'house'), object('now', 'current-slide')], 1, { depth: 1 })).toEqual(['now'])
  })
})
