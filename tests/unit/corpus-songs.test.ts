/**
 * The corpus playlist, built from the church's library instead of the transcript.
 *
 * Which library song a title is belongs to the matcher, and is measured against
 * the real library. What is pinned here is what the replays lean on: a trusted
 * match brings the library's words, a doubtful one keeps the heard words and
 * says so, one presentation holding several sung titles is loaded once and
 * answers to each, and a machine without the library gets the old playlist.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Slide } from '@shared/types'
import { corpusSongs } from '../asr/corpus-songs'
import { songSlides } from '../../src/main/services/docs/songbook'

const { looksLike } = await import('../asr/song-truth.mjs')

const FIXTURES = join(__dirname, 'fixtures', 'propresenter')

const heard = (n: number, word: string): string[] =>
  Array.from({ length: n }, (_, i) => `${word} line ${i + 1}`)

const truth = {
  songs: [
    { at: 10, title: 'Blessed Assurance', lines: heard(5, 'blessed') },
    { at: 200, title: 'Stand', lines: heard(4, 'stand') },
    { at: 260, title: 'Thin One', lines: heard(6, 'thin') },
    { at: 320, title: 'Stand (Reprise)', lines: heard(4, 'reprise') },
    { at: 400, title: 'Barely Heard', lines: heard(3, 'barely') },
    // A later chunk of the same song, heard more fully.
    { at: 500, title: 'Thin One', lines: heard(8, 'thin') }
  ]
}

const textOf = (slide: Slide): string =>
  slide.layers.map((layer) => (layer.kind === 'text' ? layer.text : '')).join('\n')

/** The builder the corpus used until now; `from: 'transcript'` has to reproduce it. */
const transcriptBuilt = (t: typeof truth): Array<{ name: string; slides: Slide[] }> => {
  const byTitle = new Map<string, string[]>()
  for (const song of t.songs) {
    const lines = song.lines.map((l) => l.trim()).filter(Boolean)
    if (lines.length < 4) continue
    const key = song.title.toLowerCase().trim()
    const have = byTitle.get(key) ?? []
    byTitle.set(key, have.length >= lines.length ? have : lines)
  }
  return [...byTitle.entries()].map(([key, lines]) => ({
    name: t.songs.find((s) => s.title.toLowerCase().trim() === key)?.title ?? key,
    slides: songSlides(lines, 2)
  }))
}

let scratch = ''
let mapFile = ''

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'corpus-songs-'))
  mapFile = join(scratch, 'song-library-map.json')
  writeFileSync(
    mapFile,
    JSON.stringify({
      services: {
        sx: [
          { sung: 'Blessed Assurance', confidence: 'high', file: 'Blessed Assurance.pro' },
          { sung: 'Stand', confidence: 'medium', file: 'Stand by John P Kee Temp.pro' },
          { sung: 'Thin One', confidence: 'low', file: 'Communion.pro' },
          { sung: 'Stand (Reprise)', confidence: 'high', file: 'Stand by John P Kee Temp.pro' },
          { sung: 'Barely Heard', confidence: 'high', file: 'Chosen Generation.pro' }
        ]
      }
    })
  )
})

afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const fromLibrary = () => corpusSongs(truth, 'sx', { dir: FIXTURES, mapFile })

describe('corpusSongs', () => {
  it('gives a trusted match the library words, in playing order', () => {
    const song = fromLibrary().songs.find((s) => s.sungAs.includes('Blessed Assurance'))!
    expect(song.library).toBe('Blessed Assurance.pro')
    expect(song.slides.map((slide) => slide.group)).toEqual([
      'Verse 1', 'Verse 1', 'Chorus', 'Chorus', 'Verse 2', 'Verse 2', 'Verse 3', 'Verse 3'
    ])
    expect(song.slides.map(textOf).join('\n')).not.toContain('blessed line')
  })

  it('keeps the heard words for a doubtful match, and says why', () => {
    const playlist = fromLibrary()
    const song = playlist.songs.find((s) => s.sungAs.includes('Thin One'))!
    expect(song.library).toBeNull()
    // The fullest chunk, as before.
    expect(song.slides.map(textOf).join('\n')).toContain('thin line 8')
    expect(playlist.fromTranscript).toEqual([{ title: 'Thin One', why: 'matched low' }])
  })

  it('loads a presentation once when several sung titles are in it', () => {
    const playlist = fromLibrary()
    const stand = playlist.songs.filter((s) => s.library === 'Stand by John P Kee Temp.pro')
    expect(stand).toHaveLength(1)
    expect(stand[0].sungAs).toEqual(['Stand', 'Stand (Reprise)'])
    // The scorers compare names; the one item has to answer to both titles.
    expect(looksLike(stand[0].name, 'Stand')).toBe(true)
    expect(looksLike(stand[0].name, 'Stand (Reprise)')).toBe(true)
    expect(playlist.fromLibrary).toBe(3)
    expect(playlist.songs.map((s) => s.sungAs[0])).toEqual(['Blessed Assurance', 'Stand', 'Thin One'])
  })

  it('offers the app the same songs whichever way the words were found', () => {
    const library = fromLibrary()
    const transcript = corpusSongs(truth, 'sx', { from: 'transcript', dir: FIXTURES, mapFile })
    expect(library.titles).toEqual(transcript.titles)
    // Heard for three lines: off the playlist either way, as `sungRuns` scores it.
    expect(library.titles.has('barely heard')).toBe(false)
  })

  it('builds exactly the old playlist when the transcript is asked for', () => {
    const playlist = corpusSongs(truth, 'sx', { from: 'transcript', dir: FIXTURES, mapFile })
    const shape = (songs: Array<{ name: string; slides: Slide[] }>) =>
      songs.map((s) => ({ name: s.name, slides: s.slides.map((slide) => [slide.group ?? null, textOf(slide)]) }))
    expect(shape(playlist.songs)).toEqual(shape(transcriptBuilt(truth)))
    expect(playlist.fallback).toBe('the transcript was asked for')
    expect(playlist.fromLibrary).toBe(0)
  })

  it('still builds a playlist on a machine without the library, and says so', () => {
    const playlist = corpusSongs(truth, 'sx', { dir: join(scratch, 'no-such-folder'), mapFile })
    expect(playlist.fallback).toMatch(/^no songs folder/)
    expect(playlist.songs.every((s) => s.library === null)).toBe(true)
    expect(playlist.fromTranscript).toHaveLength(4)
  })

  it('falls back for a service the matcher never saw', () => {
    const playlist = corpusSongs(truth, 'sy', { dir: FIXTURES, mapFile })
    expect(playlist.fallback).toBe(`sy is not in ${mapFile}`)
    expect(playlist.fromLibrary).toBe(0)
  })
})
