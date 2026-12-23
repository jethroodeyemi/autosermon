/**
 * Bringing a ProPresenter workspace in, through the Integrations page.
 *
 * The workspace is written by tests/e2e/propresenter-fixture.ts — the church's
 * own is the live library and no test goes near it — with each file built to
 * test one thing the reader has to get right: cues stored out of playing
 * order, an arrangement that repeats a group, a song whose words are in a
 * picture, a file with no name, a playlist entry whose path is mojibake.
 * Everything is driven from the page an operator uses, and checked in the
 * library the import wrote.
 */
import { expect, test, type Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { AMAZING_GRACE, assetRef, encodePresentation, PNG, writeBulkLibrary, writeWorkspace } from './propresenter-fixture'
import type { LibrarySnapshot, ProPresenterScan, ProPresenterSyncResult } from '../../src/shared/ipc'
import type { Folder, MediaAsset, MediaLayer, ProPresenterProgress, ServiceItem, Slide } from '../../src/shared/types'

let h: Harness
let ws = ''

// Each test builds on the library the one before it imported.
test.describe.configure({ mode: 'serial' })

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
/** The item the import made — a new library seeds its own Amazing Grace, which is not it. */
const imported = (i: ServiceItem): boolean => i.tags.some((t) => t.startsWith('propresenter:'))
const itemNamed = async (name: string): Promise<ServiceItem | undefined> =>
  (await snapshot()).items.find((i) => i.name === name && imported(i))
const texts = (item: ServiceItem | undefined): string[] =>
  (item?.slides ?? []).map((s) => (s.layers.find((l) => l.kind === 'text') as { text?: string } | undefined)?.text ?? '')
const groups = (item: ServiceItem | undefined): Array<string | null> => (item?.slides ?? []).map((s) => s.group ?? null)

const card = (title: string) => h.page.getByText(title, { exact: true }).first().locator('xpath=ancestor::section[1]')
const importButton = () => h.page.getByRole('button', { name: 'Import', exact: true })
const toggle = (name: string) => h.page.getByRole('switch', { name })

/** Opens the import tab on the workspace, the way coming back to it does. */
async function openImport(path: string): Promise<void> {
  await h.page.evaluate((p) => {
    window.localStorage.setItem('autosermon.propresenter.workspace', p)
    const store = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } } })
      .__STORE__
    store.getState().setSettingsPage('version')
  }, path)
  await h.page.waitForTimeout(100)
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t?: string) => void } } }).__STORE__
      .getState()
      .setSettingsPage('integrations', 'ProPresenter import')
  )
  await expect(h.page.getByText('ProPresenter workspace', { exact: true })).toBeVisible()
}

/** Every progress frame main sends from here on. */
async function recordProgress(): Promise<void> {
  await h.page.evaluate(() => {
    const w = window as unknown as {
      __PP__?: ProPresenterProgress[]
      autosermon: { on: (fn: (e: { type: string; progress?: ProPresenterProgress }) => void) => () => void }
    }
    w.__PP__ = []
    w.autosermon.on((e) => {
      if (e.type === 'propresenter:progress' && e.progress) w.__PP__!.push(e.progress)
    })
  })
}
const progressSeen = (): Promise<ProPresenterProgress[]> =>
  h.page.evaluate(() => (window as unknown as { __PP__?: ProPresenterProgress[] }).__PP__ ?? [])

test.beforeAll(async () => {
  h = await launch()
  ws = writeWorkspace(mkdtempSync(join(tmpdir(), 'autosermon-pp-')))
  await recordProgress()
})
test.afterAll(async () => {
  await h?.close()
})

test('the wrong folder is named for what it is, so the operator can fix it', async () => {
  const reason = async (path: string): Promise<string | null> =>
    (await invoke<ProPresenterScan>(h.page, 'propresenter:scan', path)).reason
  expect(await reason('')).toBe('No folder was chosen.')
  expect(await reason(join(ws, 'Playlists', 'Library'))).toBe('That is a file, not a folder.')
  expect(await reason(join(ws, 'nowhere'))).toBe('That folder is not there.')
  expect(await reason(join(ws, 'Libraries'))).toMatch(/Libraries folder inside a ProPresenter workspace/)
  expect(await reason(join(ws, 'Libraries', 'Songs'))).toMatch(/one library inside a ProPresenter workspace/)
  expect(await reason(join(ws, 'Media'))).toMatch(/no Libraries folder in Media/)

  // And the page says so, rather than showing an empty workspace.
  await openImport(join(ws, 'Libraries'))
  await expect(h.page.getByText(/Libraries folder inside a ProPresenter workspace/)).toBeVisible()
  await expect(importButton()).toHaveCount(0)
})

