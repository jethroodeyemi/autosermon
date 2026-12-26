/**
 * Whether an item is sung, told from its words.
 *
 * Nothing asks an operator whether an item is a song or a presentation (22 Dec
 * 2026): to everyone but Auto they are all presentations. Auto has to know. It
 * follows what is sung line by line, back to a chorus and over a repeat, holds
 * verses back while it is up and clears it when the singing stops; it follows
 * what is preached by what the speaker says. An announcement taken for a song
 * would come off the screens with nobody singing it, so when the words do not
 * say, an item is not a song.
 *
 * Measured on one church's library: of 3,657 songs with words, 95 in 100 of
 * those with eight lines or more read as lyrics, and 99 in 100 in a folder of
 * songs. Of its 28 other presentations with words one did, 55 slides that sing
 * half their lines again; of 33 sermon decks one did, by the sections it names.
 */
import { sectionInEnglish } from './section-names'
import { isUnspaced, wordCount } from './words'
import type { Folder, Id, ItemKind, Slide } from './types'

/** A slide as the rule reads it. */
export interface SlideWords {
  text: string
  /** The section it is in: Verse 1, Chorus. */
  group?: string
}

/** The sections only a song has. An intro or an ending is as likely a talk's. */
const SONG_SECTION = /^(verse|chorus|refrain|bridge|pre-?\s?chorus|tag|vamp|hook|stanza)\b/i

/** A line that is a section's name and nothing else: "[Chorus]", "Verse 2:", "Bridge x2", "[Chorus x2]". */
const SECTION_LINE =
  /^[[(]?\s*(verse|chorus|refrain|bridge|pre-?\s?chorus|tag|vamp|hook|stanza|intro|ending|outro|interlude|instrumental|solo)\s*\d*\s*[\])]?\s*:?\s*\(?(x\s*\d+|\d+\s*x)?\s*[\])]?\s*:?$/i

const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu
/** The words on a line. Chinese and Japanese have no spaces to count them by, and by them every line was one. */
const wordsOn = (line: string): number => (isUnspaced(line) ? wordCount(line) : (line.match(WORD)?.length ?? 0))

/** "x2", "(3x)", "2 times": how often a line is sung, the one place lyrics have a number. */
const TIMES = /\(?\b(x\s*\d+|\d+\s*x|\d+\s+times)\b\)?/gi

/** What notes, notices and running orders are full of and lyrics are not: a colon, a price, an address, a bullet, a numbered point. */
const NOTED = /[:：•▪●◦%％£$€¥￥₩₽₫₱@=]|^\s*[-*–—]\s|^\s*\(?\d+[.)、．]|^\s*[一二三四五六七八九十]+、/

interface Reading {
  lines: number
  words: number
  /** Slides with any words. */
  slides: number
  /** Slides and lines that name a song's section. */
  sections: number
  /** Shares of the lines. */
  numbers: number
  noted: number
  stops: number
  long: number
  short: number
  repeated: number
}

