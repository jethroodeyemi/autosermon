/**
 * Duplicate in the library, and Clean up media, 24 Dec.
 *
 * "There should be duplicate option to duplicate the presentation, similar
 * duplicate should exist at folder level too": a presentation had none on its
 * right-click menu, and a folder none at all. A copy goes right after its
 * original, in the running order too when that is where it was made.
 *
 * Clean up media finds the files nothing uses and no list shows, as
 * ProPresenter's does, and moves them to the Recycle Bin together. And Delete
 * asks the same question everywhere media is listed: the cue, or the file too.
 */
import { expect, test, type Locator } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { card, openPage, toast } from './settings-kit'
import { makeId, textSlide } from '../../src/shared/defaults'
import type { AppTimer, Folder, Macro, MediaAsset, Playlist, PlaylistFolder, ServiceItem } from '../../src/shared/types'

let h: Harness
let files = ''
/** Everything this spec writes carries this prefix. */
const P = '188'
const TO_BIN = /^Move to (Recycle Bin|Trash)$/
const BIN = /(Recycle Bin|Trash)/

const now = Date.now()
const item = (name: string, folderId: string, slides = [textSlide(`${name} one`), textSlide(`${name} two`)]): ServiceItem => ({
  id: `${P}-${name.toLowerCase()}`,
  kind: 'presentation',
  name: `${P} ${name}`,
  color: '#3b82f6',
  slides,
  arrangement: null,
  folderId,
  themeId: null,
  tags: [],
  createdAt: now,
  updatedAt: now
})
const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id: `${P}-${id}`, name: `${P} ${name}`, parentId }) as Folder

/** One pixel of a colour of its own, so every file has contents, and an id, of its own. */
const png = (r: number, g: number, b: number): Buffer => {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(body))
    return Buffer.concat([head, body, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from([0, r, g, b]))),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** A second of silence, as a WAV of a length of its own. */
