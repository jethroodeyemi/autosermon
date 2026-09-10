/**
 * The operator-facing half of the ProPresenter import: the numbers on the page
 * and the store slice behind the progress bar.
 *
 * Everything here runs against the church's real workspace figures — 3,262
 * presentations across nine libraries, 3,488 importable media files weighing
 * 19,286,315,543 bytes, eight service playlists holding 52 items — because
 * those are what the page has to make a decision out of.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProPresenterScan, ProPresenterSelection, ProPresenterSyncResult } from '../../src/shared/ipc'
import type { ProPresenterProgress } from '../../src/shared/types'
import {
  mediaLine,
  nothingChosen,
  outcomeHeadline,
  outcomeLines,
  outcomeWarnings,
  progressCount,
  progressLabel,
  progressPercent,
  selectionSummary,
  selectionTotals,
  took,
  workspaceGuess
} from '../../src/renderer/src/lib/propresenter'
import { useStore } from '../../src/renderer/src/store'

/** Thousands separator as the operator's own machine writes it. */
const grouped = (v: number): string => v.toLocaleString()

const CHURCH: ProPresenterScan = {
  path: 'C:/Users/rccgj/Documents/ProPresenter',
  ok: true,
  reason: null,
  libraries: [
    { name: 'Announcements', presentations: 1 },
    { name: 'Chosen Announcement', presentations: 11 },
    { name: 'Countdowns', presentations: 5 },
    { name: 'Important Program Templates', presentations: 10 },
    { name: 'Ministering', presentations: 5 },
    { name: 'Sermon Note', presentations: 2 },
    { name: 'Songs', presentations: 3219 },
    { name: 'Testimony & Points', presentations: 2 },
    { name: 'Video Presentation', presentations: 7 }
  ],
  mediaFolders: [
    { name: 'Assets', files: 1008, bytes: 12_056_556_365, media: 968, mediaBytes: 11_943_204_903 },
    { name: 'Downloads', files: 0, bytes: 0, media: 0, mediaBytes: 0 },
    { name: 'Import', files: 1, bytes: 6148, media: 0, mediaBytes: 0 },
    { name: 'Imported', files: 2455, bytes: 600_552_155, media: 2454, mediaBytes: 600_546_007 },
    { name: 'ProContent', files: 70, bytes: 6_742_589_225, media: 66, mediaBytes: 6_742_564_633 }
  ],
  playlists: [
    { name: 'Choir Special', items: 3 },
    { name: 'Main Church Special', items: 1 },
    { name: 'Holy Ghost Night', items: 2 },
    { name: 'Sunday First', items: 13 },
    { name: 'Sunday Second', items: 11 },
    { name: 'Thanksgiving First', items: 10 },
    { name: 'Thanksgiving Second', items: 11 },
    { name: 'Bible Study', items: 1 }
  ]
}

const everything: ProPresenterSelection = {
  libraries: CHURCH.libraries.map((l) => l.name),
  mediaFolders: CHURCH.mediaFolders.map((m) => m.name),
  playlists: true
}

/** The real first import of the whole workspace. */
const FIRST_RUN: ProPresenterSyncResult = {
  ok: true,
  cancelled: false,
  reason: null,
  itemsCreated: 3260,
  itemsUpdated: 0,
  itemsUnchanged: 0,
  slides: 34_599,
  lines: 62_885,
  emptyItems: 35,
  unreadable: 2,
  foldersCreated: 8,
  mediaImported: 0,
  mediaBytes: 0,
  mediaSkipped: 0,
  playlistsCreated: 8,
  playlistsUpdated: 0,
  playlistsUnchanged: 0,
  playlistItemsMissing: 0,
  elapsedMs: 3078
}

/** The same workspace again: a true no-op. */
const SECOND_RUN: ProPresenterSyncResult = {
  ...FIRST_RUN,
  itemsCreated: 0,
  itemsUnchanged: 3260,
  foldersCreated: 0,
  playlistsCreated: 0,
  playlistsUnchanged: 8,
  elapsedMs: 2385
}

