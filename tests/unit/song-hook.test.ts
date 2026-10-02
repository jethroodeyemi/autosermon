/**
 * A song that is one short phrase, said rather than sung.
 *
 * s08, 2 Oct, NVIDIA engine. "Every Mountain Move" is the one line "Every
 * mountain move oh", so its whole lyric holds three word pairs, and twice a
 * sentence said aloud carried all three ("now" and "move" share a sound key):
 * at 482 s the leader over the band while the room sang the In Every Situation
 * medley, and at 2500 s the preacher in The WORD. Three fresh pairs is the
 * entry bar, so both times the hook took the screens.
 *
 * `hookHeld` keeps such a song off them while the gate hears speech, while the
 * song up is still being sung, and on a line whose own new words do not carry it.
 */
import { describe, expect, it } from 'vitest'
import {
  HOOK_PAIRS,
  SWITCH_AFTER_MS,
  SongEntry,
  SongIndex,
  hookHeld,
  newWordsAgree
} from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: slides.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: `${id}-${i}-t`, kind: 'text', text }] }))
  }) as unknown as ServiceItem

// The medley as the church's library has it, and the hook as the s08 playlist had it.
const medley = song(
  'in-every-situation',
  'In every situation ooo, For all condition eee\nYou must to learn to speak oo ee',
  'Dry bones come alive',
  'Eeh eh eh eh, (eeh eh eeh iyeh) eeh eh eh eh, (eeh eh eeh iyeh)\nYou must to learn to speak oo ee',
  'We have a God, Whose given us power and authority',
  'Everything that we speak and declare comes to pass\nWe have a Father, Whose made us the head not the tail',
  'I’m a child of God what I decree must come to pass\nE no mean say trouble trouble no go come oo',
  'E no mean say trial trial no go dey iee\nE no mean say trouble trouble no go',
  'No matter what you going through\nPower of life and death is in you',
  'Come alive, come alive, Come alive, come alive, come alive (eh)'
)
const hook = song('every-mountain-move', ...Array.from({ length: 15 }, () => 'Every mountain move oh\nEvery mountain move oh'))

describe('a song that is one short phrase', () => {
  const index = new SongIndex([medley, hook])

  it('holds no more word pairs than the entry bar asks for', () => {
    expect(index.pairCount('every-mountain-move')).toBe(3)
    expect(index.pairCount('every-mountain-move')).toBeLessThanOrEqual(HOOK_PAIRS)
    expect(index.pairCount('in-every-situation')).toBeGreaterThan(HOOK_PAIRS)
  })

  it('is carried whole by sentences said over the room', () => {
    // 482 s, over the medley, and 2500 s, in the sermon, as the run heard them. Against the whole
    // s08 list the half-minute windows around them name the hook at three fresh pairs, which clears
    // the entry bar (tests/asr/song-switch-replay.mjs).
    const said = [
      "it's time to declare now that every 12 pounds will come alive and every mountain we move.",
      'Mountain be thou move, and every mountain standing in the way of the people of God.'
    ]
    for (const line of said) expect(index.pairsInSong(line, 'every-mountain-move')).toBe(index.pairCount('every-mountain-move'))
    expect(new SongEntry().observe('every-mountain-move', 0, true, 3, 0.33, 3)).toBe(true)
  })

  it('is held while the song up is still being sung', () => {
    // Two sentences before, the room's "trouble trouble no go come" still agreed with the medley on its own.
    expect(newWordsAgree(index.match('Troubles, dribbles come along.', { itemId: 'in-every-situation', slideIndex: 0 }), 'in-every-situation')).toBe(true)
    const newWords = "it's time to declare now that every 12 pounds will come alive and every mountain we move."
    const carried = index.pairsInSong(newWords, 'every-mountain-move')
    expect(carried).toBe(3)
    // "Troubles, dribbles come along": the medley's own words, seconds before.
    expect(hookHeld(index.pairCount('every-mountain-move'), 6_000, carried)).toBe(true)
    expect(hookHeld(index.pairCount('every-mountain-move'), SWITCH_AFTER_MS - 1, carried)).toBe(true)
  })

  it('and on a line whose own new words are not the hook', () => {
    // The next sentence: the half-minute window still names the hook, the new words do not.
    const carried = index.pairsInSong('Hallelujah. One, two, one, two, three, go.', 'every-mountain-move')
    expect(carried).toBe(0)
    expect(hookHeld(index.pairCount('every-mountain-move'), 60_000, carried)).toBe(true)
  })

  it('and in a sermon, while the gate hears speech', () => {
    // 2500 s, The WORD: the gate called 0.30 of the last ten seconds voiced; nothing sung was up.
    const carried = index.pairsInSong('Mountain be thou move, and every mountain standing in the way of the people of God.', 'every-mountain-move')
    expect(hookHeld(index.pairCount('every-mountain-move'), Infinity, carried, 0.3)).toBe(true)
  })

  it('goes up once the song up has gone quiet and the room sings it', () => {
    const carried = index.pairsInSong('Every mountain move oh, every mountain move', 'every-mountain-move')
    expect(hookHeld(index.pairCount('every-mountain-move'), SWITCH_AFTER_MS, carried, 0.5)).toBe(false)
    expect(hookHeld(index.pairCount('every-mountain-move'), Infinity, carried, 1)).toBe(false)
    // With no gate reporting, the gate asks nothing.
    expect(hookHeld(index.pairCount('every-mountain-move'), Infinity, carried)).toBe(false)
  })

  it('leaves every longer song as it was', () => {
    expect(hookHeld(index.pairCount('in-every-situation'), 0, 0, 0)).toBe(false)
  })
})
