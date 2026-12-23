/**
 * Whether an item is sung, told from its words (shared/lyrics.ts).
 *
 * Nobody is asked whether an item is a song or a presentation (22 Dec 2026),
 * and Auto still has to know: a song is followed line by line and cleared
 * when the singing stops. An announcement taken for a song would come off the
 * screens with nobody singing it, so in doubt an item is not one.
 *
 * The hymns are in the public domain; the notices and the talk are made up.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import { inSongFolder, kindOf, readsAsLyrics, slideWords, textIsLyrics, tooFewWords } from '../../src/shared/lyrics'
import type { Folder, ServiceItem } from '../../src/shared/types'

const AMAZING_GRACE = [
  'Amazing grace! How sweet the sound\nThat saved a wretch like me!',
  'I once was lost, but now am found;\nWas blind, but now I see.',
  '’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;',
  'How precious did that grace appear\nThe hour I first believed.'
]
const DOXOLOGY = ['Praise God, from whom all blessings flow;\nPraise Him, all creatures here below;', 'Praise Him above, ye heavenly host;\nPraise Father, Son, and Holy Ghost.']
/** One line a slide, and the refrain round again. */
const REFRAIN = ['It is well,', 'It is well', 'With my soul,', 'With my soul,', 'It is well, it is well with my soul.', 'It is well,', 'It is well', 'With my soul,', 'With my soul,', 'It is well, it is well with my soul.']

const SERMON = [
  'Building on firm ground',
  'A foundation is chosen long before the storm arrives. The builder digs down to the rock first, and only then thinks about the walls.',
  '1. Dig deep\n2. Lay the stone\n3. Test the wall',
  'Storms test every house in the same way. What stands was joined to something that does not move.'
]
const TITLES = ['Welcome', 'Our vision', 'Our values', 'Meet the team', 'Next steps', 'Thank you for coming']
const NOTICES = [
  'Autumn picnic\nSaturday 14 June, 12:00\nBring a chair and a dish to share',
  'Youth bake sale\nSunday 22 June after the service\nTickets: £5 at the door',
  'Prayer walk\nMeet at 7:30 by the north gate'
]
const RUNNING_ORDER = ['10:00 Welcome\n10:05 Praise\n10:30 Notices', '10:40 Sermon\n11:20 Response\n11:30 Close']

const words = (texts: string[], group?: string): Array<{ text: string; group?: string }> => texts.map((text) => ({ text, ...(group ? { group } : {}) }))
const item = (texts: string[], over: Partial<ServiceItem> = {}): ServiceItem => ({ id: 'i', kind: 'presentation', name: 'Item', slides: texts.map((t) => textSlide(t)), ...over }) as ServiceItem

const FOLDERS: Folder[] = [
  { id: 'songs', name: 'Songs', parentId: null },
  { id: 'easter', name: 'Easter', parentId: 'songs' },
  { id: 'hymnal', name: 'Old Hymnal', parentId: null },
  { id: 'talks', name: 'Presentations', parentId: null }
]

describe('words that read as lyrics', () => {
  it.each([
    ['a hymn, two lines a slide', AMAZING_GRACE],
    ['a short hymn', DOXOLOGY],
    ['a refrain a line at a time, round again', REFRAIN]
  ])('%s', (_what, texts) => {
    expect(readsAsLyrics(words(texts))).toBe(true)
  })

  it.each([
    ['a sermon', SERMON],
    ['a title on each slide', TITLES],
    ['notices with dates, times and prices', NOTICES],
    ['a running order', RUNNING_ORDER],
    ['nothing at all', ['', '  ']]
  ])('not %s', (_what, texts) => {
    expect(readsAsLyrics(words(texts))).toBe(false)
  })

  it('takes sections at their word: a verse and a chorus are a song’s, whatever is in them', () => {
    const short = [
      { text: 'marble heron', group: 'Verse 1' },
      { text: 'cobalt thimble', group: 'Chorus' }
    ]
    expect(readsAsLyrics(short)).toBe(true)
    for (const chorus of ['Chorus', '[Chorus]', '(Chorus 2)', 'CHORUS:', 'Chorus x2', 'Chorus x2:', '[Chorus x2]', 'Chorus (2x)']) {
      expect(readsAsLyrics(words(['[Verse 1]\nmarble heron', `${chorus}\ncobalt thimble`])), chorus).toBe(true)
    }
    // Not a line that goes on: "Chorus of angels" is sung.
    expect(readsAsLyrics(words(['Verse of the day\nmarble heron', 'Chorus of angels\ncobalt thimble']))).toBe(false)
    // A talk has an introduction and an ending too.
    expect(readsAsLyrics([{ text: SERMON[0], group: 'Intro' }, { text: SERMON[1] }, { text: SERMON[3], group: 'Ending' }])).toBe(false)
  })

  it('reads "x2" on a line as how often it is sung, not as a number', () => {
    expect(readsAsLyrics(words(AMAZING_GRACE.map((t) => t.replace(/$/, ' (x2)'))))).toBe(true)
  })

  it('asks less of what is filed with the songs, and still keeps a running order out', () => {
    const chorus = words(['marble heron wading\ncobalt thimble spinning'])
    expect(readsAsLyrics(chorus)).toBe(false)
    expect(readsAsLyrics(chorus, true)).toBe(true)
    expect(readsAsLyrics(words(RUNNING_ORDER), true)).toBe(false)
  })

  it('says when there are too few words to tell', () => {
    expect(tooFewWords(words(['marble heron wading\ncobalt thimble spinning']))).toBe(true)
    expect(tooFewWords(words(AMAZING_GRACE))).toBe(false)
    expect(tooFewWords(words([''])), 'no words at all').toBe(false)
  })
})

