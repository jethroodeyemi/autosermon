/**
 * Reading real .pro files.
 *
 * Every fixture was copied out of the church's own library, because the thing
 * that has to be right here — the order slides play in — cannot be shown with
 * an invented file. A .pro stores its cues in whatever order ProPresenter last
 * wrote them and keeps the running order somewhere else entirely, and the five
 * files below are the five ways that goes wrong: a song whose cues are shuffled,
 * a carol trimmed by an arrangement that repeats one section and drops three,
 * a PowerPoint import whose text boxes are stored bottom-first, a song with the
 * same word in two boxes on every slide, and a song with a blank slide in the
 * middle of it.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  decodeMessage,
  readPresentation,
  rtfToLines,
  type ParsedPresentation
} from '../../src/main/services/docs/propresenter-read'

const FIXTURES = join(__dirname, 'fixtures', 'propresenter')

const bytesOf = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)))

const read = (name: string): ParsedPresentation => {
  const parsed = readPresentation(bytesOf(name))
  if (!parsed) throw new Error(`${name} did not read as a presentation`)
  return parsed
}

/** The cue labels in the order the file stores them, for the comparison. */
const labelsInFileOrder = (name: string): string[] => {
  const top = decodeMessage(bytesOf(name))
  return (top?.get(13) ?? []).map((entry) => {
    const cue = decodeMessage(entry.bytes)
    const label = cue?.get(2)?.[0]
    return label ? Buffer.from(label.bytes).toString('utf8').trim() : ''
  })
}

const SONGS = [
  'Blessed Assurance.pro',
  'Hark The Herald Angels Sing.pro',
  'Chosen Generation.pro',
  'Stand by John P Kee Temp.pro',
  "I won't be quiet, my God is al.pro",
  'Communion.pro'
]

describe('decodeMessage', () => {
  it('skips a field it has never seen rather than giving up on the message', () => {
    // ProPresenter adds fields between releases. A reader that stops at the
    // first unknown one loses every field after it, which on a real file means
    // losing the cues because they sit at 13.
    const message = decodeMessage(
      new Uint8Array([
        0xb8, 0x3e, 0x2a, // field 999, varint 42
        0x1a, 0x02, 0x68, 0x69, // field 3, "hi"
        0x35, 0x00, 0x00, 0x80, 0x3f, // field 6, fixed32
        0x41, 0, 0, 0, 0, 0, 0, 0, 0, // field 8, fixed64
        0x60, 0x01 // field 12, varint 1
      ])
    )

    expect(message).not.toBeNull()
    expect(Buffer.from(message!.get(3)![0].bytes).toString('utf8')).toBe('hi')
    expect(message!.get(12)![0].value).toBe(1)
    expect(message!.get(999)![0].value).toBe(42)
  })

  it('says no rather than half-decoding bytes that are not a message', () => {
    // A length that runs off the end, and a varint with no end to it. Both
    // would otherwise hand back a plausible-looking partial message.
    expect(decodeMessage(new Uint8Array([0x1a, 0x40, 0x68, 0x69]))).toBeNull()
    expect(decodeMessage(new Uint8Array([0xff, 0xff, 0xff]))).toBeNull()
  })
})

