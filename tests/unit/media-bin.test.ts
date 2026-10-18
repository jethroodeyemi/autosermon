/**
 * The media bin's rules: how a length reads, what the Filter keeps, where
 * every tile goes and which a dragged box touches, what is remembered between
 * runs, the places and the way back through them, and how posters arriving
 * from the main process are folded in without re-rendering what did not
 * change.
 */
import { describe, expect, it } from 'vitest'
import type { Folder, MediaAsset } from '../../src/shared/types'
import {
  ALL_MEDIA,
  BIN_PAD,
  BIN_PREFS_KEY,
  DEFAULT_BIN_PREFS,
  OVERSCAN_ROWS,
  ROW_GAP,
  ROW_H,
  STOCK,
  TILE_MAX,
  TILE_MIN,
  WINDOW_STEP,
  applyPreviews,
  binLayout,
  binPrefsToPanel,
  clampTile,
  crumbsFor,
  droppedFiles,
  filterByName,
  filterMedia,
  folderDropWarning,
  forgetShelves,
  formatDuration,
  goBack,
  goForward,
  itemsBetween,
  itemsInBox,
  placeKey,
  readBinPrefs,
  rectOf,
  rowAt,
  samePlace,
  shelfPlace,
  startHistory,
  visit,
  wantsPreview,
  windowItems,
  windowRow
} from '../../src/renderer/src/lib/mediaBin'

const asset = (id: string, name: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  name,
  kind: 'image',
  file: `${id}.png`,
  mime: 'image/png',
  size: 10,
  tags: [],
  createdAt: 1,
  ...extra
})

/* ------------------------------------------------------------- lengths */

describe('a length', () => {
  it('reads as a clock: minutes and seconds, hours when there are any', () => {
    expect(formatDuration(7)).toBe('0:07')
    expect(formatDuration(105)).toBe('1:45')
    expect(formatDuration(59.6)).toBe('1:00')
    expect(formatDuration(3600)).toBe('1:00:00')
    expect(formatDuration(3723)).toBe('1:02:03')
    expect(formatDuration(36_000 + 59)).toBe('10:00:59')
  })

  it('is never 0:00 for something that has one, and blank for no length at all', () => {
    expect(formatDuration(0.4)).toBe('0:01')
    for (const none of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, undefined, null]) expect(formatDuration(none)).toBe('')
  })
})

/* -------------------------------------------------------------- filter */

describe('the Filter', () => {
  const list = [
    asset('a', 'black_ice_5_4k.mp4'),
    asset('b', 'Église at dawn.jpg'),
    asset('c', 'Easter Sunrise.png'),
    asset('d', 'Ice Cross.png')
  ]

  it('keeps the files whose name has every word, in their own order, whatever the case or accents', () => {
    expect(filterMedia(list, 'ice').map((a) => a.id)).toEqual(['a', 'd'])
    expect(filterMedia(list, 'ICE cross').map((a) => a.id)).toEqual(['d'])
    expect(filterMedia(list, 'eglise').map((a) => a.id)).toEqual(['b'])
    expect(filterMedia(list, 'sun  EAST').map((a) => a.id)).toEqual(['c'])
    expect(filterMedia(list, 'nothing here')).toEqual([])
  })

  it('hands back the very same list when blank, so nothing re-renders', () => {
    expect(filterMedia(list, '')).toBe(list)
    expect(filterMedia(list, '   ')).toBe(list)
    expect(filterByName(['x'], '', (s) => s)).toEqual(['x'])
  })
})

/* -------------------------------------------------------------- layout */