describe('text about to be imported', () => {
  it('is lyrics, is not, or is too short to say', () => {
    expect(textIsLyrics(AMAZING_GRACE.join('\n\n'))).toBe(true)
    expect(textIsLyrics(AMAZING_GRACE.join('\r\n\r\n'))).toBe(true)
    expect(textIsLyrics(SERMON.join('\n\n'))).toBe(false)
    expect(textIsLyrics('Welcome to church')).toBeNull()
    expect(textIsLyrics('')).toBeNull()
  })
})

describe('an item’s kind', () => {
  it('follows its words each time it is saved', () => {
    const typed = kindOf(item(AMAZING_GRACE), FOLDERS)
    expect(typed).toEqual({ kind: 'song', kindFrom: 'words' })
    // Its lyrics replaced by a talk, it is a presentation again.
    expect(kindOf(item(SERMON, typed), FOLDERS)).toEqual({ kind: 'presentation' })
  })

  it('stays a song that is known to be one, whatever its words', () => {
    expect(kindOf(item(NOTICES, { kind: 'song' }), FOLDERS)).toEqual({ kind: 'song' })
  })

  it('is a song with a CCLI number', () => {
    expect(kindOf(item(['marble heron'], { ccli: '22025' }), FOLDERS)).toEqual({ kind: 'song', kindFrom: 'words' })
    expect(kindOf(item(['marble heron'], { ccli: '  ' }), FOLDERS)).toEqual({ kind: 'presentation' })
  })

  it('takes a short chorus for a song in a folder of songs, or in one inside it', () => {
    const chorus = ['marble heron wading\ncobalt thimble spinning']
    expect(kindOf(item(chorus, { folderId: 'talks' }), FOLDERS).kind).toBe('presentation')
    for (const folderId of ['songs', 'easter', 'hymnal']) expect(kindOf(item(chorus, { folderId }), FOLDERS).kind, folderId).toBe('song')
    expect(kindOf(item(RUNNING_ORDER, { folderId: 'songs' }), FOLDERS).kind).toBe('presentation')
  })

  it('leaves scripture and media as they are', () => {
    expect(kindOf(item(AMAZING_GRACE, { kind: 'scripture' }), FOLDERS)).toEqual({ kind: 'scripture' })
    expect(kindOf(item([], { kind: 'media' }), FOLDERS)).toEqual({ kind: 'media' })
  })

  it('reads the words on a slide and the section it is in, not its notes or a picture', () => {
    const slide = { ...textSlide('marble heron'), group: 'Chorus', notes: 'Hold for the choir' }
    expect(slideWords(slide)).toEqual({ text: 'marble heron', group: 'Chorus' })
  })
})

describe('a folder of songs', () => {
  it('is one named for songs, or in one that is', () => {
    expect(inSongFolder('songs', FOLDERS)).toBe(true)
    expect(inSongFolder('easter', FOLDERS)).toBe(true)
    expect(inSongFolder('talks', FOLDERS)).toBe(false)
    expect(inSongFolder(null, FOLDERS)).toBe(false)
    expect(inSongFolder('gone', FOLDERS)).toBe(false)
  })

  it('does not go round for ever in folders that hold each other', () => {
    const loop: Folder[] = [
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' }
    ]
    expect(inSongFolder('a', loop)).toBe(false)
  })
})