test('the scan shows what is there, ticks the libraries, and leaves media alone', async () => {
  await openImport(ws)
  await expect(h.page.getByText('ProPresenter', { exact: true }).first()).toBeVisible()

  // Libraries: every one with presentations ticked, an empty one disabled.
  await expect(toggle('Import Songs')).toHaveAttribute('aria-checked', 'true')
  await expect(toggle('Import Announcements')).toHaveAttribute('aria-checked', 'true')
  await expect(toggle('Import Empty Library')).toBeDisabled()
  await expect(card('Libraries').getByText('4 presentations')).toBeVisible()
  await expect(card('Libraries').getByText('Empty', { exact: true })).toBeVisible()

  // Media starts unticked; a folder of nothing importable cannot be ticked.
  await expect(toggle('Copy Backgrounds')).toHaveAttribute('aria-checked', 'false')
  await expect(toggle('Copy Import')).toBeDisabled()

  // Playlists are listed with their counts.
  await expect(card('Playlists').getByText('Sunday')).toBeVisible()
  await expect(card('Playlists').getByText('3 items')).toBeVisible()
  await expect(card('Playlists').getByText('Carols')).toBeVisible()

  // The line on the button says what is about to happen.
  await expect(h.page.getByText('5 presentations · 2 playlists, 4 items')).toBeVisible()
})

test('an import brings the songs in playing order, with their sections, and says what did not arrive', async () => {
  await openImport(ws)
  await importButton().click()
  await expect(h.page.getByText(/^Finished in /)).toBeVisible({ timeout: 15_000 })

  // The result, in the operator's words.
  await expect(h.page.getByText('4 added', { exact: true })).toBeVisible()
  // Songs is already a folder in a new library, so only Announcements is made; and two playlists.
  await expect(h.page.getByText('1 added', { exact: true })).toBeVisible()
  await expect(h.page.getByText('2 added', { exact: true })).toBeVisible()
  await expect(h.page.getByText('1 file could not be read.')).toBeVisible()
  await expect(h.page.getByText(/^1 presentation imported with no slides/)).toBeVisible()
  await expect(h.page.getByText('1 playlist entry points at a presentation that was not imported.')).toBeVisible()

  // Progress reached the page phase by phase and closed on done.
  const frames = await progressSeen()
  expect(frames.some((p) => p.phase === 'presentations' && p.total === 5)).toBe(true)
  expect(frames.some((p) => p.phase === 'playlists')).toBe(true)
  expect(frames[frames.length - 1]?.phase).toBe('done')

  // Cues were stored backwards; the groups say the order.
  const grace = await itemNamed('Amazing Grace')
  expect(grace?.kind, 'Songs comes in as songs').toBe('song')
  expect(texts(grace)).toEqual([
    'Amazing grace how sweet the sound\nThat saved a wretch like me',
    'I once was lost but now am found\nWas blind but now I see',
    "My chains are gone\nI've been set free"
  ])
  expect(groups(grace)).toEqual(['Verse 1', 'Verse 1', 'Chorus'])

  // The selected arrangement plays the chorus twice and leaves verse 2 out.
  const hark = await itemNamed('Hark Test')
  expect(texts(hark)).toEqual(['Glory to the newborn King', 'Hark the herald angels sing', 'Glory to the newborn King'])

  const welcome = await itemNamed('Welcome')
  expect(welcome?.kind, 'every other library comes in as presentations').toBe('presentation')
  expect((await itemNamed('Blank Picture'))?.slides).toEqual([])

  // Each library became a folder, and each item sits in its own.
  const snap = await snapshot()
  const folder = (name: string): string | undefined => snap.folders.find((f) => f.name === name)?.id
  expect(grace?.folderId).toBe(folder('Songs'))
  expect(welcome?.folderId).toBe(folder('Announcements'))

  // The playlists were rebuilt; the mojibake path fell back to the name inside the file.
  const sunday = snap.playlists.find((p) => p.name === 'Sunday')
  expect(sunday?.itemIds).toEqual([grace!.id, welcome!.id])
  const carols = snap.playlists.find((p) => p.name === 'Carols')
  expect(carols?.itemIds).toEqual([hark!.id])
})