describe('where the tiles go', () => {
  it('puts as many tiles of the chosen size in a row as fit, the rest of the row left empty', () => {
    const l = binLayout('grid', 600, 112, 10)
    // 584 to fill after the padding: four tiles of 112 and their gaps, not five.
    expect(l.cols).toBe(4)
    expect(l.cellW).toBe(112)
    // The 16:9 picture inside the tile's inset, then the name line.
    expect(l.cellH).toBe(Math.round((108 * 9) / 16) + 4 + 17)
    expect(l.rows).toBe(3)
    expect(l.height).toBe(BIN_PAD * 2 + 3 * l.cellH + 2 * 8)
    expect(rectOf(l, 0)).toEqual({ x: BIN_PAD, y: BIN_PAD, w: 112, h: l.cellH })
    expect(rectOf(l, 5)).toEqual({ x: BIN_PAD + 120, y: BIN_PAD + l.cellH + 8, w: 112, h: l.cellH })
  })

  it('leaves the right edge of every row empty, where a box can be started', () => {
    for (const width of [300, 451, 600, 1033]) {
      const l = binLayout('grid', width, 112, 50)
      const last = rectOf(l, l.cols - 1)
      expect(last.x + last.w).toBeLessThanOrEqual(width - BIN_PAD)
    }
  })

  it('grows and shrinks the tiles with the slider, within its range, and never past the width', () => {
    expect(binLayout('grid', 600, 200, 4).cols).toBe(2)
    expect(binLayout('grid', 600, 10, 4).cellW).toBe(TILE_MIN)
    expect(binLayout('grid', 2000, 900, 4).cellW).toBe(TILE_MAX)
    expect(binLayout('grid', 100, 112, 4)).toMatchObject({ cellW: 84, cols: 1 })
    // Before the grid has been measured: one narrow column, not a division by nought.
    expect(binLayout('grid', 0, 112, 3)).toMatchObject({ cols: 1, rows: 3 })
  })

  it('lays the list out a row a file, the whole width', () => {
    const l = binLayout('list', 500, 112, 3)
    expect(l).toMatchObject({ cols: 1, rows: 3, cellW: 500 - BIN_PAD * 2, cellH: ROW_H, pitchY: ROW_H + ROW_GAP })
    expect(rectOf(l, 2).y).toBe(BIN_PAD + 2 * (ROW_H + ROW_GAP))
  })

  it('takes no room for nothing', () => {
    expect(binLayout('grid', 600, 112, 0).height).toBe(0)
    expect(itemsBetween(binLayout('grid', 600, 112, 0), 0, 500)).toEqual({ start: 0, end: 0 })
  })

  it('knows which files are in the rows on screen, with rows either side when asked', () => {
    const l = binLayout('grid', 600, 112, 100) // 4 to a row, 25 rows
    const pitch = l.pitchY
    expect(itemsBetween(l, 0, pitch)).toEqual({ start: 0, end: 4 })
    expect(itemsBetween(l, 0, pitch * 2)).toEqual({ start: 0, end: 8 })
    expect(itemsBetween(l, pitch * 10 + BIN_PAD, pitch * 11 + BIN_PAD - 1)).toEqual({ start: 40, end: 44 })
    expect(itemsBetween(l, pitch * 10 + BIN_PAD, pitch * 11 + BIN_PAD - 1, 2)).toEqual({ start: 32, end: 52 })
    expect(itemsBetween(l, pitch * 50, pitch * 60)).toEqual({ start: 0, end: 0 })
    // Above the first row there is only padding; reaching into it, the first row.
    expect(itemsBetween(l, -100, 0)).toEqual({ start: 0, end: 0 })
    expect(itemsBetween(l, -100, BIN_PAD + 2)).toEqual({ start: 0, end: 4 })
    expect(itemsBetween(l, 0, pitch * 99).end).toBe(100)
  })

  it('puts a long shelf into the page a few rows at a time, always covering the rows on screen', () => {
    const l = binLayout('grid', 600, 112, 400) // 4 to a row, 100 rows
    const rowsOnScreen = 3
    expect(rowAt(l, 0)).toBe(0)
    expect(rowAt(l, BIN_PAD + l.pitchY * 7 + 1)).toBe(7)
    // The same start for every row of a step, so a scroll within it changes nothing on the page.
    const starts = new Set([6, 7, 8, 9].map(windowRow))
    expect(starts.size).toBe(1)
    expect(windowRow(10)).toBe(windowRow(6) + WINDOW_STEP)
    expect(windowRow(0)).toBe(0)
    expect(windowRow(1)).toBe(0)
    for (let top = 0; top < l.rows; top += 1) {
      const { from, to } = windowItems(l, windowRow(top), rowsOnScreen)
      const firstShown = top * l.cols
      const lastShown = Math.min(l.count, (top + rowsOnScreen) * l.cols)
      // Every file on screen is in the page, with rows to spare either side where there are any.
      expect(from).toBeLessThanOrEqual(Math.max(0, firstShown - OVERSCAN_ROWS * l.cols))
      expect(to).toBeGreaterThanOrEqual(Math.min(l.count, lastShown + OVERSCAN_ROWS * l.cols))
      expect(to - from).toBeLessThanOrEqual((WINDOW_STEP + rowsOnScreen + OVERSCAN_ROWS * 2) * l.cols)
    }
    // Never past the end.
    expect(windowItems(l, windowRow(99), rowsOnScreen).to).toBe(400)
  })

  it('selects every tile a dragged box touches, and none it does not', () => {
    const l = binLayout('grid', 600, 112, 12)
    const first = rectOf(l, 0)
    const second = rectOf(l, 1)
    // From under the second tile, up and left into the middle of the first.
    const box = {
      x: first.x + first.w / 2,
      y: first.y + first.h / 2,
      w: second.x + second.w / 2 - (first.x + first.w / 2),
      h: l.height - (first.y + first.h / 2)
    }
    expect(itemsInBox(l, box)).toEqual([0, 1, 4, 5, 8, 9])
    // A box in the gap between two tiles touches neither.
    expect(itemsInBox(l, { x: first.x + first.w + 1, y: first.y, w: 4, h: 10 })).toEqual([])
    // A box with no width still touches the tile it is in.
    expect(itemsInBox(l, { x: first.x + 5, y: first.y + 5, w: 0, h: 0 })).toEqual([0])
  })
})

