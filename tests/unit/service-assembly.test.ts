/**
 * A whole Sunday, from the five documents a church actually sent.
 *
 * The run sheet for September 6th, the praise and worship list, the first
 * service's song list, and a thanksgiving sheet for each service. Read one at a
 * time they are a schedule pointing at nothing and thirty unfiled songs; read
 * together they should be two services, each with its songs in the order they
 * will be needed.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { docxText } from '../../src/main/services/docs/docx-text'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { buildService, serviceOrdinal, sheetSegment, type SourceDocument } from '../../src/main/services/docs/service-build'

const FIXTURES = join(__dirname, 'fixtures')

const doc = (name: string): SourceDocument => {
  const bytes = new Uint8Array(readFileSync(join(FIXTURES, name)))
  if (name.endsWith('.pdf')) {
    const read = pdfText(bytes)
    return { name, text: read.text, rows: read.rows.flat() }
  }
  return { name, text: docxText(bytes).text }
}

/** Exactly what the church sent, under their own file names. */
const SUNDAY = (): SourceDocument[] => [
  doc('order-of-service.pdf'),
  doc('praise-worship.docx'),
  doc('songs-first-service.pdf'),
  doc('thanksgiving-first-service.pdf'),
  doc('thanksgiving-second-service.docx')
]

describe('placing a sheet', () => {
  it('reads which service a sheet is for', () => {
    expect(serviceOrdinal('List_for_1st_Service_6th_September.pdf', '')).toBe(1)
    expect(serviceOrdinal('2nd_service_thanksgiving.docx', '')).toBe(2)
    // The title says it even when the file name does not.
    expect(serviceOrdinal('trudy.docx', "Trudy's list 2nd service thanksgiving September 6th")).toBe(2)
    expect(serviceOrdinal('songs.pdf', '1ST SERVICE THANKSGIVING PRAISE')).toBe(1)
    // A sheet naming no service belongs to every service.
    expect(serviceOrdinal('PW_list_for_Sept_6.docx', 'Praise Worship list Sunday Sept 6')).toBe(0)
  })

  it('reads which part of the service a sheet is for', () => {
    expect(sheetSegment('thanksgiving-first-service.pdf', '1ST SERVICE THANKSGIVING PRAISE')).toBe('thanksgiving')
    expect(sheetSegment('PW_list.docx', 'Praise Worship list Sunday Sept 6, 2026')).toBe('praise')
    // Nothing said: songs on a Sunday are praise unless told otherwise.
    expect(sheetSegment('songs.pdf', 'Some songs')).toBe('praise')
  })
})

describe('buildService', () => {
  const built = buildService(SUNDAY())

  it('finds both services', () => {
    expect(built.schedules).toHaveLength(2)
    expect(built.schedules[0].name).toContain('1st Service')
    expect(built.schedules[1].name).toContain('2nd Service')
    expect(built.schedules[0].name).toContain('2026-09-06')
  })

  it('gives each service a playlist', () => {
    expect(built.playlists).toHaveLength(2)
    for (const playlist of built.playlists) expect(playlist.itemIds.length).toBeGreaterThan(5)
  })

  it('reads every song into the library', () => {
    expect(built.items.length).toBeGreaterThan(30)
    for (const item of built.items) {
      expect(item.kind).toBe('song')
      expect(item.slides.length).toBeGreaterThan(0)
      // The choir's own convention: two lines to a slide.
      for (const slide of item.slides) {
        const text = slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('')
        expect(text.split('\n').length).toBeLessThanOrEqual(2)
      }
    }
  })

  it('puts the thanksgiving songs in the thanksgiving item, not in praise', () => {
    const [first] = built.schedules
    const playlist = built.playlists[0]
    const items = new Map(built.items.map((i) => [i.id, i]))

    const praise = first.sessions.find((s) => s.kind === 'praise')!
    const thanksgiving = first.sessions.find((s) => s.kind === 'thanksgiving')!
    expect(praise.triggerItemId, 'praise starts nowhere').toBeTruthy()
    expect(thanksgiving.triggerItemId, 'thanksgiving starts nowhere').toBeTruthy()

    // Each segment starts at a song tagged for it.
    expect(items.get(praise.triggerItemId!)!.tags).toContain('Praise & Worship')
    expect(items.get(thanksgiving.triggerItemId!)!.tags).toContain('Thanksgiving')

    // And praise comes before thanksgiving in the playlist, as in the service.
    const at = (id: string): number => playlist.itemIds.indexOf(id)
    expect(at(praise.triggerItemId!)).toBeLessThan(at(thanksgiving.triggerItemId!))
  })

  it('names its own playlist on each item that sings, and none on the rest', () => {
    // A session follows only the playlist it names unless the church turns on Follow songs outside the session.
    built.schedules.forEach((schedule, index) => {
      const playlist = built.playlists[index]
      const singing = schedule.sessions.filter((s) => s.triggerItemId)
      expect(singing.length, `${schedule.name} has no item that sings`).toBeGreaterThan(0)
      for (const session of singing) expect(session.playlistId, session.name).toBe(playlist.id)
      for (const session of schedule.sessions.filter((s) => !s.triggerItemId)) expect(session.playlistId ?? null, session.name).toBeNull()
    })
  })

  it('gives the second service its own thanksgiving songs', () => {
    const second = built.schedules[1]
    const thanksgiving = second.sessions.find((s) => s.kind === 'thanksgiving')!
    const item = built.items.find((i) => i.id === thanksgiving.triggerItemId)

    expect(item, 'the second service thanksgiving starts nowhere').toBeTruthy()
    // The 2nd service sheet, not the 1st service's.
    expect(item!.tags).toContain('Thanksgiving')
    expect(item!.name).toContain('2nd Service')
  })

  it('does not let two services share one arrangement', () => {
    /*
     * The praise and worship list names no service, so it is sung at both. If
     * the two playlists pointed at one item, an operator reordering the ten
     * o'clock would silently reorder the eight.
     */
    const [a, b] = built.playlists
    expect(a.itemIds.some((id) => b.itemIds.includes(id))).toBe(false)
  })

  it('keeps the times from the run sheet', () => {
    const [first, second] = built.schedules
    expect(first.sessions.find((s) => s.kind === 'praise')!.start).toBe('08:00')
    expect(second.sessions.find((s) => s.kind === 'praise')!.start).toBe('10:15')
    expect(first.sessions.find((s) => s.kind === 'word')!.duration).toBe(30 * 60)
  })

  it('imports the songs alone when no run sheet is sent', () => {
    const songsOnly = buildService([doc('praise-worship.docx'), doc('thanksgiving-first-service.pdf')])
    expect(songsOnly.schedules).toHaveLength(0)
    expect(songsOnly.playlists).toHaveLength(1)
    expect(songsOnly.items.length).toBeGreaterThan(10)
  })

  it('says what it could not place', () => {
    const built = buildService([doc('order-of-service.pdf'), { name: 'notes.txt', text: 'Nothing here.' }])
    expect(built.warnings.some((w) => w.includes('notes.txt'))).toBe(true)
    // And still imports the run sheet.
    expect(built.schedules).toHaveLength(2)
  })
})
