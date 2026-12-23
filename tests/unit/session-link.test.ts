/** What a session is linked to, and the type it has when nobody chose one (shared/session-link.ts). */
import { describe, expect, it } from 'vitest'
import { guessedKind, linkIsSung, linkedIds } from '../../src/shared/session-link'
import type { ItemKind } from '../../src/shared/types'

const PLAYLISTS = [
  { id: 'songs', itemIds: ['a', 'b'] },
  { id: 'mixed', itemIds: ['a', 'talk'] },
  { id: 'empty', itemIds: [] }
]
const KINDS: Record<string, ItemKind> = { a: 'song', b: 'song', talk: 'presentation' }
const item = (id: string): { kind: ItemKind } | undefined => (KINDS[id] ? { kind: KINDS[id] } : undefined)

describe('the items a session is linked to', () => {
  it('are its playlist’s in order, or the one it names', () => {
    expect(linkedIds({ playlistId: 'songs' }, PLAYLISTS)).toEqual(['a', 'b'])
    expect(linkedIds({ presentationId: 'talk' }, PLAYLISTS)).toEqual(['talk'])
    expect(linkedIds({ playlistId: null, presentationId: null }, PLAYLISTS)).toEqual([])
    expect(linkedIds({ playlistId: 'gone' }, PLAYLISTS)).toEqual([])
  })

  it('are both on a schedule from before, each once', () => {
    expect(linkedIds({ playlistId: 'mixed', presentationId: 'talk' }, PLAYLISTS)).toEqual(['a', 'talk'])
  })
})

describe('the type of a session nobody chose one for', () => {
  const guess = (name: string, link: { playlistId?: string; presentationId?: string }): string => guessedKind(name, linkIsSung(link, PLAYLISTS, item))

  it('is what its name says', () => {
    expect(guess('Sermon', { presentationId: 'a' })).toBe('word')
    expect(guess('Praise & Worship', { presentationId: 'talk' })).toBe('praise')
  })

  it('is singing when the name says nothing and all that is linked is sung', () => {
    expect(guess('Part one', { playlistId: 'songs' })).toBe('praise')
    expect(guess('Part one', { presentationId: 'a' })).toBe('praise')
  })

  it('is nothing in particular otherwise', () => {
    expect(guess('Part one', { playlistId: 'mixed' })).toBe('other')
    expect(guess('Part one', { playlistId: 'empty' })).toBe('other')
    expect(guess('Part one', { presentationId: 'gone' })).toBe('other')
    expect(guess('Part one', {})).toBe('other')
  })
})