/* ---------------------------------------------------------- remembered */

describe('what the bin remembers', () => {
  it('reads the size, the view and the sidebar from settings.panels, with the defaults for anything else', () => {
    expect(readBinPrefs(undefined)).toEqual(DEFAULT_BIN_PREFS)
    expect(readBinPrefs({ other: [1] })).toEqual(DEFAULT_BIN_PREFS)
    expect(readBinPrefs({ [BIN_PREFS_KEY]: [180, 1, 0] })).toEqual({ tile: 180, view: 'list', sidebar: false })
    expect(readBinPrefs({ [BIN_PREFS_KEY]: [Number.NaN] })).toEqual(DEFAULT_BIN_PREFS)
    expect(readBinPrefs({ [BIN_PREFS_KEY]: [9999, 7, 1] })).toEqual({ tile: TILE_MAX, view: 'grid', sidebar: true })
  })

  it('writes them back in the same shape', () => {
    const prefs = { tile: 151.4, view: 'list', sidebar: false } as const
    expect(binPrefsToPanel(prefs)).toEqual([151, 1, 0])
    expect(readBinPrefs({ [BIN_PREFS_KEY]: binPrefsToPanel(prefs) })).toEqual({ tile: 151, view: 'list', sidebar: false })
    expect(clampTile(Number.POSITIVE_INFINITY)).toBe(DEFAULT_BIN_PREFS.tile)
  })
})

/* -------------------------------------------------------------- places */

describe('places, and the way back through them', () => {
  const folders: Folder[] = [
    { id: 'bg', name: 'Backgrounds', parentId: null },
    { id: 'cd', name: 'Countdowns', parentId: null }
  ]

  it('says where the grid is', () => {
    expect(crumbsFor(ALL_MEDIA, folders)).toEqual(['All media'])
    expect(crumbsFor(shelfPlace('bg'), folders)).toEqual(['Shelves', 'Backgrounds'])
    expect(crumbsFor(shelfPlace('gone'), folders)).toEqual(['All media'])
    expect(crumbsFor(STOCK, folders)).toEqual(['Stock'])
    expect(placeKey(shelfPlace('bg'))).toBe('shelf:bg')
    expect(samePlace(shelfPlace('bg'), shelfPlace('bg'))).toBe(true)
    expect(samePlace(shelfPlace('bg'), shelfPlace('cd'))).toBe(false)
    expect(samePlace(ALL_MEDIA, STOCK)).toBe(false)
  })

  it('goes back and forward as a browser does, and a new visit drops what was ahead', () => {
    let h = startHistory()
    h = visit(h, shelfPlace('bg'))
    h = visit(h, STOCK)
    expect(h.at).toEqual(STOCK)
    h = goBack(h)
    expect(h.at).toEqual(shelfPlace('bg'))
    h = goBack(h)
    expect(h.at).toEqual(ALL_MEDIA)
    expect(goBack(h)).toBe(h)
    h = goForward(h)
    expect(h.at).toEqual(shelfPlace('bg'))
    h = visit(h, shelfPlace('cd'))
    expect(h.forward).toEqual([])
    expect(goForward(h)).toBe(h)
    // The place already open is no visit.
    expect(visit(h, shelfPlace('cd'))).toBe(h)
  })

  it('lets go of a deleted shelf: All media where it was open, and no visit to it left behind', () => {
    let h = startHistory()
    h = visit(h, shelfPlace('bg'))
    h = visit(h, ALL_MEDIA)
    h = visit(h, shelfPlace('cd'))
    const exists = (id: string): boolean => id !== 'cd' && id !== 'bg'
    const after = forgetShelves(h, exists)
    expect(after.at).toEqual(ALL_MEDIA)
    // All media, the shelf, All media: the shelf goes, and the two All media visits beside the one open now go with it.
    expect(after.back).toEqual([])
    expect(after.forward).toEqual([])
    const kept = visit(visit(startHistory(), STOCK), shelfPlace('bg'))
    expect(forgetShelves(kept, () => true)).toBe(kept)
  })
})