const wav = (samples: number): Buffer => {
  const data = Buffer.alloc(samples * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(8000, 24)
  head.writeUInt32LE(16000, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

const add = async (name: string, bytes: Buffer, forSlides = false): Promise<MediaAsset> => {
  const file = join(files, name)
  writeFileSync(file, bytes)
  const [asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file], ...(forSlides ? [{ forSlides: true }] : []))
  return asset!
}

const items = (): Promise<ServiceItem[]> => storeState<ServiceItem[]>(h.page, 'items')
const named = async (name: string): Promise<ServiceItem | undefined> => (await items()).find((i) => i.name === name)
const playlist = async (id: string): Promise<Playlist | undefined> =>
  (await invoke<{ playlists: Playlist[] }>(h.page, 'library:snapshot')).playlists.find((p) => p.id === id)
/** Every file, the ones kept for slides included: media:list is only what a person browses. */
const media = async (): Promise<MediaAsset[]> => (await invoke<{ media: MediaAsset[] }>(h.page, 'library:snapshot')).media
const menu = (name: string): Locator => h.page.getByRole('menuitem', { name, exact: true })
const sidebar = (): Locator => h.page.locator('[data-panel="sidebar"]:visible')
const row = (id: string): Locator => sidebar().locator(`[data-lib-item="${id}"]`)
const openFolder = (id: string): Promise<void> => sidebar().locator(`[data-library-folder="${P}-${id}"]`).click()
const openPlaylist = (id: string): Promise<void> => sidebar().locator(`[data-playlist-row="${P}-${id}"]`).click()

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  files = mkdtempSync(join(tmpdir(), 'autosermon-e2e-188-'))
  await invoke(h.page, 'library:saveFolder', folder('year', 'Last year'))
  await invoke(h.page, 'library:saveFolder', folder('easter', 'Easter', `${P}-year`))
  for (const [name, home] of [
    ['Welcome', 'year'],
    ['Notices', 'year'],
    ['Closing', 'year'],
    ['Sunrise', 'easter']
  ] as const) await invoke(h.page, 'library:saveItem', item(name, `${P}-${home}`))
  await invoke(h.page, 'library:savePlaylistFolder', { id: `${P}-services`, name: `${P} Services`, parentId: null } satisfies PlaylistFolder)
  await invoke(h.page, 'library:savePlaylist', {
    id: `${P}-sunday`,
    name: `${P} Sunday`,
    itemIds: [`${P}-welcome`, `${P}-notices`, `${P}-welcome`, `${P}-closing`],
    folderId: `${P}-services`,
    createdAt: now,
    updatedAt: now
  } as Playlist)
  await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

/* --------------------------------------------------------- duplicate */

test('Duplicate on a presentation puts a copy of it right after it in its folder', async () => {
  await openFolder('year')
  await row(`${P}-notices`).click({ button: 'right' })
  await menu('Duplicate').click()
  await expect(toast(h.page, `Duplicated “${P} Notices”.`)).toBeVisible()
  await expect.poll(() => named(`${P} Notices copy`).then(Boolean)).toBe(true)

  const copy = (await named(`${P} Notices copy`))!
  const original = (await named(`${P} Notices`))!
  expect(copy.folderId).toBe(original.folderId)
  expect(copy.slides).toHaveLength(2)
  expect(copy.slides.map((s) => s.id), 'the copy shares its slides with the original').not.toEqual(original.slides.map((s) => s.id))
  const order = (await items()).map((i) => i.id)
  expect(order.indexOf(copy.id), 'the copy is not beside its original').toBe(order.indexOf(original.id) + 1)
  await expect(row(copy.id)).toBeVisible()

  // Again is a second copy, by a name of its own; and a copy of a copy counts on.
  await row(`${P}-notices`).click({ button: 'right' })
  await menu('Duplicate').click()
  await expect.poll(() => named(`${P} Notices copy 2`).then(Boolean)).toBe(true)
  await row(copy.id).click({ button: 'right' })
  await menu('Duplicate').click()
  await expect.poll(() => named(`${P} Notices copy 3`).then(Boolean)).toBe(true)
})

test('in a running order the copy goes after the entry it was made from, and nowhere else', async () => {
  // Its folder is open already.
  await openPlaylist('sunday')
  // Welcome is in it twice: the second is the one right-clicked.
  await expect(row(`${P}-welcome`)).toHaveCount(2)
  await row(`${P}-welcome`).nth(1).click({ button: 'right' })
  await menu('Duplicate').click()
  await expect.poll(() => named(`${P} Welcome copy`).then(Boolean)).toBe(true)
  const copy = (await named(`${P} Welcome copy`))!
  await expect
    .poll(async () => (await playlist(`${P}-sunday`))?.itemIds)
    .toEqual([`${P}-welcome`, `${P}-notices`, `${P}-welcome`, copy.id, `${P}-closing`])
})

test('several picked are copied together, each after its own', async () => {
  await row(`${P}-notices`).click()
  await row(`${P}-closing`).click({ modifiers: ['ControlOrMeta'] })
  await row(`${P}-closing`).click({ button: 'right' })
  await menu('Duplicate 2 presentations').click()
  await expect(toast(h.page, 'Duplicated 2 presentations.')).toBeVisible()
  await expect.poll(() => named(`${P} Closing copy`).then(Boolean)).toBe(true)
  const welcome = (await named(`${P} Welcome copy`))!.id
  const notices = (await named(`${P} Notices copy 4`))!.id
  const closing = (await named(`${P} Closing copy`))!.id
  await expect
    .poll(async () => (await playlist(`${P}-sunday`))?.itemIds)
    .toEqual([`${P}-welcome`, `${P}-notices`, notices, `${P}-welcome`, welcome, `${P}-closing`, closing])
})

test('Duplicate on a folder copies the folders and presentations in it', async () => {
  const before = await items()
  await sidebar().locator(`[data-library-folder="${P}-year"]`).click({ button: 'right' })
  await menu('Duplicate').click()
  await expect(toast(h.page, `Duplicated “${P} Last year”.`)).toBeVisible()
  const folders = async (): Promise<Folder[]> => (await invoke<{ folders: Folder[] }>(h.page, 'library:snapshot')).folders
  await expect.poll(async () => (await folders()).some((f) => f.name === `${P} Last year copy`)).toBe(true)
  const top = (await folders()).find((f) => f.name === `${P} Last year copy`)!
  const inner = (await folders()).find((f) => f.parentId === top.id)!
  expect(top.parentId).toBeNull()
  expect(inner.name, 'a folder inside it keeps its name').toBe(`${P} Easter`)

  const inFolder = (list: ServiceItem[], id: string): string[] => list.filter((i) => i.folderId === id).map((i) => i.name)
  await expect.poll(async () => inFolder(await items(), top.id)).toEqual(inFolder(before, `${P}-year`))
  const after = await items()
  expect(inFolder(after, inner.id)).toEqual([`${P} Sunrise`])
  // The original and what is in it are as they were.
  for (const was of before) expect(after.find((i) => i.id === was.id), was.name).toEqual(was)
  await expect(sidebar().locator(`[data-library-folder="${top.id}"]`)).toBeVisible()
})

test('Duplicate on a playlist folder copies its playlists, of the same presentations', async () => {
  const count = (await items()).length
  await sidebar().locator(`[data-playlist-folder-row="${P}-services"]`).click({ button: 'right' })
  await menu('Duplicate').click()
  await expect(toast(h.page, `Duplicated “${P} Services”.`)).toBeVisible()
  const all = (): Promise<{ playlists: Playlist[]; playlistFolders: PlaylistFolder[] }> => invoke(h.page, 'library:snapshot')
  await expect.poll(async () => (await all()).playlistFolders.some((f) => f.name === `${P} Services copy`)).toBe(true)
  const made = (await all()).playlistFolders.find((f) => f.name === `${P} Services copy`)!
  const inside = (await all()).playlists.filter((p) => p.folderId === made.id)
  expect(inside.map((p) => p.name)).toEqual([`${P} Sunday`])
  expect(inside[0]!.itemIds).toEqual((await playlist(`${P}-sunday`))!.itemIds)
  expect((await items()).length, 'the presentations were copied too').toBe(count)
})

/* ------------------------------------------------------- what is used */

test('the Audio tab asks as the media dock does, and names the macro that plays a track', async () => {
  const song = await add(`${P} opener.wav`, wav(4000))
  const spare = await add(`${P} spare.wav`, wav(4400))
  await invoke(h.page, 'macros:save', {
    id: `${P}-macro`,
    name: `${P} Start`,
    color: '#22c55e',
    icon: 'play',
    actions: [{ id: `${P}-act`, kind: 'audio', assetId: song.id }]
  } as Macro)
  const rail = h.page.locator('[data-right-rail]:visible')
  await rail.locator('[role="tab"]', { hasText: 'Audio' }).click()
  const track = (a: MediaAsset): Locator => rail.locator(`[data-audio-track="${a.id}"]`)
  await expect(track(song)).toBeVisible()

  await track(song).click({ button: 'right' })
  await menu('Delete').click()
  const ask = h.page.getByRole('dialog', { name: `Delete “${P} opener.wav”?` })
  await expect(ask).toContainText(`Used in macro “${P} Start”`)
  await ask.getByRole('button', { name: 'Delete cue', exact: true }).click()
  await expect(track(song)).toHaveCount(0)
  const kept = (await media()).find((a) => a.id === song.id)
  expect(kept?.internal, 'the macro lost its track').toBe(true)
  const folderOf = (await invoke<{ paths: { media: string } }>(h.page, 'app:info')).paths.media
  expect(existsSync(join(folderOf, kept!.file))).toBe(true)

  // One nothing plays has only the bin, and nothing to say.
  await track(spare).click({ button: 'right' })
  await menu('Delete').click()
  const only = h.page.getByRole('dialog', { name: `Delete “${P} spare.wav”?` })
  await expect(only).not.toContainText('Used in')
  await expect(only.getByRole('button', { name: /^Delete cue/ })).toHaveCount(0)
  await only.getByRole('button', { name: TO_BIN }).click()
  await expect(track(spare)).toHaveCount(0)
  expect(existsSync(join(h.userData, 'bin', `${P} spare.wav`))).toBe(true)
})

test('the media window asks it too, and names a timer', async () => {
  const pic = await add(`${P} at zero.png`, png(10, 200, 30))
  const [timer] = (await invoke<{ timers: AppTimer[] }>(h.page, 'library:snapshot')).timers
  await invoke(h.page, 'timers:save', {
    ...timer!,
    cues: [{ id: `${P}-cue`, at: 0, action: { kind: 'media', assetId: pic.id } }]
  } as AppTimer)
  await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ mediaModal: 'library' }))
  const window_ = h.page.getByRole('dialog').first()
  await window_.locator(`[title^="${pic.name}"]`).click()
  await window_.getByRole('button', { name: 'Delete', exact: true }).click()
  const ask = h.page.getByRole('dialog', { name: `Delete “${pic.name}”?` })
  await expect(ask).toContainText(`Used in timer “${timer!.name}”`)
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(ask).toHaveCount(0)
  expect((await media()).find((a) => a.id === pic.id)?.internal, 'Cancel deleted something').not.toBe(true)
  await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ mediaModal: null }))
})