describe('readPresentation', () => {
  it('plays the groups in order, not the order the file stores its cues in', () => {
    const song = read('Blessed Assurance.pro')

    // The file holds these eight cues labelled 3, 2, 7, 6, blank, 4, 1, 5.
    expect(labelsInFileOrder('Blessed Assurance.pro')).toEqual([
      '3',
      '2',
      '7',
      '6',
      '',
      '4',
      '1',
      '5'
    ])
    expect(song.slides.map((slide) => slide.group)).toEqual([
      'Verse 1',
      'Verse 1',
      'Chorus',
      'Chorus',
      'Verse 2',
      'Verse 2',
      'Verse 3',
      'Verse 3'
    ])
    expect(song.slides[0].lines[0]).toBe('Blessed assurance, Jesus is mine')
    expect(song.slides[2].lines[0]).toBe('This is my story, this is my song')
    expect(song.slides[4].lines[0]).toBe('Perfect submission, perfect delight')
    expect(song.slides[7].lines[1]).toBe('Filled with His goodness, lost in His love')
  })

  it('gives each group its section name and its colour', () => {
    const song = read('Blessed Assurance.pro')

    expect(song.slides[0].colour).toBe('#0077cc')
    expect(song.slides[2].colour).toBe('#cc004e')
    // Verse 2 and Verse 3 are darker shades of the same blue, and telling them
    // apart is the whole reason the colour is read at all.
    expect(song.slides[4].colour).toBe('#005999')
    expect(song.slides[6].colour).toBe('#003c66')
  })

  it('tells a white group from a group with no colour', () => {
    // 2,385 of the library's 4,534 groups store white with an alpha of 0, which
    // is how ProPresenter says the operator never picked one — Communion is one
    // of them. Reading the alpha is the only thing that keeps those apart from
    // the Add-ons group in Stand, which really is white.
    expect(read('Stand by John P Kee Temp.pro').slides[13].colour).toBe('#ffffff')
    expect(read('Communion.pro').slides[0].colour).toBeNull()
    expect(read('Communion.pro').slides[0].lines).toEqual(['Communion'])
    // Chosen Generation's group carries no colour field at all.
    expect(read('Chosen Generation.pro').slides[0].colour).toBeNull()
  })

  it('follows a selected arrangement that repeats a section and leaves three out', () => {
    const carol = read('Hark The Herald Angels Sing.pro')

    expect(carol.arrangement).toBe('Temp')
    expect(carol.notes).toBe('No verses 4 and 5 for tomorrow')
    // The file holds 30 cues in six groups. The arrangement plays three of
    // those groups, one of them twice, and never touches the other three.
    expect(decodeMessage(bytesOf('Hark The Herald Angels Sing.pro'))!.get(13)).toHaveLength(30)
    expect(carol.slides).toHaveLength(20)
    expect(carol.slides.map((slide) => slide.group)).toEqual([
      ...Array(5).fill('Verse 3'),
      ...Array(5).fill('Verse 2'),
      ...Array(10).fill('Verse 3')
    ])
    // Slides 0-4 are played again as 15-19: the same cues, not copies of them.
    expect(carol.slides.slice(15).map((slide) => slide.uuid)).toEqual(
      carol.slides.slice(0, 5).map((slide) => slide.uuid)
    )
    expect(carol.slides[0].lines[0]).toBe('Hark! the herald angels sing')
    expect(carol.slides[5].lines[0]).toBe('Christ, by highest heaven adored')
    expect(carol.slides[10].lines[0]).toBe("Hail the heav'n born Prince of Peace")
  })

  it('reads a slide down the page, not in the order the boxes are stored', () => {
    const deck = read('Chosen Generation.pro')

    // A PowerPoint import: eleven of its fourteen slides carry two boxes, and
    // ten of those store the body before the title, so wrapper order opens the
    // slide on its last line.
    expect(deck.slides[2].lines[0]).toBe('Obedience Requires Faith')
    expect(deck.slides[2].lines[1]).toBe('Genesis 12:1–4')
    expect(deck.slides[2].lines[3]).toBe('Faith is obeying God with incomplete information.')

    // Its cues are stored rId5, rId9, rId3 ... and belong to one unnamed group
    // that puts them back in order.
    expect(labelsInFileOrder('Chosen Generation.pro').slice(0, 3)).toEqual([
      'Slide rId5',
      'Slide rId9',
      'Slide rId3'
    ])
    expect(deck.slides.map((slide) => slide.label)).toEqual(
      Array.from({ length: 14 }, (_, i) => `Slide rId${i + 2}`)
    )
    // Every group in this file is ProPresenter's unnamed default, which is not
    // a section anybody sings.
    expect(deck.slides.every((slide) => slide.group === null)).toBe(true)
  })

  it('drops a word a second box repeats, but not a line a verse repeats', () => {
    const song = read('Stand by John P Kee Temp.pro')

    // Every slide carries a "Bible Verse" box and a "Reference" box both
    // holding the single word "Stand", on top of the lyric box.
    expect(song.slides[0].lines).toEqual([
      'I decided to take a stand',
      "Not knowing I'll lose my best friend",
      'Stand'
    ])
    // The ending genuinely sings its line twice, and both have to stay.
    expect(song.slides[11].lines).toEqual([
      'And believe He shall receive',
      'And believe He shall receive'
    ])
  })

  it('keeps a blank slide where the song has one', () => {
    const song = read("I won't be quiet, my God is al.pro")

    // Slide three of four is blank in ProPresenter. Dropping it would renumber
    // everything after it and hide the gap from whoever has to fix the file.
    expect(song.slides.map((slide) => slide.lines.length)).toEqual([2, 1, 0, 1])
    expect(song.slides[2].group).toBe('Bridge')
    expect(song.slides[3].lines[0]).toContain("I'll praise 'cause You're sovereign")
  })

  it('refuses a file that is not a presentation', () => {
    // The library holds two files literally named ".pro" — this is one of them,
    // copied under a name Windows will keep. They carry cues and groups like
    // any other file and no name at all, which is why they are named that way.
    expect(readPresentation(bytesOf('nameless.pro'))).toBeNull()
    expect(readPresentation(new Uint8Array([0xff, 0xff, 0xff, 0xff]))).toBeNull()
  })

  it('leaves no RTF in any line of any of them', () => {
    for (const name of SONGS) {
      for (const slide of read(name).slides) {
        for (const line of slide.lines) {
          expect(line, `${name}: ${line}`).not.toMatch(/[\\{}]/)
          expect(line, `${name}: ${line}`).not.toMatch(/fonttbl|colortbl|cocoa|Montserrat/i)
        }
      }
    }
  })
})

describe('rtfToLines', () => {
  it('breaks where Cocoa breaks and keeps no blank lines', () => {
    // The line break in this library is a backslash and a literal newline; the
    // bare newlines are the writer wrapping its own source and mean nothing.
    const rtf =
      '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2822\n{\\fonttbl\\f0\\fnil Montserrat;}\n' +
      '{\\colortbl;\\red255\\green255\\blue255;}\n{\\*\\expandedcolortbl;;}\n' +
      "\\pard\\pardeftab1680\n\n\\f0\\fs84 \\cf2 We\\'92ve come\\\n\\\nto draw\\{2x\\}}"

    expect(rtfToLines(rtf)).toEqual(['We’ve come', 'to draw{2x}'])
  })
})