test('importing again changes nothing, and keeps what the operator changed since', async () => {
  const grace = (await itemNamed('Amazing Grace'))!
  await invoke(h.page, 'library:saveItem', { ...grace, color: '#ff0000' })

  await openImport(ws)
  await importButton().click()
  await expect(h.page.getByText(/^Finished in /)).toBeVisible({ timeout: 15_000 })
  await expect(h.page.getByText('4 unchanged', { exact: true })).toBeVisible()
  await expect(h.page.getByText('2 unchanged', { exact: true })).toBeVisible()

  const after = await itemNamed('Amazing Grace')
  expect(after?.id).toBe(grace.id)
  expect(after?.color, 'an unchanged presentation must not overwrite the operator').toBe('#ff0000')
  expect((await snapshot()).items.filter((i) => i.name === 'Amazing Grace' && imported(i))).toHaveLength(1)
})

test('a presentation edited in ProPresenter is updated in place', async () => {
  const before = (await itemNamed('Amazing Grace'))!
  writeFileSync(
    join(ws, 'Libraries', 'Songs', 'Amazing Grace.pro'),
    encodePresentation({
      ...AMAZING_GRACE,
      cues: AMAZING_GRACE.cues.map((c) => (c.id === 'AG-C-3' ? { ...c, lines: ['My chains are gone', 'I have been set free'] } : c))
    })
  )
  const result = await invoke<ProPresenterSyncResult>(h.page, 'propresenter:sync', ws, {
    libraries: ['Songs'],
    mediaFolders: [],
    playlists: false
  })
  expect(result.ok).toBe(true)
  expect(result.itemsUpdated).toBe(1)
  expect(result.itemsUnchanged).toBe(2)

  const after = await itemNamed('Amazing Grace')
  expect(after?.id, 'the same item, not a second copy').toBe(before.id)
  expect(texts(after)[2]).toBe('My chains are gone\nI have been set free')
})

test('media is copied onto its own shelf once, and a second import finds it already here', async () => {
  await openImport(ws)
  await toggle('Import Songs').click()
  await toggle('Import Announcements').click()
  await card('Playlists').getByRole('button', { name: 'None' }).click()
  await toggle('Copy Backgrounds').click()
  await expect(h.page.getByText(/^1 media file, /)).toBeVisible()
  await importButton().click()
  await expect(h.page.getByText(/^Finished in /)).toBeVisible({ timeout: 15_000 })
  await expect(h.page.getByText(/^1 file, /)).toBeVisible()

  const snap = await snapshot()
  const shelf = snap.mediaFolders.find((f) => f.name === 'Backgrounds')
  expect(shelf, 'the media folder became a shelf in the dock').toBeTruthy()
  const dawn = snap.media.find((m) => m.name === 'dawn.png')
  expect(dawn?.folderId).toBe(shelf!.id)
  expect(snap.media.some((m) => m.name === 'readme.txt'), 'a file that is not media stays behind').toBe(false)

  const again = await invoke<ProPresenterSyncResult>(h.page, 'propresenter:sync', ws, {
    libraries: [],
    mediaFolders: ['Backgrounds'],
    playlists: false
  })
  expect(again.mediaImported).toBe(0)
  expect(again.mediaSkipped).toBe(1)
})

test('playlists with no library chosen are left alone, and the page says why', async () => {
  await openImport(ws)
  await toggle('Import Songs').click()
  await toggle('Import Announcements').click()
  await expect(h.page.getByText(/Playlists are skipped without a library/)).toBeVisible()

  const before = (await snapshot()).playlists.map((p) => [p.name, p.itemIds.join()])
  const result = await invoke<ProPresenterSyncResult>(h.page, 'propresenter:sync', ws, {
    libraries: [],
    mediaFolders: [],
    playlists: true
  })
  expect(result.playlistsUpdated, 'a playlist that resolves to nothing must not empty a real one').toBe(0)
  expect(result.playlistItemsMissing).toBe(4)
  expect((await snapshot()).playlists.map((p) => [p.name, p.itemIds.join()])).toEqual(before)
})

