/**
 * The sample sermon is followed as it is preached.
 *
 * A new library ships it so presentation-follow has something to show on the
 * first run: its notes are what a preacher says over each slide, and the
 * follower reads a slide by its notes. If the notes stopped moving the deck,
 * the sample would demonstrate nothing.
 */
import { describe, expect, it } from 'vitest'
import { sampleSermonName, sampleSermonSlides } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower } from '../../src/main/services/director/deck'
import { findBook } from '../../src/main/services/bible/books'

const sermon = (): ServiceItem => ({
  id: 'sample-sermon',
  kind: 'presentation',
  name: sampleSermonName(),
  color: '#8b9cf5',
  slides: sampleSermonSlides(),
  tags: [],
  createdAt: 0,
  updatedAt: 0
})

describe('the sample sermon', () => {
  it('has notes on every slide', () => {
    for (const slide of sampleSermonSlides()) expect(slide.notes?.trim(), slide.title).toBeTruthy()
  })

  it('moves on to a point when the preacher announces it', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(2, 0)
    expect(deck.requests('p1', 'Number two: the shepherd restores.')).toEqual([{ to: 3, why: 'point' }])
  })

  it('moves on when the next slide is preached', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(3, 0)
    expect(
      deck.hear(
        'yea though I walk through the valley of the shadow of death I will fear no evil for thou art with me',
        20_000
      )
    ).toEqual({ to: 4, why: 'words' })
  })

  it('goes to the slide whose notes cite the verse being read', () => {
    const deck = new DeckFollower(sermon())
    deck.sync(4, 0)
    const psalms = findBook('Psalms')!.index
    expect(deck.slideQuoting([{ bookIndex: psalms, chapter: 23, verse: 6 }])).toBe(5)
  })
})
