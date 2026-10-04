/**
 * "Add as slide" and every other "where does this go?" prompt.
 *
 * Spec 45 walks the happy path from the Bible tab. This one drives the dialog
 * itself with the operator's real habits: working in one item, filing the
 * last thing somewhere else, pressing Enter, backing out four different ways.
 * The bug it pins: the dialog could show "New item…" while quietly sending the
 * id of the item the operator had been working in, so a slide landed inside an
 * item the dialog never offered.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { ItemKind, Slide } from '../../src/shared/types'

let h: Harness
let slides: Slide[] = []
let folders: Array<{ id: string; name: string }> = []

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const dialog = (): Locator => h.page.getByRole('dialog', { name: 'Add as slide' })
const folderSelect = (): Locator => dialog().locator('select[aria-label="Library folder"]')
const itemSelect = (): Locator => dialog().locator('select[aria-label="Item"]')
const playlistSelect = (): Locator => dialog().locator('select[aria-label="Playlist"]')
const nameBox = (): Locator => dialog().locator('input[aria-label="New item name"]')

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  const out = await invoke<{ slides: Slide[] }>(h.page, 'doc:importText', '119 one slide', null)
  slides = out.slides
  expect(slides.length, 'could not build a slide to file').toBeGreaterThan(0)
  folders = (await snapshot()).folders.map((f) => ({ id: f.id, name: f.name }))
  expect(folders.length, 'the sample library needs two folders').toBeGreaterThan(1)
})
test.afterAll(async () => {
  await h?.close()
})

/** Makes an item through the store, as the + Add content menu does. */
async function makeItem(name: string, folderId: string, kind: ItemKind = 'presentation'): Promise<string> {
  return h.page.evaluate(
    async ([n, f, k]) => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { createItem: (p: unknown) => Promise<{ id: string }> } }
      }).__STORE__
      const item = await store.getState().createItem({ name: n, folderId: f, kind: k, playlistId: null })
      return item.id
    },
    [name, folderId, kind] as const
  )
}

const activate = (id: string): Promise<void> =>
  h.page.evaluate((i) => {
    ;(window as unknown as { __STORE__: { getState: () => { setActiveItem: (x: string) => void } } }).__STORE__
      .getState()
      .setActiveItem(i)
  }, id)

async function openDialog(label = '119 slide', kind?: ItemKind): Promise<void> {
  await h.page.evaluate(
    ([s, l, k]) => {
      ;(window as unknown as {
        __STORE__: { getState: () => { setOverlay: (p: unknown) => void } }
      }).__STORE__
        .getState()
        .setOverlay({ addSlideTo: { slides: s, label: l, ...(k ? { kind: k } : {}) } })
    },
    [slides, label, kind ?? null] as const
  )
  await expect(dialog()).toBeVisible()
}

const requested = (): Promise<boolean> =>
  h.page.evaluate(
    () => (window as unknown as { __STORE__: { getState: () => { addSlideTo: unknown } } }).__STORE__.getState().addSlideTo !== null
  )

const slidesIn = async (id: string): Promise<number> =>
  (await snapshot()).items.find((i) => i.id === id)?.slides.length ?? -1

test('it opens on the item being worked in and adds the slide to it', async () => {
  const work = await makeItem('119 Working item', folders[0].id)
  await activate(work)
  const before = await slidesIn(work)

  await openDialog()
  await expect(folderSelect()).toHaveValue(folders[0].id)
  await expect(itemSelect()).toHaveValue(work)
  await expect(nameBox(), 'the name box shows while an existing item is chosen').toHaveCount(0)

  await dialog().getByRole('button', { name: 'Add slide' }).click()
  await expect(dialog()).toHaveCount(0)
  await expect.poll(() => slidesIn(work), { timeout: 6000 }).toBe(before + 1)
  await expect(h.page.getByRole('status').filter({ hasText: '119 Working item' }).last()).toContainText('Slide added')
})

test('a remembered folder that does not hold the working item files into a new item, as shown', async () => {
  const other = folders.find((f) => f.id !== folders[0].id)!
  const work = await makeItem('119 Open item', folders[0].id)

  // File something into the other folder so the dialog remembers it.
  await openDialog('119 remembered')
  await folderSelect().selectOption(other.id)
  await nameBox().fill('119 Remembered here')
  await dialog().getByRole('button', { name: 'Add slide' }).click()
  await expect(dialog()).toHaveCount(0)
  await expect
    .poll(async () => (await snapshot()).items.some((i) => i.name === '119 Remembered here'), { timeout: 6000 })
    .toBe(true)

  // Back to working in the first folder's item; the dialog still remembers the other folder.
  await activate(work)
  const itemsBefore = (await snapshot()).items.length
  await openDialog('119 mismatch')
  await expect(folderSelect(), 'the dialog did not open on the remembered folder').toHaveValue(other.id)
  await expect(itemSelect(), 'the list offers "New item…" so that must be what is chosen').toHaveValue(' new')
  await expect(nameBox()).toHaveValue('119 mismatch')

  await dialog().getByRole('button', { name: 'Add slide' }).click()
  await expect(dialog()).toHaveCount(0)
  await expect
    .poll(async () => (await snapshot()).items.length, { timeout: 6000 })
    .toBe(itemsBefore + 1)

  const after = await snapshot()
  const made = after.items.find((i) => i.name === '119 mismatch')
  expect(made, 'no item was made with the name the dialog showed').toBeTruthy()
  expect(made!.folderId).toBe(other.id)
  expect(made!.slides.length).toBe(1)
  expect(
    after.items.find((i) => i.id === work)!.slides.length,
    'the slide also went into an item the dialog never offered'
  ).toBe(0)
})

