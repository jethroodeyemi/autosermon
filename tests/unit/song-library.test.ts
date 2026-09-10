/**
 * The matcher that decides which library song a service sang.
 *
 * The counterpart of `tests/asr/song-library.mjs`, which needs the church's
 * 3,219 .pro files and a minute to read them. What is pinned here is not the
 * accuracy — that is measured against the real library and the real recordings
 * — but the four things that make the accuracy believable, each of which was
 * got wrong at least once before it was got right:
 *
 *   - the answer comes from the words, not from the name;
 *   - a different filing of the same song is the same answer;
 *   - words the library does not hold are refused rather than guessed at;
 *   - a name on its own never carries a match.
 */
import { describe, expect, it } from 'vitest'

const { SongLibrary, sungSongs } = await import('../asr/song-library.mjs')

/*
 * A library small enough to read, filed the way the church files: the same song
 * twice under two names, a song whose name is one sound, and a running order
 * holding several songs in one file.
 */
const RIVER = [
  'There is a river flowing from the throne',
  'It carries healing to the barren land',
  'The stones cry out and the mountains bow down',
  'Every dry bone stands and breathes again'
]
const HARVEST = [
  'The harvest fields are white before us',
  'Send us out with lamps still burning',
  'Gather in the scattered sheaves',
  'Until the morning breaks'
]
const ANCHOR = [
  'My anchor holds within the veil',
  'Though tempest drives and billows roll',
  'The chain is fastened to the rock',
  'And will not slip or fail'
]
const CROWN = [
  'Bring the crown and lay it down',
  'Cast it at the wounded feet',
  'Every knee will bend before Him',
  'Every tongue confess'
]
const LAMP = [
  'Keep the lamp trimmed and burning',
  'The midnight cry will wake the sleeping',
  'Oil in the vessel and light in the window',
  'Watch until the bridegroom comes'
]

const library = new SongLibrary([
  { file: 'River.pro', name: 'There Is A River', title: null, uuid: 'u-river', lines: RIVER },
  {
    file: 'Healing Waters.pro',
    name: 'Healing Waters',
    title: null,
    uuid: 'u-river-2',
    // The same song filed again with a verse the first copy leaves out.
    lines: [...RIVER, 'And the leaves of the tree are for the mending of nations']
  },
  { file: 'Harvest.pro', name: 'The Harvest Fields', title: null, uuid: 'u-harvest', lines: HARVEST },
  // Filed without its last line, so the running order below holds a fuller
  // copy of it than its own file does.
  { file: 'Anchor.pro', name: 'My Anchor Holds', title: null, uuid: 'u-anchor', lines: ANCHOR.slice(0, 3) },
  { file: 'Crown.pro', name: 'Bring The Crown', title: null, uuid: 'u-crown', lines: CROWN },
  { file: 'Lamp.pro', name: 'Keep The Lamp Burning', title: null, uuid: 'u-lamp', lines: LAMP },
  { file: 'Oh.pro', name: 'Oh', title: null, uuid: 'u-oh', lines: CROWN.slice(0, 1) },
  {
    file: 'Sunday list.pro',
    name: 'Sunday list',
    title: null,
    uuid: 'u-list',
    lines: [...HARVEST, ...ANCHOR, ...CROWN, ...LAMP]
  }
])

/** Roughly what a recogniser gives back: most of a verse, some of it wrong. */
const heardRiver = {
  title: 'Water From The Throne',
  lines: ['There is a river flowing from the throne', 'it carries healing to the barren land', 'the stones cry out']
}