describe('finding the workspace', () => {
  it('guesses Documents/ProPresenter with the separator the path already uses', () => {
    expect(workspaceGuess('C:\\Users\\rccgj\\Documents')).toBe('C:\\Users\\rccgj\\Documents\\ProPresenter')
    expect(workspaceGuess('/Users/rccgj/Documents')).toBe('/Users/rccgj/Documents/ProPresenter')
  })

  it('does not double the separator', () => {
    expect(workspaceGuess('C:\\Users\\rccgj\\Documents\\')).toBe('C:\\Users\\rccgj\\Documents\\ProPresenter')
    expect(workspaceGuess('/Users/rccgj/Documents/')).toBe('/Users/rccgj/Documents/ProPresenter')
  })

  it('guesses nothing when there is no Documents folder to guess from', () => {
    expect(workspaceGuess('')).toBe('')
  })
})

describe('what a media folder costs', () => {
  const folder = (name: string): ProPresenterScan['mediaFolders'][number] =>
    CHURCH.mediaFolders.find((m) => m.name === name)!

  it('leads with what can actually be imported when the two counts differ', () => {
    // 1,008 files in Assets, 968 of them media. Ticking it copies 968.
    expect(mediaLine(folder('Assets'))).toBe(`968 of ${grouped(1008)} files · 11.1 GB`)
  })

  it('says it once when everything in there is media', () => {
    expect(mediaLine({ name: 'Backgrounds', files: 3, bytes: 1_634_876, media: 3, mediaBytes: 1_634_876 })).toBe(
      '3 files · 1.6 MB'
    )
  })

  it('is plain about a folder holding nothing AutoSermon can show', () => {
    // Media/Import is one file and it is a .DS_Store.
    expect(mediaLine(folder('Import'))).toBe('No media · 1 file')
    expect(mediaLine(folder('Downloads'))).toBe('Empty')
  })
})

describe('what the ticked boxes add up to', () => {
  it('adds the whole workspace', () => {
    const totals = selectionTotals(CHURCH, everything)
    expect(totals).toEqual({
      presentations: 3262,
      mediaFiles: 3488,
      mediaBytes: 19_286_315_543,
      playlists: 8,
      playlistItems: 52
    })
  })

  it('puts the size on the line before anything is copied', () => {
    // 18 GiB is the whole point of showing this at the moment of choosing.
    expect(selectionSummary(selectionTotals(CHURCH, everything))).toBe(
      `${grouped(3262)} presentations · ${grouped(3488)} media files, 18.0 GB · 8 playlists, 52 items`
    )
  })

  it('leaves out what was not chosen', () => {
    const songsOnly = selectionTotals(CHURCH, { libraries: ['Songs'], mediaFolders: [], playlists: false })
    expect(selectionSummary(songsOnly)).toBe(`${grouped(3219)} presentations`)
    expect(nothingChosen(songsOnly)).toBe(false)
  })

  it('counts only what the scan still lists', () => {
    /*
     * A selection survives a rescan. A library renamed or deleted in
     * ProPresenter since must stop adding its songs to the figure on the
     * button, or Import promises 3,219 songs that are not there.
     */
    const stale = selectionTotals(CHURCH, {
      libraries: ['Songs', 'Choruses'],
      mediaFolders: ['Assets', 'Archive'],
      playlists: false
    })
    expect(stale.presentations).toBe(3219)
    expect(stale.mediaFiles).toBe(968)
    expect(stale.mediaBytes).toBe(11_943_204_903)
  })

  it('knows when the button has nothing to do', () => {
    const none = selectionTotals(CHURCH, { libraries: [], mediaFolders: [], playlists: false })
    expect(nothingChosen(none)).toBe(true)
    expect(selectionSummary(none)).toBe('Nothing chosen')
  })
})