/* ----------------------------------------------------------- clean up */

test('Clean up media lists what nothing uses, and moves what is ticked to the bin in one folder', async () => {
  // Two left over, and one a slide shows: kept for slides, none of them in the dock.
  const left = await add(`${P} left over.png`, png(200, 10, 30), true)
  const also = await add(`${P} also left.png`, png(200, 10, 60), true)
  const shown = await add(`${P} on a slide.png`, png(200, 10, 90), true)
  const docked = await add(`${P} in the dock.png`, png(200, 10, 120))
  const slide = { ...textSlide('A picture behind'), background: { type: 'image' as const, value: '', assetId: shown.id } }
  await invoke(h.page, 'library:saveItem', { ...item('Pictured', `${P}-year`, [slide]), id: makeId() })

  await openPage(h, 'version')
  const count = (await media()).length
  await expect(card(h.page, 'Storage')).toContainText(`${count} files`)
  await h.page.getByRole('button', { name: 'Find unused media' }).click()
  const dialog = h.page.getByRole('dialog', { name: 'Clean up media' })
  const listed = (a: MediaAsset): Locator => dialog.locator(`[data-unused="${a.id}"]`)
  await expect(listed(left)).toBeVisible()
  await expect(listed(also)).toBeVisible()
  await expect(listed(shown), 'a picture a slide shows').toHaveCount(0)
  await expect(listed(docked), 'one in the dock, where it can be deleted').toHaveCount(0)
  await expect(dialog.locator('[data-unused]')).toHaveCount(2)

  // Unticked, one stays.
  await listed(also).getByRole('checkbox').uncheck()
  await expect(dialog).toContainText('1 of 2 selected')
  await dialog.getByRole('button', { name: TO_BIN }).click()
  await expect(dialog).toHaveCount(0)
  await expect(toast(h.page, /1 file \(\d+ B\) moved to the (Recycle Bin|Trash)\./)).toBeVisible()
  const ids = (await media()).map((a) => a.id)
  expect(ids).not.toContain(left.id)
  expect(ids).toEqual(expect.arrayContaining([also.id, shown.id, docked.id]))
  const bin = join(h.userData, 'bin')
  const together = readdirSync(bin).find((name) => name.startsWith('AutoSermon unused media '))
  expect(together, 'they did not go together').toBeTruthy()
  expect(readdirSync(join(bin, together!))).toEqual([left.name])
  await expect(card(h.page, 'Storage')).toContainText(`${count - 1} files`)

  // The other next, and then there is nothing left.
  await h.page.getByRole('button', { name: 'Find unused media' }).click()
  await dialog.getByRole('button', { name: TO_BIN }).click()
  await expect(dialog).toHaveCount(0)
  await h.page.getByRole('button', { name: 'Find unused media' }).click()
  await expect(dialog).toContainText('No unused files')
  await expect(dialog.getByRole('button', { name: BIN })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toHaveCount(0)
})