test('Stop ends an import where it stands, and a second import cannot start beside the first', async () => {
  writeBulkLibrary(ws, 6000)
  const selection = { libraries: ['Bulk'], mediaFolders: [], playlists: false }

  // Over IPC: a second sync is refused while the first runs, and cancel lands.
  const first = h.page.evaluate(
    ([p, s]) =>
      (window as unknown as { autosermon: Record<string, (...a: unknown[]) => Promise<ProPresenterSyncResult>> }).autosermon[
        'propresenter:sync'
      ](p, s),
    [ws, selection] as const
  )
  await h.page.waitForTimeout(50)
  const second = await invoke<ProPresenterSyncResult>(h.page, 'propresenter:sync', ws, selection)
  expect(second.reason).toBe('A ProPresenter import is already running.')
  await invoke(h.page, 'propresenter:cancelSync')
  const stopped = await first
  expect(stopped.cancelled).toBe(true)
  expect(stopped.itemsCreated, 'cancelled while reading, so nothing was written').toBe(0)

  // Through the page: the running import shows a bar and a Stop button.
  await openImport(ws)
  await card('Libraries').getByRole('button', { name: 'None' }).click()
  await toggle('Import Bulk').click()
  await card('Playlists').getByRole('button', { name: 'None' }).click()
  await importButton().click()
  const stop = h.page.getByRole('button', { name: 'Stop', exact: true })
  await expect(stop).toBeVisible()
  await stop.click()
  await expect(h.page.getByText(/^Stopped after .*Presentations imported so far are kept\./)).toBeVisible({
    timeout: 15_000
  })
})

/*
 * One presentation opened from a library, not the whole workspace: it goes in
 * that library's folder, the way the sync files it, and not loose at the top
 * of the library. Announcements opened this way on 27 Sep were found in the
 * media dock and nowhere among the presentations.
 */
test('a presentation opened on its own goes in the folder of the library it came from', async () => {
  mkdirSync(join(ws, 'Libraries', 'Notices'), { recursive: true })
  const file = join(ws, 'Libraries', 'Notices', 'Harvest.pro')
  writeFileSync(
    file,
    encodePresentation({
      name: 'Harvest',
      id: 'HV-0000-0001',
      groups: [{ id: 'HV-G', name: 'Group', cues: ['HV-C-1'] }],
      cues: [{ id: 'HV-C-1', lines: ['Harvest Thanksgiving', 'Sunday 5 October'] }]
    })
  )
  const folders = async (name: string) => (await snapshot()).folders.filter((f) => f.name === name)
  expect(await folders('Notices'), 'no such folder before the import').toHaveLength(0)

  const first = await invoke<{ created: { items: string[] } }>(h.page, 'doc:import', [file])
  const [notices] = await folders('Notices')
  expect(notices, 'the library became a folder').toBeDefined()
  const item = (await snapshot()).items.find((i) => i.id === first.created.items[0])
  expect(item?.name).toBe('Harvest')
  expect(item?.folderId).toBe(notices!.id)

  // A library already a folder is used, not made again.
  const again = await invoke<{ created: { items: string[] } }>(h.page, 'doc:import', [join(ws, 'Libraries', 'Announcements', 'Welcome.pro')])
  const announcements = await folders('Announcements')
  expect(announcements).toHaveLength(1)
  expect((await snapshot()).items.find((i) => i.id === again.created.items[0])?.folderId).toBe(announcements[0]!.id)
})

/* ------------------------------------------------------------ pictures */

/*
 * A presentation's pictures are its slides', not media. 1.0.1 filed every
 * flyer and countdown on a shelf named after the library, and on 30 Sep the
 * owner found about 150 of them in the dock — "media items are media assets
 * specifically put in there, mostly used for background".
 */

/** Distinct bytes per file: the media library knows a file by its content. */
const png = (tag: string): Buffer => Buffer.concat([PNG, Buffer.from(tag)])

/**
 * Whether a page paints something under `scope` with the picture at `url`, and
 * the picture loads there: as a background, or as a picture layer's <img>.
 */
