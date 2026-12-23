/**
 * Add content remembers where things were filed.
 *
 * The folder and playlist the operator chose came back as the defaults every
 * time: a second presentation for the same sermon, a third song for the same
 * Sunday, each needed both picked again, and a restart forgot the choice
 * altogether. Now the last choice is offered, kept in Settings, with a song's
 * folder apart from the rest. The playlist is offered only while the same
 * playlist is open: opening next Sunday's offers that one instead.
 */
import { expect, test, type Locator } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const placeDialog = (): Locator => h.page.getByRole('dialog').filter({ has: h.page.locator('select[aria-label="Library folder"]') })
const folderOf = (d: Locator): Locator => d.locator('select[aria-label="Library folder"]')
const playlistOf = (d: Locator): Locator => d.locator('select[aria-label="Playlist"]')

/** "+ Add content", then one of its entries. */
async function addContent(entry: 'New presentation' | 'Import text'): Promise<void> {
  await h.page.getByRole('button', { name: /Add content/ }).first().click()
  await h.page.getByRole('menuitem').filter({ hasText: new RegExp(`^${entry}`) }).first().click()
}

/** Lyrics, and what is plainly something else: the words say which (shared/lyrics.ts). */
const LYRICS = '[Verse 1]\nRemembered line\n\n[Chorus]\nSung once again'
const NOTICES = 'Offering: give online or at the back.\n\n1. Children go to the hall after the second song.\n\n2. Prayer meeting: Wednesday at 19:30 in the side room.\n\nTea and coffee: downstairs from 11:30.'

/** Import text, making a new presentation of these words. */
async function newText(words: string): Promise<Locator> {
  await addContent('Import text')
  const d = h.page.getByRole('dialog', { name: 'Import text' })
  await expect(d).toBeVisible()
  await d.getByLabel('Import into').selectOption('new')
  await d.getByLabel('Text to import').fill(words)
  return d
}

const openPlaylist = (id: string | null): Promise<void> =>
  h.page.evaluate((pid) => {
    const st = (window as unknown as { __STORE__: { getState: () => { setActivePlaylist: (x: string | null) => void } } }).__STORE__
    st.getState().setActivePlaylist(pid)
  }, id)

const onDisk = (): { folderId: string | null; songFolderId: string | null; playlistId: string | null; openPlaylistId: string | null } =>
  JSON.parse(readFileSync(join(h.userData, 'settings.json'), 'utf8')).ui?.addTo ?? {}

let folders: LibrarySnapshot['folders'] = []
let playlists: LibrarySnapshot['playlists'] = []

test.beforeAll(async () => {
  h = await launch()
  // Two folders and two playlists of this spec's own, so the choice is never the default.
  const now = Date.now()
  await invoke(h.page, 'library:saveFolder', { id: 'ac-songs', name: 'AC Songs', parentId: null })
  await invoke(h.page, 'library:saveFolder', { id: 'ac-sermons', name: 'AC Sermons', parentId: null })
  for (const [id, name] of [['ac-sunday', 'AC Sunday'], ['ac-next', 'AC Next Sunday']]) {
    await invoke(h.page, 'library:savePlaylist', { id, name, itemIds: [], separators: [], createdAt: now, updatedAt: now })
  }
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { refreshLibrary: () => Promise<void> } } }).__STORE__.getState().refreshLibrary())
  await goTo(h.page, 'service')
  const snap = await snapshot()
  const folder = (id: string): LibrarySnapshot['folders'][number] => snap.folders.find((f) => f.id === id)!
  const list = (id: string): LibrarySnapshot['playlists'][number] => snap.playlists.find((p) => p.id === id)!
  // [0] is whatever the library starts with; [1] songs, [2] sermons.
  folders = [snap.folders.find((f) => !f.id.startsWith('ac-'))!, folder('ac-songs'), folder('ac-sermons')]
  playlists = [list('ac-sunday'), list('ac-next')]
  expect(folders.every(Boolean) && playlists.every(Boolean), 'the folders and playlists were not made').toBe(true)
})
test.afterAll(async () => {
  await h?.close()
})

test('a new presentation is offered the folder and playlist chosen last time', async () => {
  await openPlaylist(playlists[0].id)
  const folder = folders[2]
  const list = playlists[1]

  await addContent('New presentation')
  let d = placeDialog()
  await expect(d).toBeVisible()
  await folderOf(d).selectOption(folder.id)
  await playlistOf(d).selectOption(list.id)
  await d.getByRole('button', { name: 'Continue' }).click()
  await expect(d).toBeHidden()

  await addContent('New presentation')
  d = placeDialog()
  await expect(folderOf(d)).toHaveValue(folder.id)
  await expect(playlistOf(d)).toHaveValue(list.id)
  await d.getByRole('button', { name: 'Cancel' }).click()
})

