/**
 * Two files of one song on the same list.
 *
 * s01, 2 Oct, NVIDIA engine. The church's library holds the medley "In My Life
 * / You Get The Glory" twice: as that, and as "I've Come Back To Say", whose
 * one line of its own is "I've come back to say, thank You". Both were on the
 * playlist. From 25:26 to 27:37 the room sang it and the screens went from one
 * file to the other seven times, every time `entered`: the slide up was
 * another verse of the same words, so a line of the file not up carried three
 * fresh pairs and cleared the entry bar. The words on the screens were the
 * same either way; the operator's playlist highlight jumped between the two.
 *
 * `songUpHolds` keeps the song up on the screens when it holds every word pair
 * the line shares with the other file, and lets a line through that carries a
 * pair only the other holds.
 */
import { describe, expect, it } from 'vitest'
import { SongEntry, SongIndex, shouldFollow, songUpHolds } from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: slides.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: `${id}-${i}-t`, kind: 'text', text }] }))
  }) as unknown as ServiceItem

// Both files as the s01 playlist had them.
const medley = song(
  'in-my-life',
  'In my life be glorified, be glorified\nIn my life be glorified, be glorified',
  'In my life be glorified be glorified\nIn my life be glorified, be glorified',
  'In my life be glorified, be glorified\nIn my life be glorified, be glorified',
  'You get the glory, You get the praise,\nYou take the honor,',
  'I just wanna say thank You\nThank You',
  'You get the glory,\nYou get the praise',
  'You take the honor,\nI just wanna say thank You',
  'Thank You',
  'Thank You\nThank you, Thank you lord,',
  'Thank you, Thank you',
  'You get the glory,\nYou get the praise,',
  'You take the honor,\nI just wanna say thank You',
  'Thank You',
  'Thank You\nIn my life be glorified, be glorified'
)
const comeBack = song(
  'come-back-to-say',
  'In my life be glorified\nBe glorified',
  'In my life\nIn my life be glorified',
  'You get the glory\nYou get the praise',
  'You take the honor\nI just want to say, thank You',
  'You get the glory\nYou get the praise',
  'You take the honor\nI just want to say',
  'I’ve come back to say, thank You\nThank You Lord, thank You',
  'Here’s my life be glorified\nBe lifted high',
  'Here’s my life\nBe lifted high'
)
// The song after them on the night, so the list is not the two files alone.
const everything = song(
  'my-everything',
  'If the highest place I reach is at Your feet\nThen I have reached the highest place',
  'You are my everything, my everything\nYou are my everything'
)

/**
 * What the director does with a heard line over a song up: a line the song up holds every pair of is
 * read again inside it (`songUpHolds`), and a line naming another song is put to the entry bar.
 */
const read = (index: SongIndex, heard: string, up: { itemId: string; slideIndex: number }) => {
  const named = index.match(heard, up)!
  const m = songUpHolds(named, up.itemId) ? index.match(heard, up, up.itemId)! : named
  const same = m.itemId === up.itemId
  const enters = !same && new SongEntry().observe(m.itemId, 0, shouldFollow(m, false, true), m.fresh, m.cover, m.hits, 0.82)
  return { named, m, enters, follows: same && shouldFollow(m, true, true) }
}

describe('two files of one song', () => {
  const index = new SongIndex([medley, comeBack, everything])

  // The director's half minute of settled lines at each moment, as the run heard them.
  const at1540 =
    'doubt. Me back from the bar. promise. Thank you and your Lord. Lord. Let go enough. the purple case. You owe you God hold. over. ' +
    'And I come back to say it. Thank you. Thank you. Lord. you all. Oh, you get the flower. get the glory, you get the praise.'
  const at1569 =
    'And I come back to say it. Thank you. Thank you. Lord. you all. Oh, you get the flower. get the glory, you get the praise. You got the bread. ' +
    'takes me on? Who take me on? I just want to say you get a new one. the glory You get the prayer. I just want to say I come back here. Thank you, thank you, Lord.'
  const at1615 =
    "Thank you. I'm not sure. I come back to say. can't do that. you, Lord. you all. You get the glory, you get the glory, you get the bread, you get the bread. " +
    'pray me. the fantasy. You get it. the glory, you get the glory. You get the praise. You can praise.'

  it('names the file not up on a line both files hold', () => {
    // 25:40: I've Come Back To Say up on its slide 6; the room sings the chorus, which it holds on slides 2 and 4.
    const m = index.match(at1540, { itemId: 'come-back-to-say', slideIndex: 6 })!
    expect(m.itemId).toBe('in-my-life')
    // Three pairs fresh against the slide up: the entry bar alone took it.
    expect(m.fresh).toBeGreaterThanOrEqual(3)
    expect(new SongEntry().observe(m.itemId, 0, true, m.fresh, m.cover, m.hits, 0.82)).toBe(true)
    // None of them new to the song up.
    expect(m.novel).toBe(0)
    expect(songUpHolds(m, 'come-back-to-say')).toBe(true)
  })

  it.each([
    ['25:40, the chorus, from its slide 6', at1540, 6, [2, 4]],
    ['26:09, the thank-yous, from its slide 5', at1569, 5, [6]],
    ['26:55, the chorus again, from its slide 6', at1615, 6, [2, 4]]
  ] as Array<[string, string, number, number[]]>)('keeps the file up, on its own slide of the words, at %s', (_, heard, slideIndex, slides) => {
    const { named, m, enters, follows } = read(index, heard, { itemId: 'come-back-to-say', slideIndex })
    expect(named.itemId).toBe('in-my-life')
    expect(enters).toBe(false)
    expect(m.itemId).toBe('come-back-to-say')
    expect(slides).toContain(m.slideIndex)
    expect(follows).toBe(true)
  })

  it('still enters the other file on the words only it holds', () => {
    // 25:26: the medley up on its slide 8; "I've come back to say" is the second file's own line.
    const heard =
      'doubt. Me back from the bar. promise. Thank you and your Lord. Lord. Let go enough. the purple case. You owe you God hold. over. And I come back to say it. Thank you.'
    const { named, m, enters } = read(index, heard, { itemId: 'in-my-life', slideIndex: 8 })
    expect(named.novel).toBeGreaterThanOrEqual(1)
    expect(m.itemId).toBe('come-back-to-say')
    expect(m.slideIndex).toBe(6)
    expect(enters).toBe(true)
  })

  it('leaves a song change with new words alone', () => {
    // 27:54, the next song: none of its words are the medley's.
    const heard = 'Thank you, Lord. thank you. If the highest place I reach is at your feet, then'
    const { m, enters } = read(index, heard, { itemId: 'come-back-to-say', slideIndex: 6 })
    expect(m.itemId).toBe('my-everything')
    expect(enters).toBe(true)
  })

  it('holds nothing with nothing up, nor for the song up itself', () => {
    const m = index.match(at1540, null)!
    expect(m.novel).toBe(m.pairs)
    expect(songUpHolds({ ...m, novel: 0 }, null)).toBe(false)
    expect(songUpHolds({ ...m, novel: 0 }, m.itemId)).toBe(false)
  })
})