const paints = (target: Page, scope: string, url: string): Promise<string> =>
  target.evaluate(
    async ([sel, want]) => {
      const root = document.querySelector(sel)
      if (!root) return 'no root'
      const hit = [root, ...Array.from(root.querySelectorAll('*'))].find(
        (el) => getComputedStyle(el).backgroundImage.includes(want) || (el instanceof HTMLImageElement && el.getAttribute('src') === want)
      )
      if (!hit) return 'not painted'
      const width = await new Promise<number>((resolve) => {
        const img = new Image()
        img.onload = () => resolve(img.naturalWidth)
        img.onerror = () => resolve(0)
        img.src = want
      })
      return width > 0 ? 'painted' : 'did not load'
    },
    [scope, url] as const
  )

const urlOf = (asset: MediaAsset): string => `asset://media/${encodeURIComponent(asset.file)}`

/** The picture or video a slide shows: a layer of its own, as ProPresenter has it on the slide. */
const pictureOf = (slide: Slide | undefined): string | undefined =>
  slide?.layers.find((l): l is MediaLayer => l.kind === 'image' || l.kind === 'video')?.assetId ?? undefined

/** Set by the first test below, read by the ones after it. */
const pictures = { flyer: '', loop: '', lilies: '', shelf: '' }

test('a presentation’s pictures stay with its slides, out of Media, and paint on the slide and the output', async () => {
  test.setTimeout(120_000)
  const assets = join(ws, 'Media', 'Assets')
  mkdirSync(assets, { recursive: true })
  writeFileSync(join(assets, '84-flyer.png'), png('84-flyer'))
  writeFileSync(join(assets, '84-loop.mp4'), Buffer.from('84 countdown'))
  writeFileSync(join(assets, '84-lilies.png'), png('84-lilies'))
  mkdirSync(join(ws, 'Libraries', 'Chosen Announcement'), { recursive: true })
  writeFileSync(
    join(ws, 'Libraries', 'Chosen Announcement', 'Harvest Flyer.pro'),
    encodePresentation({
      name: 'Harvest Flyer',
      id: 'HF-0000-0001',
      groups: [{ id: 'HF-G', name: 'Group', cues: ['HF-C-1', 'HF-C-2', 'HF-C-3'] }],
      cues: [
        { id: 'HF-C-1', lines: [], media: [assetRef('84-flyer.png')] },
        { id: 'HF-C-2', lines: ['Harvest Thanksgiving', 'Sunday 5 October'], media: [assetRef('84-loop.mp4')] },
        { id: 'HF-C-3', lines: ['Bring a friend'], media: [assetRef('84-lilies.png')] }
      ]
    })
  )

  // A background of the church's own, on its own shelf before the import, with the same bytes as one the presentation shows.
  const own = join(mkdtempSync(join(tmpdir(), 'autosermon-84-own-')), 'Lilies.png')
  writeFileSync(own, png('84-lilies'))
  const shelf = await invoke<Folder>(h.page, 'media:saveFolder', { id: '', name: '84 Backgrounds', parentId: null })
  const [lilies] = await invoke<MediaAsset[]>(h.page, 'media:import', [own])
  await invoke(h.page, 'media:move', [lilies!.id], shelf.id)

  const result = await invoke<ProPresenterSyncResult>(h.page, 'propresenter:sync', ws, {
    libraries: ['Chosen Announcement'],
    mediaFolders: [],
    playlists: false
  })
  expect(result.itemsCreated).toBe(1)
  expect(result.mediaMissing).toBe(0)

  const item = (await itemNamed('Harvest Flyer'))!
  expect(item.kind).toBe('presentation')
  const snap = await snapshot()
  const [flyer, loop, same] = item.slides.map((s) => snap.media.find((a) => a.id === pictureOf(s)))
  expect(flyer, 'the flyer was not kept for the slide').toMatchObject({ internal: true, kind: 'image' })
  expect(loop, 'the video was not kept for the slide').toMatchObject({ internal: true, kind: 'video' })
  expect(flyer!.folderId ?? null).toBeNull()
  expect(loop!.folderId ?? null).toBeNull()
  // The church's own file keeps its place in the dock, its name and its shelf.
  expect(same).toMatchObject({ id: lilies!.id, name: 'Lilies.png', folderId: shelf.id })
  expect(same!.internal).toBeFalsy()
  expect(snap.mediaFolders.map((f) => f.name), 'a shelf named after the library').not.toContain('Chosen Announcement')
  Object.assign(pictures, { flyer: flyer!.id, loop: loop!.id, lilies: lilies!.id, shelf: shelf.id })

  const listed = await invoke<MediaAsset[]>(h.page, 'media:list')
  expect(listed.filter((a) => a.id === flyer!.id || a.id === loop!.id), 'media:list offers the slides’ pictures').toEqual([])
  expect(listed.some((a) => a.id === lilies!.id)).toBe(true)

  // The dock, on All media: the church's file, and neither of the slides'.
  await goTo(h.page, 'service')
  await h.page.locator('[data-media-dock] [class*="shelf"]:not([class*="shelfCount"])', { hasText: 'All media' }).first().click()
  await expect(h.page.locator(`[data-media-dock] [data-asset-id="${lilies!.id}"]`)).toBeVisible({ timeout: 8000 })
  for (const id of [flyer!.id, loop!.id]) await expect(h.page.locator(`[data-media-dock] [data-asset-id="${id}"]`)).toHaveCount(0)

  // Painted on the slide in the deck...
  await h.page.evaluate(
    (id) =>
      (window as unknown as { __STORE__: { getState: () => { setActiveItem: (i: string) => void } } }).__STORE__
        .getState()
        .setActiveItem(id),
    item.id
  )
  await expect.poll(() => paints(h.page, '[data-slide-index="0"]', urlOf(flyer!)), { timeout: 15_000 }).toBe('painted')

  // ...and on the output.
  await invoke(h.page, 'program:setDisplay', null)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
  let output: Page | undefined
  await expect
    .poll(() => (output = h.app.windows().find((w) => w.url().includes('projection.html'))) !== undefined, { timeout: 20_000 })
    .toBe(true)
  await expect.poll(() => paints(output!, '[data-program-content]', urlOf(flyer!)), { timeout: 15_000 }).toBe('painted')
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:setLive', false)
})

