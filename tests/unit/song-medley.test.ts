/**
 * Following a medley from one song to the next, on s16's thanksgiving set.
 *
 * The switch waits for the song up to go 15 s without the room singing it,
 * and on 27 Sep old words went on agreeing with a song the choir had left: the
 * match is made over the last half minute, so it names the song before for as
 * long as its lines are in there. Only a line's own new words say it is sung.
 */
import { describe, expect, it } from 'vitest'
import { SongIndex, newWordsAgree } from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: slides.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: `${id}-${i}-t`, kind: 'text', text }] }))
  }) as unknown as ServiceItem

// The slides as the church's library has them.
const myGod = song(
  'my-god',
  'My God is a good God (Yes, He is!)\nMy God is a good God (Yes, He is!)',
  'He lifts me up (He lifts me up)\nHe turns me around (He turns me around)',
  'He sets my feet upon the solid rock',
  'I feel like dancing\nI feel like jumping',
  'I feel like shouting\nI feel like clapping'
)
const oneThing = song(
  'one-thing',
  'One thing we ask of You\nOne thing that we desire',
  'And as we worship You Lord\nCome and change our hearts',
  'Arise, arise',
  'Let Your voice be heard'
)
const soGood = song(
  'so-good',
  'Lord you are so good',
  'Lord you are kind\nLord you are wonderful',
  'My Lord you are excellent\nExcellent is your name',
  'Excellent is your Power\nLord you are wonderful'
)
const victory = song(
  'victory',
  'He has given me victory\nAlmighty God has given me victory',
  'Hallelujah eh (Halle)',
  'Come and see what the Lord has done for me\nHe has taken away my sorrows and now I\'m free!'
)

describe('a line agrees with the song up on its own new words', () => {
  const index = new SongIndex([myGod, oneThing, soGood, victory])
  const up = { itemId: 'my-god', slideIndex: 0 }

  it('when they are that song', () => {
    expect(newWordsAgree(index.match('He lifts me up, he turns me around', up), 'my-god')).toBe(true)
  })

  it('and not when they are the next one', () => {
    // 7628 s: the window still held "is a mighty mighty God", and named My God Is a Good God.
    expect(newWordsAgree(index.match('What did we ask of you? One thing that we desire', up), 'my-god')).toBe(false)
  })

  it('and not when there are none', () => {
    // 7145 s: the paragraph was sent again with nothing added.
    expect(newWordsAgree(index.match('', up), 'my-god')).toBe(false)
  })
})