const read = (slides: readonly SlideWords[]): Reading => {
  let sections = 0
  let filled = 0
  const lines: string[] = []
  for (const slide of slides) {
    if (slide.group && SONG_SECTION.test(sectionInEnglish(`[${slide.group.trim()}]`).slice(1))) sections += 1
    const before = lines.length
    for (const raw of slide.text.split('\n')) {
      const line = sectionInEnglish(raw.trim())
      if (!line) continue
      if (SECTION_LINE.test(line)) {
        if (SONG_SECTION.test(line.replace(/^[[(]\s*/, ''))) sections += 1
      } else lines.push(line)
    }
    if (lines.length > before) filled += 1
  }
  const n = lines.length || 1
  const counts = lines.map(wordsOn)
  const share = (test: (line: string, i: number) => boolean): number => lines.filter(test).length / n
  const plain = new Set(lines.map((line) => line.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()))
  return {
    lines: lines.length,
    words: counts.reduce((a, b) => a + b, 0),
    slides: filled,
    sections,
    numbers: share((line) => /\d/.test(line.replace(TIMES, ''))),
    noted: share((line) => NOTED.test(line)),
    stops: share((line) => /[.。．]\s*$/.test(line)),
    long: share((_, i) => counts[i] > 12),
    short: share((_, i) => counts[i] < 2),
    repeated: 1 - plain.size / n
  }
}

/**
 * Whether these slides read as lyrics: named sections, or short plain lines,
 * several to a slide or coming round again. `among` is for words already
 * filed with the songs, where only what is plainly something else is not one.
 */
export const readsAsLyrics = (slides: readonly SlideWords[], among = false): boolean => {
  const r = read(slides)
  if (r.lines === 0) return false
  if (r.sections >= 2 && r.lines >= 2) return true
  const mean = r.words / r.lines
  if (among) return r.numbers <= 0.3 && r.noted <= 0.4 && r.long <= 0.5 && r.short <= 0.6 && mean >= 1 && mean <= 14
  return (
    r.lines >= 4 &&
    r.words >= 24 &&
    r.numbers <= 0.08 &&
    r.noted <= 0.12 &&
    r.stops <= 0.6 &&
    r.long <= 0.2 &&
    r.short <= 0.34 &&
    mean >= 2 &&
    mean <= 10 &&
    // A title a slide is a notice or a sermon's point: a song has more on each, or sings it again.
    (r.words / r.slides >= 6 || r.repeated >= 0.15)
  )
}

/** Whether there are words, but too few of them to tell lyrics from anything else: a short chorus, a welcome. */
export const tooFewWords = (slides: readonly SlideWords[]): boolean => {
  const r = read(slides)
  return r.lines > 0 && r.sections < 2 && (r.lines < 4 || r.words < 24)
}

/** Text as an import splits it: a blank line between slides. */
const blocks = (text: string): SlideWords[] => text.split(/\r?\n[ \t]*\r?\n/).map((block) => ({ text: block }))

/** What pasted text is, by its words: lyrics, or not; null with too few to tell. Its first pages say. */
export const textIsLyrics = (text: string): boolean | null => {
  const slides = blocks(text.slice(0, 20_000))
  if (readsAsLyrics(slides)) return true
  return !text.trim() || tooFewWords(slides) ? null : false
}

/** A slide's words, as the rule reads them. */
export const slideWords = (slide: Slide): SlideWords => ({
  text: slide.layers.flatMap((layer) => (layer.kind === 'text' && layer.text.trim() ? [layer.text] : [])).join('\n'),
  ...(slide.group ? { group: slide.group } : {})
})

const SONG_FOLDER =
  /\b(songs?|hymns?|hymnals?|lyrics|chorus(es)?|psalter)\b|(?<!\p{L})(canciones|cantos|himnos|alabanzas|coros|louvores|hinos|músicas|cânticos|chants|cantiques|lieder|liederen|canti|inni|pieśni|cântece|cântări|imnuri|песни|гимны|bài hát|thánh ca|lagu|pujian|awit|nyimbo|tenzi)(?!\p{L})|찬양|찬송|诗歌|詩歌|赞美|讚美|賛美/iu

/** Whether a folder, or one it is in, is named for songs. */
export const inSongFolder = (folderId: Id | null | undefined, folders: readonly Folder[]): boolean => {
  const seen = new Set<Id>()
  for (let id = folderId; id && !seen.has(id); ) {
    seen.add(id)
    const folder = folders.find((f) => f.id === id)
    if (!folder) return false
    if (SONG_FOLDER.test(folder.name)) return true
    id = folder.parentId
  }
  return false
}

/** What `kindOf` reads of an item. */
export interface KindSource {
  kind: ItemKind
  kindFrom?: 'words'
  slides: Slide[]
  folderId?: Id | null
  ccli?: string
}

/**
 * An item's kind as its words have it now.
 *
 * A song known to be one stays one: from a song file, a ProPresenter library
 * of songs, or from when an operator still chose. Any other item is read
 * again each time it is saved, so a presentation lyrics are typed into is
 * followed as they are sung. Only a song has a CCLI number.
 */
export const kindOf = (item: KindSource, folders: readonly Folder[]): { kind: ItemKind; kindFrom?: 'words' } => {
  if (item.kind === 'song' && item.kindFrom !== 'words') return { kind: 'song' }
  if (item.kind !== 'song' && item.kind !== 'presentation') return { kind: item.kind }
  if (item.ccli?.trim()) return { kind: 'song', kindFrom: 'words' }
  return readsAsLyrics(item.slides.map(slideWords), inSongFolder(item.folderId, folders)) ? { kind: 'song', kindFrom: 'words' } : { kind: 'presentation' }
}
