/**
 * A sermon is not a song because it shares a song's word pairs.
 *
 * Replayed with the worship team's lists on 19 services (12 Dec 2026), the
 * matcher put up 86 songs; 31 of them nobody sang, 11 of those in the sermon,
 * a prayer or the close, each on three word pairs of the song in a half minute
 * of preaching. `talkedEntry` holds an entry whose line has none of the song's
 * words three in their order while the room talks: a half minute of more than
 * TALK_WORDS words, or a gate that heard little voice. The song and the words
 * here are made up; the shape is the replays'.
 */
import { describe, expect, it } from 'vitest'
import { SongEntry, SongIndex, TALK_WORDS, pulpitOnly, shouldFollow, songRuns, talkedEntry } from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: slides.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: `${id}-${i}-t`, kind: 'text', text }] }))
  }) as unknown as ServiceItem

const harbour = song(
  'harbour-light',
  'You are the harbour light\nGuiding every wandering ship',
  'When the waters rise around me\nYou are the harbour light',
  'Faithful keeper of the morning\nFaithful keeper of my soul'
)
const fields = song('open-fields', 'Run through the open fields\nSing of the open sky', 'Morning breaks on the hills\nGolden over the valley')

const preaching =
  'So I want you to understand this morning, church, that God does not wait for you to fix yourself before he comes. ' +
  'He came when you were still far off, when the waters were rising and you had nothing in your hands. ' +
  'That is grace. That is the gospel. And if you are here today and you feel like a ship without a harbour, hear me: ' +
  'he is the keeper of your soul, the keeper of your morning, faithful to the end. The keeper of your soul, I said.'

describe('a song entered on its word pairs while the room talks', () => {
  const index = new SongIndex([harbour, fields])

  it('is held when the line has none of its words three in order', () => {
    const m = index.match(preaching, null)!
    expect(m.itemId).toBe('harbour-light')
    // Over the matcher's own bars, and not the pulpit's formulas,
    expect(new SongEntry().observe(m.itemId, 0, shouldFollow(m, false, true), m.fresh, m.cover, m.hits, 0.4)).toBe(true)
    expect(pulpitOnly(m)).toBe(false)
    // in a half minute far wordier than singing.
    expect(preaching.split(/\s+/).length).toBeGreaterThan(TALK_WORDS)
    expect(talkedEntry(songRuns(harbour), 'The keeper of your soul, I said.', preaching, 0.4)).toBe(true)
  })

  it('is held on a quiet gate however few the words', () => {
    expect(talkedEntry(songRuns(harbour), 'the keeper of your soul and your morning', 'he is the keeper of your soul and your morning', 0.2)).toBe(true)
  })

  it('is taken when the line sings three of its words in order', () => {
    // "keeper of the morning", talk or not: a run is what a sung line makes and a coincidence does not.
    expect(talkedEntry(songRuns(harbour), 'Faithful keeper of the morning', preaching, 0.1)).toBe(false)
  })

  it('is taken while the room sings, run or not', () => {
    const sung = 'harbour light. You are. the harbour. guiding. every ship. when the waters. rise around'
    expect(talkedEntry(songRuns(harbour), 'when the waters. rise around', sung, 0.9)).toBe(false)
    // And with no gate reporting, only the words count.
    expect(talkedEntry(songRuns(harbour), 'when the waters. rise around', sung, undefined)).toBe(false)
  })
})
