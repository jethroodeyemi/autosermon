/**
 * A ProPresenter workspace written from scratch, for the import to read.
 *
 * The church's own workspace is the live library and is never touched by a
 * test, so this encodes .pro files and the playlists file directly: a .pro is
 * a bare protobuf message, and these carry exactly the fields
 * src/main/services/docs/propresenter-read.ts reads and nothing else. Writing
 * them here rather than copying real files is also what lets a test say what
 * each one holds — which cues are stored out of order, which song names an
 * arrangement, which file has no name at all.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/* ------------------------------------------------------------ protobuf */

const varint = (value: number): number[] => {
  const out: number[] = []
  let v = value
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  out.push(v)
  return out
}

type Field = Buffer

const key = (field: number, wire: number): number[] => varint(field * 8 + wire)
const msg = (...fields: Field[]): Buffer => Buffer.concat(fields)
const bytesField = (field: number, payload: Buffer): Field =>
  Buffer.concat([Buffer.from(key(field, 2)), Buffer.from(varint(payload.length)), payload])
const str = (field: number, text: string): Field => bytesField(field, Buffer.from(text, 'utf8'))
const sub = (field: number, message: Buffer): Field => bytesField(field, message)
const f32 = (field: number, value: number): Field => {
  const b = Buffer.alloc(4)
  b.writeFloatLE(value, 0)
  return Buffer.concat([Buffer.from(key(field, 5)), b])
}
const f64 = (field: number, value: number): Field => {
  const b = Buffer.alloc(8)
  b.writeDoubleLE(value, 0)
  return Buffer.concat([Buffer.from(key(field, 1)), b])
}
const int = (field: number, value: number): Field => Buffer.from([...key(field, 0), ...varint(value)])
/** A UUID, which ProPresenter always wraps in its own message. */
const uuid = (field: number, id: string): Field => sub(field, msg(str(1, id)))

/* ------------------------------------------------------------ presentations */

/** Cocoa's RTF, with a line broken the way Cocoa breaks it: a backslash and a newline. */
const rtf = (lines: string[]): string =>
  '{\\rtf1\\ansi\\ansicpg1252\\cocoartf2639{\\fonttbl\\f0\\fnil\\fcharset0 Helvetica;}' +
  '{\\colortbl;\\red255\\green255\\blue255;}\\pard\\qc\\f0\\fs120 \\cf1 ' +
  lines.join('\\\n') +
  '}'

export interface FixtureCue {
  id: string
  /** Empty for a slide whose words are in a picture. */
  lines: string[]
  label?: string
  /**
   * Pictures and videos on the slide, each a whole-slide object behind its
   * words, as the saving machine's absolute paths: a flyer, a picture under
   * the words, a countdown video. See `assetRef`.
   */
  media?: string[]
  /** Files the cue's media actions play on the media layer, behind the slide: a background loop. */
  mediaActions?: string[]
}

/** Where a Mac that saved a presentation kept a file in Media/Assets, which the importer finds again in this workspace. */
export const assetRef = (name: string): string => `/Users/church/Documents/ProPresenter/Media/Assets/${name}`

export interface FixtureGroup {
  id: string
  name: string
  /** Cue ids in playing order. */
  cues: string[]
  colour?: [number, number, number, number]
}

export interface FixturePresentation {
  /** Omitted for the nameless file an export with an empty title leaves. */
  name?: string
  id: string
  groups: FixtureGroup[]
  /** Stored in this order, which need not be the playing order. */
  cues: FixtureCue[]
  arrangement?: { id: string; name: string; groups: string[] }
}

/** A URL message: the file:// URL at field 1. */
const fileUrl = (field: number, path: string): Field => sub(field, msg(str(1, `file://${encodeURI(path)}`)))

/** An object's box: origin at 3.1, size at 3.2. */
const bounds = (x: number, y: number, w: number, h: number): Field =>
  sub(3, msg(sub(1, msg(f64(1, x), f64(2, y))), sub(2, msg(f64(1, w), f64(2, h)))))

