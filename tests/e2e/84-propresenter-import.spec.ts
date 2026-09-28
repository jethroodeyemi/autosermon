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
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { AMAZING_GRACE, encodePresentation, writeBulkLibrary, writeWorkspace } from './propresenter-fixture'
import type { LibrarySnapshot, ProPresenterScan, ProPresenterSyncResult } from '../../src/shared/ipc'
import type { ProPresenterProgress, ServiceItem } from '../../src/shared/types'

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
  await expect(toggle('Bring in Songs')).toHaveAttribute('aria-checked', 'true')
  await expect(toggle('Bring in Announcements')).toHaveAttribute('aria-checked', 'true')
  await expect(toggle('Bring in Empty Library')).toBeDisabled()
  await expect(card('Libraries').getByText('4 presentations')).toBeVisible()
  await expect(card('Libraries').getByText('Empty', { exact: true })).toBeVisible()

  // Media starts unticked; a folder of nothing importable cannot be ticked.
  await expect(toggle('Copy Backgrounds into AutoSermon')).toHaveAttribute('aria-checked', 'false')
  await expect(toggle('Copy Import into AutoSermon')).toBeDisabled()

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
  await expect(h.page.getByText('1 file did not read as a presentation.')).toBeVisible()
  await expect(h.page.getByText(/^1 item came in with no slides/)).toBeVisible()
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
  await toggle('Bring in Songs').click()
  await toggle('Bring in Announcements').click()
  await card('Playlists').getByRole('button', { name: 'None' }).click()
  await toggle('Copy Backgrounds into AutoSermon').click()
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
  await toggle('Bring in Songs').click()
  await toggle('Bring in Announcements').click()
  await expect(h.page.getByText(/Playlists point at presentations\. With no library chosen/)).toBeVisible()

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
  await toggle('Bring in Bulk').click()
  await card('Playlists').getByRole('button', { name: 'None' }).click()
  await importButton().click()
  const stop = h.page.getByRole('button', { name: 'Stop', exact: true })
  await expect(stop).toBeVisible()
  await stop.click()
  await expect(h.page.getByText(/^Stopped after .*What it had already imported is in the library\./)).toBeVisible({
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