test('a presentation opened on its own keeps its pictures with its slides too', async () => {
  test.setTimeout(60_000)
  writeFileSync(join(ws, 'Media', 'Assets', '84-picnic.png'), png('84-picnic'))
  const file = join(ws, 'Libraries', 'Notices', 'Picnic.pro')
  writeFileSync(
    file,
    encodePresentation({
      name: 'Picnic',
      id: 'PC-0000-0001',
      groups: [{ id: 'PC-G', name: 'Group', cues: ['PC-C-1'] }],
      cues: [{ id: 'PC-C-1', lines: [], media: [assetRef('84-picnic.png')] }]
    })
  )
  const opened = await invoke<{ created: { items: string[] } }>(h.page, 'doc:import', [file])
  const snap = await snapshot()
  const item = snap.items.find((i) => i.id === opened.created.items[0])
  const picture = snap.media.find((a) => a.id === pictureOf(item?.slides[0]))
  expect(picture, 'the picture was not kept for the slide').toMatchObject({ internal: true })
  expect(snap.mediaFolders.map((f) => f.name), 'a shelf named after the library').not.toContain('Notices')
  expect((await invoke<MediaAsset[]>(h.page, 'media:list')).some((a) => a.id === picture!.id)).toBe(false)
})

test('a media bin the operator chooses comes into Media, a slide’s picture in it included', async () => {
  const result = await invoke<ProPresenterSyncResult>(h.page, 'propresenter:sync', ws, {
    libraries: [],
    mediaFolders: ['Assets'],
    playlists: false
  })
  expect(result.ok).toBe(true)
  const snap = await snapshot()
  const bin = snap.mediaFolders.find((f) => f.name === 'Assets')
  expect(bin, 'the media bin became a shelf').toBeTruthy()
  const flyer = snap.media.find((a) => a.id === pictures.flyer)
  expect(flyer?.internal, 'the flyer the operator chose to copy is still kept out of Media').toBeFalsy()
  expect(flyer?.folderId).toBe(bin!.id)
  expect((await invoke<MediaAsset[]>(h.page, 'media:list')).some((a) => a.id === pictures.flyer)).toBe(true)
  // The slide still shows it.
  expect(pictureOf((await itemNamed('Harvest Flyer'))?.slides[0])).toBe(pictures.flyer)
  // The church's own copy of the lilies stays where the church filed it.
  expect(snap.media.find((a) => a.id === pictures.lilies)?.folderId).toBe(pictures.shelf)
})