describe('the progress bar', () => {
  const at = (phase: ProPresenterProgress['phase'], done: number, total: number): ProPresenterProgress => ({
    phase,
    done,
    total,
    name: ''
  })

  it('fills by what the phase has got through', () => {
    expect(progressPercent(at('presentations', 0, 3262))).toBe(0)
    expect(progressPercent(at('presentations', 1631, 3262))).toBe(50)
    expect(progressPercent(at('media', 3488, 3488))).toBe(100)
  })

  it('paints nothing for a phase with nothing in it', () => {
    /*
     * `.meterFill` is a block span with no width of its own, so an invalid
     * `width: NaN%` is dropped and it stretches to the full track — 0 of 0
     * would read as finished.
     */
    expect(progressPercent(at('media', 0, 0))).toBe(0)
    expect(progressPercent(at('playlists', 0, 0))).toBe(0)
  })

  it('is full once the import says done', () => {
    expect(progressPercent(at('done', 1, 1))).toBe(100)
    expect(progressPercent(at('done', 0, 0))).toBe(100)
  })

  it('names the phase and counts it', () => {
    expect(progressLabel(at('presentations', 0, 0))).toBe('Presentations')
    expect(progressLabel(at('media', 0, 0))).toBe('Media')
    expect(progressLabel(at('playlists', 0, 0))).toBe('Playlists')
    expect(progressLabel(at('done', 1, 1))).toBe('Done')
    expect(progressCount(at('playlists', 17, 52))).toBe('17 / 52')
    // Nothing to count is better than "0 / 0".
    expect(progressCount(at('media', 0, 0))).toBe('')
  })
})

describe('what happened when it finished', () => {
  it('reads the first import of the whole workspace', () => {
    expect(outcomeLines(FIRST_RUN)).toEqual([
      { label: 'Items', value: `${grouped(3260)} added` },
      { label: 'Folders', value: '8 added' },
      { label: 'Slides', value: `${grouped(34_599)} · ${grouped(62_885)} lines` },
      { label: 'Playlists', value: '8 added' }
    ])
    expect(outcomeHeadline(FIRST_RUN)).toBe('Finished in 3.1 s.')
  })

  it('leaves the zeroes out on a second import that changed nothing', () => {
    // Seven rows of zero with the one real number buried in them is not a
    // report. No media was chosen either time, so no media row at all.
    expect(outcomeLines(SECOND_RUN)).toEqual([
      { label: 'Items', value: `${grouped(3260)} unchanged` },
      { label: 'Slides', value: `${grouped(34_599)} · ${grouped(62_885)} lines` },
      { label: 'Playlists', value: '8 unchanged' }
    ])
  })

  it('says what was copied and what was already here', () => {
    const withMedia = { ...FIRST_RUN, mediaImported: 3, mediaBytes: 1_634_876 }
    expect(outcomeLines(withMedia).find((l) => l.label === 'Media')?.value).toBe('3 files, 1.6 MB')
    const again = { ...FIRST_RUN, mediaImported: 0, mediaBytes: 0, mediaSkipped: 3 }
    expect(outcomeLines(again).find((l) => l.label === 'Media')?.value).toBe('3 already here')
  })

  it('names the parts of the workspace that did not arrive whole', () => {
    /*
     * Items, not songs. Importing the eight libraries other than Songs left 19
     * empty, and those are countdowns and lower thirds that were never going
     * to hold text.
     */
    expect(outcomeWarnings(FIRST_RUN)).toEqual([
      '2 files did not read as a presentation.',
      '35 items came in with no slides. What they show in ProPresenter is a picture or a video rather than text.'
    ])
    expect(outcomeWarnings({ ...FIRST_RUN, unreadable: 0, emptyItems: 0, playlistItemsMissing: 1 })).toEqual([
      '1 playlist entry points at a presentation that was not imported.'
    ])
    expect(outcomeWarnings({ ...FIRST_RUN, unreadable: 0, emptyItems: 0 })).toEqual([])
  })

  it('says a stopped import kept what it had', () => {
    expect(outcomeHeadline({ ...FIRST_RUN, cancelled: true, elapsedMs: 1200 })).toBe(
      'Stopped after 1.2 s. What it had already imported is in the library.'
    )
  })

  it('gives the reason back when the import never ran', () => {
    expect(
      outcomeHeadline({
        ...FIRST_RUN,
        ok: false,
        reason: 'That is one library inside a ProPresenter workspace. Choose the ProPresenter folder itself.'
      })
    ).toBe('That is one library inside a ProPresenter workspace. Choose the ProPresenter folder itself.')
  })

  it('scales the time to what it is', () => {
    expect(took(3078)).toBe('3.1 s')
    expect(took(2385)).toBe('2.4 s')
    expect(took(145)).toBe('145 ms')
    expect(took(74_000)).toBe('1 min 14 s')
  })
})