/* ------------------------------------------------------------ previews */

describe('posters arriving from the main process', () => {
  it('are wanted by a video without a poster or a length, and a picture without a thumbnail', () => {
    expect(wantsPreview(asset('a', 'a.mp4', { kind: 'video' }))).toBe(true)
    expect(wantsPreview(asset('b', 'b.mp4', { kind: 'video', thumb: 'data:x', duration: 3 }))).toBe(false)
    expect(wantsPreview(asset('c', 'c.png'))).toBe(true)
    expect(wantsPreview(asset('d', 'd.png', { thumb: 'data:x' }))).toBe(false)
    expect(wantsPreview(asset('e', 'e.mp4', { kind: 'video', internal: true }))).toBe(false)
  })

  it('fill in only what a file lacks, and hand back the same list when nothing is new', () => {
    const media = [
      asset('v', 'v.mp4', { kind: 'video' }),
      asset('w', 'w.mp4', { kind: 'video', thumb: 'data:old', duration: 4 }),
      asset('p', 'p.png')
    ]
    const next = applyPreviews(media, [
      { id: 'v', thumb: 'data:new', duration: 12 },
      { id: 'w', thumb: 'data:other', duration: 99 },
      { id: 'p', duration: 7 },
      { id: 'gone', thumb: 'data:x' }
    ])
    expect(next).not.toBe(media)
    expect(next[0]).toMatchObject({ thumb: 'data:new', duration: 12 })
    // What a file already had is kept, the object too, so its tile does not re-render.
    expect(next[1]).toBe(media[1])
    // A picture has no length.
    expect(next[2]).toBe(media[2])
    expect(applyPreviews(media, [])).toBe(media)
    expect(applyPreviews(media, [{ id: 'w' }])).toBe(media)
  })
})

describe('files dropped from the desktop', () => {
  const file = (name: string): File => ({ name }) as File
  const item = (name: string, isDirectory: boolean) => ({
    kind: 'file',
    webkitGetAsEntry: () => ({ isDirectory, name })
  })
  const pathFor = (f: File): string => (f.name === 'unreadable' ? '' : `C:/drop/${f.name}`)

  it('imports the files and names the folders, which the importer would pass over', () => {
    const got = droppedFiles(
      {
        files: [file('a.png'), file('Backgrounds'), file('b.mp4')],
        items: [item('a.png', false), item('Backgrounds', true), item('b.mp4', false)]
      },
      pathFor
    )
    expect(got).toEqual({ paths: ['C:/drop/a.png', 'C:/drop/b.mp4'], folders: ['Backgrounds'] })
  })

  it('keeps every file when the drop says nothing of folders', () => {
    expect(droppedFiles({ files: [file('a.png'), file('unreadable')] }, pathFor)).toEqual({
      paths: ['C:/drop/a.png'],
      folders: []
    })
  })

  it('leaves out items that are not files when matching items to files', () => {
    const got = droppedFiles(
      {
        files: [file('Shelf'), file('c.jpg')],
        items: [{ kind: 'string' }, item('Shelf', true), item('c.jpg', false)]
      },
      pathFor
    )
    expect(got).toEqual({ paths: ['C:/drop/c.jpg'], folders: ['Shelf'] })
  })

  it('says what to do with a folder', () => {
    expect(folderDropWarning(['Backgrounds'])).toBe('Backgrounds is a folder. Add the files inside it.')
    expect(folderDropWarning(['One', 'Two'])).toBe('2 folders were skipped. Add the files inside them.')
  })
})