test('changing the folder puts the item back to New item and lists only that folder', async () => {
  const [a, b] = folders
  const inA = await makeItem('119 In A', a.id)
  const inB = await makeItem('119 In B', b.id)
  await activate(inA)

  await openDialog()
  await folderSelect().selectOption(a.id)
  await itemSelect().selectOption(inA)
  await expect(itemSelect()).toHaveValue(inA)

  await folderSelect().selectOption(b.id)
  await expect(itemSelect(), 'the item from the old folder stayed picked').toHaveValue(' new')
  const options = await itemSelect().locator('option').allTextContents()
  expect(options.some((t) => t.startsWith('119 In B'))).toBe(true)
  expect(options.some((t) => t.startsWith('119 In A')), 'the old folder\'s item is still listed').toBe(false)
  await expect(nameBox()).toBeVisible()

  await itemSelect().selectOption(inB)
  await expect(nameBox(), 'the name box stays while an existing item is chosen').toHaveCount(0)
  await dialog().getByRole('button', { name: 'Cancel' }).click()
})

test('a scripture slide is offered presentations and scripture items, not songs', async () => {
  const folder = folders[0].id
  await makeItem('119 Kind song', folder, 'song')
  await makeItem('119 Kind scripture', folder, 'scripture')
  await makeItem('119 Kind deck', folder, 'presentation')

  await openDialog('119 verse', 'scripture')
  await folderSelect().selectOption(folder)
  const options = (await itemSelect().locator('option').allTextContents()).join('|')
  expect(options).toContain('119 Kind scripture')
  expect(options).toContain('119 Kind deck')
  expect(options, 'a song was offered as a place for a verse').not.toContain('119 Kind song')
  await dialog().getByRole('button', { name: 'Cancel' }).click()
})

test('Enter files the slide', async () => {
  const folder = folders[1].id
  await openDialog('119 enter')
  await folderSelect().selectOption(folder)
  await nameBox().fill('119 Entered item')
  await nameBox().press('Enter')
  await expect(dialog()).toHaveCount(0)
  await expect
    .poll(async () => (await snapshot()).items.find((i) => i.name === '119 Entered item')?.slides.length, {
      timeout: 6000
    })
    .toBe(1)
})

test('an empty name keeps Add slide off, and Enter does nothing', async () => {
  const before = (await snapshot()).items.length
  await openDialog('119 blank')
  await folderSelect().selectOption(folders[0].id)
  await itemSelect().selectOption(' new')
  await nameBox().fill('   ')
  await expect(dialog().getByRole('button', { name: 'Add slide' })).toBeDisabled()
  await nameBox().press('Enter')
  await expect(dialog(), 'Enter filed a slide with no name').toBeVisible()
  await h.page.waitForTimeout(400)
  expect((await snapshot()).items.length).toBe(before)
  await dialog().getByRole('button', { name: 'Cancel' }).click()
})

test('choosing a playlist for an existing item puts the item in that running order', async () => {
  const snap = await snapshot()
  const playlist = snap.playlists[0]
  const lonely = await makeItem('119 Not in a list', folders[0].id)
  expect(playlist.itemIds).not.toContain(lonely)
  await activate(lonely)

  await openDialog()
  await folderSelect().selectOption(folders[0].id)
  await itemSelect().selectOption(lonely)
  await playlistSelect().selectOption(playlist.id)
  await dialog().getByRole('button', { name: 'Add slide' }).click()
  await expect(dialog()).toHaveCount(0)
  await expect
    .poll(async () => (await snapshot()).playlists.find((p) => p.id === playlist.id)!.itemIds, { timeout: 6000 })
    .toContain(lonely)
  expect(await slidesIn(lonely)).toBe(1)
})

test.describe('leaving the dialog adds nothing', () => {
  const ways: Array<[string, () => Promise<void>]> = [
    ['Cancel', () => dialog().getByRole('button', { name: 'Cancel' }).click()],
    ['Escape', () => h.page.keyboard.press('Escape')],
    ['the close button', () => dialog().getByTitle('Close').click()],
    ['a click outside', () => h.page.mouse.click(5, 400)]
  ]
  for (const [name, leave] of ways) {
    test(name, async () => {
      const before = await snapshot()
      const total = before.items.reduce((n, i) => n + i.slides.length, 0)
      await openDialog('119 leave')
      await itemSelect().selectOption(' new')
      await nameBox().fill('119 never made')
      await leave()
      await expect(dialog()).toHaveCount(0)
      expect(await requested(), 'the request stayed open in the store').toBe(false)
      await h.page.waitForTimeout(300)
      const after = await snapshot()
      expect(after.items.length).toBe(before.items.length)
      expect(after.items.reduce((n, i) => n + i.slides.length, 0)).toBe(total)
      expect(after.items.some((i) => i.name === '119 never made')).toBe(false)
    })
  }
})

test('with no library folder it says so and cannot file anything', async () => {
  const saved = await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { folders: unknown[] }; setState: (p: unknown) => void }
    }).__STORE__
    const keep = store.getState().folders
    ;(window as unknown as { __kept: unknown }).__kept = keep
    store.setState({ folders: [] })
    return keep.length
  })
  expect(saved).toBeGreaterThan(0)
  try {
    await openDialog()
    await expect(dialog()).toContainText('No library folders yet')
    await expect(dialog().getByRole('button', { name: 'Add slide' })).toBeDisabled()
    await dialog().getByRole('button', { name: 'Cancel' }).click()
  } finally {
    await h.page.evaluate(() => {
      const w = window as unknown as { __kept: unknown; __STORE__: { setState: (p: unknown) => void } }
      w.__STORE__.setState({ folders: w.__kept })
    })
  }
})
