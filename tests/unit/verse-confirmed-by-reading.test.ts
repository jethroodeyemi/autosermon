/**
 * References only the reading can confirm, off the verse audit of 8 Dec 2026.
 *
 * "Like the Psalmist said in that Psalm 136. He said, oh, give thanks unto the
 * Lord" was held as a chapter for the operator, and the verse read never went
 * up. "114 verse 4 says, The mountains…" and "103, verse 1 and 2 says,
 * Blessed…" lost their book to the recogniser: a chapter over 66 can only be a
 * psalm, but a number with "verse" is a hymn's too, so the reading decides.
 */
import { describe, expect, it } from 'vitest'
import { paragraphs, raised } from './detector-harness'

describe('a chapter held for the operator', () => {
  it('goes up as its first verse once that verse is read', () => {
    const found = raised(
      paragraphs([
        [0, 'And I need you from that place of gratefulness, like the'],
        [4_000, 'Like the Psalmist said in that Psalm 136. He said, oh, give thanks unto the Lord for what?']
      ])
    )
    expect(found).toEqual(['Psalms 136:1 (opening)', 'Psalms 136:1'])
  })

  it('stays held when what follows is not its first verse', () => {
    const found = raised(
      paragraphs([
        [0, 'We are in John 3 today, church.'],
        [5_000, 'For God so loved the world, that he gave his only begotten Son.']
      ])
    )
    expect(found).not.toContain('John 3:1')
  })

  it('stays held when the chapter is named twice and then preached', () => {
    // 8 Dec: the chapter waiting for its verse was let go after the line that named it again, and went up as its first verse.
    const found = raised(
      paragraphs([
        [0, 'Number twenty-five'],
        [3_400, 'In Numbers chapter 25, the people sinned against God.'],
        [8_000, 'And God is angry with them. There is a plague on the land.']
      ])
    )
    expect(found).not.toContain('Numbers 25:1')
  })

  it('stays held when only the book named and the pulpit\'s own words come back', () => {
    // 8 Dec (23wua): Jeremiah 11:1, "The word that came to Jeremiah from the LORD, saying", went up on "Jeremiah", "says" and "Lord".
    const found = raised(
      paragraphs([
        [0, "But what I'm living with you today is what he said in the book of Jeremiah chapter 11 and verse 29. He says,"],
        [3_000, 'He says, I know the thoughts I have for you.'],
        [6_000, 'They thoughts of good and not of evil to give you an expected end. Whatever the mountain is.'],
        [30_000, 'And somehow God provides it.'],
        [40_000, 'No matter how big the mountain is. Praise the Lord.']
      ])
    )
    expect(found).not.toContain('Jeremiah 11:1')
  })
})

describe('a book corrected aloud and lost by the recogniser', () => {
  const asked: Array<[number, string]> = [
    [0, 'You put Genesis chapter 33, verse 7 on the screen. Genesis chapter 33, verse 7.'],
    [9_000, 'Amen.'],
    [22_000, 'Ditanolomi, Ditanolomi thir three verse seven.'],
    [24_800, 'Ditanometer 3 verse 7']
  ]

  it('goes up as the verse with those numbers whose words are then read', () => {
    const found = raised(
      paragraphs([
        ...asked,
        [28_100, 'He says and'],
        [30_900, 'this he said to Judah.'],
        [33_700, 'You have the tribe of Judah today.'],
        [37_100, 'And these are the blessings.'],
        [39_300, 'He says, Oh Lord, hear the voice of Judah.']
      ])
    )
    expect(found).toEqual(['Genesis 33:7', 'Deuteronomy 33:7'])
  })

  it('leaves the verse up when nothing like another book\'s verse is read', () => {
    const found = raised(
      paragraphs([
        ...asked,
        [28_100, 'I decree and I declare by the unction of the Holy Spirit.'],
        [33_000, 'When you wake up in the morning and you cry to God, heaven will hear.']
      ])
    )
    expect(found).toEqual(['Genesis 33:7'])
  })
})

describe('a psalm with its book lost', () => {
  it('goes up once the reading matches it, with the range named', () => {
    const found = raised(
      paragraphs([
        [0, 'Scriptural maturity demands appreciation before evaluation. Demands what? Evaluation.'],
        [4_000, 'Appreciation before what someone. 103, verse 1 and 2 says, Blessed.'],
        [6_000, 'The Lord.']
      ])
    )
    expect(found).toEqual(['Psalms 103:1-2'])
  })

  it('waits for the reading when the first words of it were misheard', () => {
    const found = raised(
      paragraphs([
        [0, 'By your mercy, make it possible for me.'],
        [2_000, '114 verse 4 says, The mountains keep like ramps, and the ethu ill is like'],
        [16_000, 'lamps. It means even the strongest, most immovable things they cannot remain still when God appears.'],
        [27_000, 'Skip like rams and like little lambs in the name of Jesus.']
      ])
    )
    expect(found).toEqual(['Psalms 114:4'])
  })

  it('is not a hymn number, or a psalm nobody reads', () => {
    expect(raised(paragraphs([[0, 'Please turn to hymn 114 verse 4 and let us sing it together, all of us.']]))).toEqual([])
    expect(
      raised(
        paragraphs([
          [0, 'We counted them. 114, verse 4 of the minutes says the meeting is at six.'],
          [5_000, 'So please come early and bring a friend with you.']
        ])
      )
    ).toEqual([])
  })
})