const cueMessage = (cue: FixtureCue): Buffer => {
  // Front to back, as ProPresenter lists them: the words, then the pictures behind them.
  const objects: Buffer[] = []
  if (cue.lines.length) objects.push(msg(bounds(96, 108, 1728, 864), f64(5, 1), sub(13, msg(str(5, rtf(cue.lines))))))
  // A picture object: its fill (9) is the file (9.3, URL at 9.3.2), with the fill's switch (9.4) on.
  for (const path of cue.media ?? []) objects.push(msg(bounds(0, 0, 1920, 1080), f64(5, 1), sub(9, msg(sub(3, fileUrl(2, path)), int(4, 1)))))
  // slide action 23 → presentation slide 2 → slide 1 → each object's wrapper 1 → the object 1.
  const slide = msg(sub(2, msg(sub(1, msg(...objects.map((object) => sub(1, msg(sub(1, object)))))))))
  const parts = [uuid(1, cue.id)]
  if (cue.label) parts.push(str(2, cue.label))
  if (objects.length) parts.push(sub(10, msg(int(6, 1), int(9, 11), sub(23, slide))))
  // A media action: switched on (6), type 2 (9), its media (20.5) naming the file at 20.5.2.
  for (const path of cue.mediaActions ?? []) parts.push(sub(10, msg(int(6, 1), int(9, 2), sub(20, msg(sub(5, fileUrl(2, path)))))))
  return msg(...parts)
}

export const encodePresentation = (p: FixturePresentation): Buffer => {
  const parts: Field[] = [uuid(2, p.id)]
  if (p.name) parts.push(str(3, p.name))
  if (p.arrangement) parts.push(uuid(10, p.arrangement.id))
  for (const group of p.groups) {
    const colour = group.colour ?? [0, 0, 0, 0]
    const details = msg(
      uuid(1, group.id),
      str(2, group.name),
      sub(3, msg(f32(1, colour[0]), f32(2, colour[1]), f32(3, colour[2]), f32(4, colour[3])))
    )
    parts.push(sub(12, msg(sub(1, details), ...group.cues.map((c) => sub(2, msg(str(1, c)))))))
  }
  if (p.arrangement) {
    parts.push(
      sub(
        11,
        msg(
          uuid(1, p.arrangement.id),
          str(2, p.arrangement.name),
          ...p.arrangement.groups.map((g) => sub(3, msg(str(1, g))))
        )
      )
    )
  }
  for (const cue of p.cues) parts.push(sub(13, cueMessage(cue)))
  return msg(...parts)
}

/* ------------------------------------------------------------ playlists */

export interface FixturePlaylist {
  name: string
  items: Array<{ name: string; path: string }>
}

/** A node's children and items each sit in one wrapper field, repeated at its field 1. */
export const encodePlaylists = (playlists: FixturePlaylist[]): Buffer => {
  const entry = (item: { name: string; path: string }): Buffer =>
    msg(str(2, item.name), sub(4, msg(sub(1, msg(sub(4, msg(str(2, item.path))))))))
  const nodes = playlists.map((playlist) =>
    msg(str(2, playlist.name), sub(13, msg(...playlist.items.map((item) => sub(1, entry(item))))))
  )
  return msg(sub(3, msg(str(2, 'PLAYLIST'), sub(12, msg(...nodes.map((node) => sub(1, node)))))))
}

/* ------------------------------------------------------------ the workspace */

/** A 1×1 PNG, so the media folder holds something the media library accepts. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

export const AMAZING_GRACE: FixturePresentation = {
  name: 'Amazing Grace',
  id: 'AG-0000-0001',
  groups: [
    { id: 'AG-G-V1', name: 'Verse 1', cues: ['AG-C-1', 'AG-C-2'], colour: [0, 0, 1, 1] },
    { id: 'AG-G-CH', name: 'Chorus', cues: ['AG-C-3'] }
  ],
  // Stored backwards: the running order lives in the groups, not the file.
  cues: [
    { id: 'AG-C-3', lines: ['My chains are gone', "I've been set free"], label: '3' },
    { id: 'AG-C-2', lines: ['I once was lost but now am found', 'Was blind but now I see'], label: '2' },
    { id: 'AG-C-1', lines: ['Amazing grace how sweet the sound', 'That saved a wretch like me'], label: '1' }
  ]
}

/** Trimmed for a carol service: the arrangement repeats one group and skips another. */
export const HARK: FixturePresentation = {
  name: 'Hark Test',
  id: 'HK-0000-0001',
  groups: [
    { id: 'HK-G-V1', name: 'Verse 1', cues: ['HK-C-1'] },
    { id: 'HK-G-V2', name: 'Verse 2', cues: ['HK-C-2'] },
    { id: 'HK-G-CH', name: 'Chorus', cues: ['HK-C-3'] }
  ],
  cues: [
    { id: 'HK-C-1', lines: ['Hark the herald angels sing'] },
    { id: 'HK-C-2', lines: ['Christ by highest heaven adored'] },
    { id: 'HK-C-3', lines: ['Glory to the newborn King'] }
  ],
  arrangement: { id: 'HK-A-1', name: 'Carol service', groups: ['HK-G-CH', 'HK-G-V1', 'HK-G-CH'] }
}