/* --------------------------------------------------- the store slice */

const seen = (): ReturnType<typeof useStore.getState>['proPresenter'] => useStore.getState().proPresenter

const stubApi = (impl: Record<string, unknown>): void => {
  ;(globalThis as unknown as { window: unknown }).window = { autosermon: impl }
}

const tick = (progress: ProPresenterProgress): void =>
  useStore.getState().handleEvent({ type: 'propresenter:progress', progress })

describe('driving an import from the store', () => {
  beforeEach(() => {
    useStore.setState({ proPresenter: { running: false, path: null, progress: null, result: null } })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('moves the bar while it runs and puts the counts up when it is done', async () => {
    const midway: ProPresenterProgress = { phase: 'presentations', done: 1631, total: 3262, name: 'Amazing Grace' }
    let during: ProPresenterProgress | null = null
    stubApi({
      'propresenter:sync': async () => {
        tick(midway)
        during = seen().progress
        return FIRST_RUN
      }
    })

    await useStore.getState().runProPresenterSync(CHURCH.path, everything)

    expect(during).toEqual(midway)
    expect(seen()).toEqual({ running: false, path: CHURCH.path, progress: null, result: FIRST_RUN })
  })

  it('drops a progress event that lands after the import has returned', async () => {
    /*
     * The sync pushes its closing `done` event and then returns, and nothing
     * orders an event push against an invoke reply. Without the guard the bar
     * comes back under the finished counts and sits there at 100%.
     */
    stubApi({ 'propresenter:sync': async () => FIRST_RUN })
    await useStore.getState().runProPresenterSync(CHURCH.path, everything)

    tick({ phase: 'done', done: 1, total: 1, name: '' })

    expect(seen().progress).toBeNull()
    expect(seen().running).toBe(false)
    expect(seen().result).toEqual(FIRST_RUN)
  })

  it('will not start a second import over a running one', async () => {
    // A double-click on Import: two syncs writing the same library, with one
    // Stop button between them.
    let calls = 0
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    stubApi({
      'propresenter:sync': async () => {
        calls += 1
        await held
        return FIRST_RUN
      }
    })

    const first = useStore.getState().runProPresenterSync(CHURCH.path, everything)
    const second = useStore.getState().runProPresenterSync(CHURCH.path, everything)
    release()
    await Promise.all([first, second])

    expect(calls).toBe(1)
  })

  it('clears the last run before the next one starts', async () => {
    stubApi({ 'propresenter:sync': async () => FIRST_RUN })
    await useStore.getState().runProPresenterSync(CHURCH.path, everything)

    let atStart: ProPresenterSyncResult | null = FIRST_RUN
    stubApi({
      'propresenter:sync': async () => {
        // Progress is coalesced to about eight events a second, so a result
        // left in place shows the previous import's totals for 120 ms.
        atStart = seen().result
        return SECOND_RUN
      }
    })
    await useStore.getState().runProPresenterSync(CHURCH.path, everything)

    expect(atStart).toBeNull()
    expect(seen().result).toEqual(SECOND_RUN)
  })

  it('keeps the workspace a result came out of', async () => {
    // The page shows a result only beside its own folder, so pointing it at a
    // second workspace does not leave the first one's counts under it.
    stubApi({ 'propresenter:sync': async () => FIRST_RUN })
    await useStore.getState().runProPresenterSync('D:/Archive/ProPresenter', everything)
    expect(seen().path).toBe('D:/Archive/ProPresenter')
  })

  it('turns a failed call into a result carrying the reason', async () => {
    stubApi({
      'propresenter:sync': async () => {
        throw new Error('EPERM: operation not permitted')
      }
    })

    await useStore.getState().runProPresenterSync(CHURCH.path, everything)

    expect(seen().running).toBe(false)
    expect(seen().result?.ok).toBe(false)
    expect(outcomeHeadline(seen().result!)).toBe('EPERM: operation not permitted')
  })

  it('ignores progress for an import this window did not start', () => {
    tick({ phase: 'presentations', done: 12, total: 3262, name: 'Stand' })
    expect(seen().progress).toBeNull()
  })
})