describe('SongLibrary.identify', () => {
  it('answers from the words when the title says something else entirely', () => {
    // Gemini names a song from whatever line it heard clearest. "Water From
    // The Throne" is in no file; the words are in two.
    const found = library.identify(heardRiver)
    expect(found.confidence).toBe('high')
    expect(['There Is A River', 'Healing Waters']).toContain(found.library)
    expect(found.scores.title).toBeLessThan(0.5)
  })

  it('counts a second filing of the same song as the same song', () => {
    // The library holds this one twice, and which copy wins is not the
    // question anybody is asking. What matters is that the loser is reported
    // as another filing rather than as a rival, so a caller can load both.
    const found = library.identify(heardRiver)
    expect(found.alsoFiledAs.map((c: { library: string }) => c.library)).toContain(
      found.library === 'There Is A River' ? 'Healing Waters' : 'There Is A River'
    )
    // And the runner-up is a genuinely different song, not the other copy.
    expect(['There Is A River', 'Healing Waters']).not.toContain(found.runnerUp.library)
  })

  it('refuses words the library does not hold', () => {
    const found = library.identify({
      title: 'Oh My Darling Clementine',
      lines: [
        'In a cavern in a canyon excavating for a mine',
        'dwelt a miner forty niner and his daughter Clementine',
        'oh my darling oh my darling Clementine'
      ]
    })
    expect(found.confidence).toBe('undecided')
    expect(found.library).toBeNull()
  })

  it('refuses a song nobody transcribed six words of', () => {
    // "Hallelujah" came back from a real service as two words. Nothing can be
    // confirmed with that, and a name that matches is not confirmation.
    const found = library.identify({ title: 'Bring The Crown', lines: ['Bring the crown'] })
    expect(found.confidence).toBe('undecided')
    expect(found.library).toBeNull()
  })

  it('will not let a one-sound name carry a match on its own', () => {
    // A library song called "Oh" is what twenty rock songs all matched at 0.90
    // in the attempt before this one.
    const found = library.identify({
      title: 'Oh',
      lines: ['Row row row your boat gently down the stream', 'merrily merrily merrily life is but a dream']
    })
    expect(['high', 'medium']).not.toContain(found.confidence)
  })

  it('prefers the song to the running order that holds a fuller copy of it', () => {
    /*
     * "Sunday list" is four songs in one file, and its copy of this one has
     * the line the song's own file is missing — so it covers more of what was
     * heard, and coverage alone hands it the answer. Nobody sings a running
     * order. `focus` is what separates them, and it is why coverage is scored
     * against the file's own length rather than on its own.
     */
    const heard = {
      title: 'Tempest And Billows',
      lines: [
        'My anchor holds within the veil',
        'though tempest drives and billows roll',
        'the chain is fastened to the rock',
        'and will not slip or fail'
      ]
    }
    const found = library.identify(heard)
    expect(found.library).toBe('My Anchor Holds')
    // The running order holds the song, so it is offered as another filing
    // rather than as a rival.
    expect(found.alsoFiledAs.map((c: { library: string }) => c.library)).toContain('Sunday list')

    // And it did cover more of what was heard, which is the whole point: had
    // coverage decided, the answer would have been the running order.
    const { scored } = library.shortlist(heard)
    const list = scored.find((s: { i: number }) => library.songs[s.i].name === 'Sunday list')
    expect(list.cover).toBeGreaterThan(found.scores.cover)
    expect(list.focus).toBeLessThan(found.scores.focus / 2)
  })
})

describe('sungSongs', () => {
  it('pools the chunks a song was heard in, because each heard only part of it', () => {
    const songs = sungSongs({
      songs: [
        { at: 600, title: 'There Is A River', lines: ['There is a river'] },
        { at: 300, title: 'there is a river', lines: ['flowing from the throne'] },
        { at: 900, title: 'The Harvest Fields', lines: ['Gather in the scattered sheaves'] }
      ]
    })
    expect(songs.map((s: { title: string }) => s.title)).toEqual(['There Is A River', 'The Harvest Fields'])
    expect(songs[0].at).toBe(300)
    expect(songs[0].chunks).toBe(2)
    expect(songs[0].lines).toEqual(['There is a river', 'flowing from the throne'])
  })
})