/** Words baked into a picture: every cue is empty. */
export const PICTURE: FixturePresentation = {
  name: 'Blank Picture',
  id: 'BP-0000-0001',
  groups: [{ id: 'BP-G', name: 'Group', cues: ['BP-C-1'] }],
  cues: [{ id: 'BP-C-1', lines: [] }]
}

export const WELCOME: FixturePresentation = {
  name: 'Welcome',
  id: 'WE-0000-0001',
  groups: [{ id: 'WE-G', name: 'Group', cues: ['WE-C-1'] }],
  cues: [{ id: 'WE-C-1', lines: ['Welcome to church', 'We are glad you are here'] }]
}

export const NAMELESS: FixturePresentation = {
  id: 'NN-0000-0001',
  groups: [{ id: 'NN-G', name: 'Group', cues: ['NN-C-1'] }],
  cues: [{ id: 'NN-C-1', lines: ['nobody named this'] }]
}

export const PLAYLISTS: FixturePlaylist[] = [
  {
    name: 'Sunday',
    items: [
      { name: 'Amazing Grace', path: 'Libraries/Songs/Amazing Grace.pro' },
      { name: 'Welcome', path: 'Libraries/Announcements/Welcome.pro' },
      { name: 'Missing Song', path: 'Libraries/Songs/Missing Song.pro' }
    ]
  },
  // The path is mojibake, as 71 of the church's are; the name inside the file survived.
  { name: 'Carols', items: [{ name: 'Hark Test', path: 'Libraries/Songs/Hark Testâ\u0080\u0099.pro' }] }
]

/** Writes the workspace under `root` and returns its path. */
export const writeWorkspace = (root: string): string => {
  const ws = join(root, 'ProPresenter')
  const lib = (name: string): string => {
    const dir = join(ws, 'Libraries', name)
    mkdirSync(dir, { recursive: true })
    return dir
  }
  const songs = lib('Songs')
  writeFileSync(join(songs, 'Amazing Grace.pro'), encodePresentation(AMAZING_GRACE))
  writeFileSync(join(songs, 'Hark Test.pro'), encodePresentation(HARK))
  writeFileSync(join(songs, 'Blank Picture.pro'), encodePresentation(PICTURE))
  writeFileSync(join(songs, '.pro'), encodePresentation(NAMELESS))
  writeFileSync(join(lib('Announcements'), 'Welcome.pro'), encodePresentation(WELCOME))
  lib('Empty Library')
  writeFileSync(join(ws, 'Libraries', 'LibraryData'), Buffer.alloc(0))

  mkdirSync(join(ws, 'Media', 'Backgrounds', 'Loops'), { recursive: true })
  writeFileSync(join(ws, 'Media', 'Backgrounds', 'Loops', 'dawn.png'), PNG)
  writeFileSync(join(ws, 'Media', 'Backgrounds', 'readme.txt'), 'not media')
  mkdirSync(join(ws, 'Media', 'Import'), { recursive: true })
  writeFileSync(join(ws, 'Media', 'Import', '.DS_Store'), 'mac')

  mkdirSync(join(ws, 'Playlists'), { recursive: true })
  writeFileSync(join(ws, 'Playlists', 'Library'), encodePlaylists(PLAYLISTS))
  return ws
}

/** A library big enough that an import is still reading when Stop arrives. */
export const writeBulkLibrary = (ws: string, count: number): void => {
  const dir = join(ws, 'Libraries', 'Bulk')
  mkdirSync(dir, { recursive: true })
  for (let i = 0; i < count; i++) {
    const p: FixturePresentation = {
      name: `Bulk ${i}`,
      id: `BULK-${i}`,
      groups: [{ id: `BULK-${i}-G`, name: 'Verse', cues: [`BULK-${i}-C`] }],
      cues: [{ id: `BULK-${i}-C`, lines: [`line ${i}`] }]
    }
    writeFileSync(join(dir, `Bulk ${i}.pro`), encodePresentation(p))
  }
}
