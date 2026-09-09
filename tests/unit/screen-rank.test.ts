/**
 * Who may take the screen from whom.
 *
 * The order of precedence is the part of the app a congregation experiences
 * most directly — whether the verse they are reading survives the next thing
 * the app thinks of — and nothing tested it. It was carrying two faults.
 *
 * One was that a claim was only recorded when a take-down was armed with it,
 * so setting "Clear after" to nought — an offered setting, described as
 * "Never cleared" — switched the whole order off, and an AI note would
 * overwrite a verse mid-reading.
 *
 * The other was that a refusal was silent. The director recorded every slide
 * a scripture card had declined as though it had gone up: its position moved,
 * so `singingNow` went true, so the renderer held back both the next verses
 * and the sermon notes for a worship set that was on no screen; and its
 * `lastSongAt` moved, so the idle clear took down the verse forty-five
 * seconds later.
 */
import { describe, expect, it } from 'vitest'
import { claimOf, outranked } from '../../src/main/services/screen-rank'

describe('what may take the screen', () => {
  it('lets a verse replace a song slide and a note', () => {
    expect(outranked('slide', 'verse')).toBe(false)
    expect(outranked('note', 'verse')).toBe(false)
  })

  it('will not let a note cover a verse a congregation is reading', () => {
    expect(outranked('verse', 'note')).toBe(true)
  })

  it('will not let a note cover the words a choir is singing', () => {
    expect(outranked('slide', 'note')).toBe(true)
  })

  it('will not let a song slide cover a verse', () => {
    expect(outranked('verse', 'slide')).toBe(true)
  })

  it('lets the same kind replace itself, so a set can move on', () => {
    expect(outranked('slide', 'slide')).toBe(false)
    expect(outranked('verse', 'verse')).toBe(false)
  })

  /*
   * An operator asks for no rank, and is refused by nothing. An empty screen
   * holds nothing, and refuses nothing.
   */
  it('never refuses a person', () => {
    expect(outranked('verse', undefined)).toBe(false)
    expect(outranked('slide', undefined)).toBe(false)
  })

  it('refuses nothing when the screen is the operator’s or empty', () => {
    expect(outranked(null, 'note')).toBe(false)
    expect(outranked(null, 'verse')).toBe(false)
  })
})

describe('the claim a show leaves behind', () => {
  /*
   * The regression this exists for: the claim used to be conditional on a
   * hold, so a church that never clears had no order of precedence at all.
   */
  it('is made by having a rank, whatever the hold', () => {
    expect(claimOf('verse')).toBe('verse')
    expect(claimOf('slide')).toBe('slide')
  })

  it('is nothing when a person chose what is up', () => {
    expect(claimOf(undefined)).toBe(null)
  })

  it('protects a verse on a church that never clears', () => {
    // "Clear after: 0" arms no timer. The verse must still outrank the note.
    const holding = claimOf('verse')
    expect(outranked(holding, 'note')).toBe(true)
    expect(outranked(holding, 'slide')).toBe(true)
  })
})