test('a library 1.0.1 imported loses its presentations’ pictures from Media once, and keeps the church’s own', async () => {
  /*
   * The index as 1.0.1 left it: the presentation's pictures as ordinary media
   * on a shelf named after its library, and a picture of the church's own the
   * sync moved onto another library's shelf, which it had a month before.
   * Written into this profile's media.json, then the app is opened on it again.
   */
  const profile = h.userData
  const info = await invoke<{ paths: { media: string } }>(h.page, 'app:info')
  const indexFile = join(info.paths.media, 'media.json')
  await h.app.close()

  const index = JSON.parse(readFileSync(indexFile, 'utf8')) as { version: number; assets: MediaAsset[]; folders: Folder[] }
  index.version = 2
  index.folders.push(
    { id: '84-old-chosen', name: 'Chosen Announcement', parentId: null },
    { id: '84-old-announcements', name: 'Announcements', parentId: null }
  )
  const dawn = index.assets.find((a) => a.name === 'dawn.png')!
  for (const a of index.assets) {
    if (a.id === pictures.flyer || a.id === pictures.loop) {
      delete a.internal
      a.folderId = '84-old-chosen'
      a.order = -100
    }
    if (a.id === pictures.lilies) {
      a.folderId = '84-old-announcements'
      a.createdAt -= 30 * 24 * 3600_000
    }
  }
  writeFileSync(indexFile, JSON.stringify(index))

  h = await launch({ userData: profile })
  const snap = await snapshot()
  for (const id of [pictures.flyer, pictures.loop]) {
    expect(snap.media.find((a) => a.id === id), 'the migration did not take a presentation’s picture').toMatchObject({
      internal: true,
      folderId: null
    })
  }
  const names = snap.mediaFolders.map((f) => f.name)
  expect(names, 'the emptied library shelf is still there').not.toContain('Chosen Announcement')
  // Still holding the church's own picture, and the shelves of its own and of a media bin.
  expect(names).toEqual(expect.arrayContaining(['Announcements', '84 Backgrounds', 'Backgrounds']))
  const listed = await invoke<MediaAsset[]>(h.page, 'media:list')
  expect(listed.filter((a) => a.id === pictures.flyer || a.id === pictures.loop)).toEqual([])
  expect(listed.find((a) => a.id === pictures.lilies)?.folderId, 'the church’s own picture left the dock').toBe('84-old-announcements')
  expect(listed.find((a) => a.id === dawn.id)?.folderId, 'a media bin’s file left the dock').toBe(dawn.folderId)
  expect((JSON.parse(readFileSync(indexFile, 'utf8')) as { version: number }).version, 'the migration would run again').toBe(3)

  // The slides are drawn from them still.
  const item = (await itemNamed('Harvest Flyer'))!
  await goTo(h.page, 'service')
  await h.page.evaluate(
    (id) =>
      (window as unknown as { __STORE__: { getState: () => { setActiveItem: (i: string) => void } } }).__STORE__
        .getState()
        .setActiveItem(id),
    item.id
  )
  const flyer = snap.media.find((a) => a.id === pictures.flyer)!
  await expect.poll(() => paints(h.page, '[data-slide-index="0"]', urlOf(flyer)), { timeout: 15_000 }).toBe('painted')
})

test('a presentation’s pictures go with it once it is deleted for good, and the church’s own stays', async () => {
  const item = (await itemNamed('Harvest Flyer'))!
  const snap = await snapshot()
  const info = await invoke<{ paths: { media: string } }>(h.page, 'app:info')
  const fileOf = (id: string): string => join(info.paths.media, snap.media.find((a) => a.id === id)!.file)
  const theirs = [pictures.flyer, pictures.loop].map(fileOf)
  const onDisk = (): boolean[] => theirs.map((f) => existsSync(f))

  // In Recovery it can be put back, so its slides must come back whole.
  await invoke(h.page, 'library:deleteItem', item.id)
  await h.page.waitForTimeout(500)
  expect(onDisk().every(Boolean), 'the pictures went while the presentation could still be restored').toBe(true)

  await invoke(h.page, 'library:purgeDeleted', item.id)
  await expect.poll(() => onDisk().some(Boolean), { timeout: 10_000 }).toBe(false)
  const after = await snapshot()
  expect(after.media.some((a) => a.id === pictures.flyer || a.id === pictures.loop)).toBe(false)
  expect(existsSync(fileOf(pictures.lilies)), 'the church’s own picture went with the presentation').toBe(true)
  expect(after.media.find((a) => a.id === pictures.lilies)?.internal).toBeFalsy()
})