test('a song keeps its own folder, apart from a presentation’s', async () => {
  const songFolder = folders[1]
  let d = await newText(LYRICS)
  await d.getByLabel('Presentation name').fill('Remembered song')
  await d.getByLabel('Library folder').selectOption(songFolder.id)
  await d.getByLabel('Playlist').selectOption('')
  await d.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(d).toBeHidden()

  // A song: the song folder, and "Not in a playlist" as chosen.
  d = await newText(LYRICS)
  await expect(d.getByLabel('Library folder')).toHaveValue(songFolder.id)
  await expect(d.getByLabel('Playlist')).toHaveValue('')
  // The same window for notices: the folder chosen for presentations.
  await d.getByLabel('Text to import').fill(NOTICES)
  await expect(d.getByLabel('Library folder')).toHaveValue(folders[2].id)
  await d.getByRole('button', { name: 'Cancel' }).click()

  // A presentation: still the folder chosen for presentations.
  await addContent('New presentation')
  const place = placeDialog()
  await expect(folderOf(place)).toHaveValue(folders[2].id)
  await expect(playlistOf(place)).toHaveValue(' none')
  await place.getByRole('button', { name: 'Cancel' }).click()
})

test('opening another playlist offers that one instead', async () => {
  await openPlaylist(playlists[1].id)
  await addContent('New presentation')
  const d = placeDialog()
  await expect(playlistOf(d)).toHaveValue(playlists[1].id)
  // The folder is still the one chosen.
  await expect(folderOf(d)).toHaveValue(folders[2].id)
  await d.getByRole('button', { name: 'Cancel' }).click()
})

test('the choice survives a restart', async () => {
  // Choose again with a known playlist open, so the restart reopens the same one.
  await openPlaylist(playlists[0].id)
  await addContent('New presentation')
  let d = placeDialog()
  await folderOf(d).selectOption(folders[2].id)
  await playlistOf(d).selectOption(playlists[1].id)
  await d.getByRole('button', { name: 'Continue' }).click()
  await expect(d).toBeHidden()
  await expect.poll(() => onDisk().playlistId, { timeout: 10_000 }).toBe(playlists[1].id)
  const reopens = (): string | null => JSON.parse(readFileSync(join(h.userData, 'settings.json'), 'utf8')).ui?.lastOpen?.playlistId ?? null
  await expect.poll(reopens, { timeout: 10_000 }).toBe(playlists[0].id)

  await h.app.close()
  h = await launch({ userData: h.userData })
  await goTo(h.page, 'service')

  await addContent('New presentation')
  d = placeDialog()
  await expect(folderOf(d)).toHaveValue(folders[2].id)
  await expect(playlistOf(d)).toHaveValue(playlists[1].id)
  await d.getByRole('button', { name: 'Cancel' }).click()

  const song = await newText(LYRICS)
  await expect(song.getByLabel('Library folder')).toHaveValue(folders[1].id)
  await song.getByRole('button', { name: 'Cancel' }).click()
})

test('Import text offers the template and the place chosen last time, a song’s apart from the rest', async () => {
  const templates = await h.page.evaluate(
    () => (window as unknown as { __STORE__: { getState: () => { templates: Array<{ id: string; processing?: string }> } } }).__STORE__.getState().templates
  )
  const template = templates.find((t) => t.processing !== 'ai')
  expect(template, 'the library has no template to choose').toBeTruthy()
  // An item open, and the last text added to it, so the open item is what it would offer if it forgot.
  await h.page.evaluate(() => {
    const st = (window as unknown as { __STORE__: { getState: () => { items: Array<{ id: string }>; setActiveItem: (id: string) => void } } }).__STORE__.getState()
    if (st.items[0]) st.setActiveItem(st.items[0].id)
  })
  await invoke(h.page, 'settings:patch', { ui: { quickImport: { templates: {}, dest: 'active', kind: 'presentation' } } })

  await addContent('Import text')
  let d = h.page.getByRole('dialog', { name: 'Import text' })
  await expect(d).toBeVisible()
  await d.getByLabel('Text to import').fill('Remembered heading\n\nRemembered point')
  await d.getByLabel('Template').selectOption(template!.id)
  await d.getByLabel('Import into').selectOption('new')
  await d.getByLabel('Presentation name').fill('Remembered import')
  await d.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(d).toBeHidden()
  await expect.poll(() => JSON.parse(readFileSync(join(h.userData, 'settings.json'), 'utf8')).ui?.quickImport?.dest, { timeout: 10_000 }).toBe('new')

  await addContent('Import text')
  d = h.page.getByRole('dialog', { name: 'Import text' })
  await expect(d.getByLabel('Template')).toHaveValue(template!.id)
  await expect(d.getByLabel('Import into')).toHaveValue('new')
  // Lyrics have never had one chosen.
  await d.getByLabel('Text to import').fill(LYRICS)
  await expect(d.getByLabel('Template')).toHaveValue('')
  await d.getByRole('button', { name: 'Cancel' }).click()
})
