/**
 * "+ Add content" import paths and Paste on the Presentation screen.
 *
 * Driven the way an operator does it: the menu, the file picker (answered by
 * the environment, since a native dialog cannot be clicked), the dialog that
 * asks where the files go, and the clipboard of the machine.
 * Each case checks what ended up in the library, not that a function ran.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Slide } from '../../src/shared/types'

let h: Harness
let scratch: string
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const FIXTURES = join(__dirname, '..', 'unit', 'fixtures')
const DECK = join(__dirname, 'fixtures', 'faith-sermon.pptx')

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const toasts = (): Locator => h.page.getByRole('status')

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-119i-'))
  h = await launch()
  await goTo(h.page, 'service')
})
test.afterAll(async () => {
  await h?.close()
  rmSync(scratch, { recursive: true, force: true })
})

/** Answers the next file picker with these paths (or cancels it when none). */
async function pick(paths: string[]): Promise<void> {
  await h.app.evaluate((_, p) => {
    if (p) process.env.AUTOSERMON_E2E_OPEN_PATHS = p
    else delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  }, paths.length ? JSON.stringify(paths) : '')
}

const textOf = (slide: Slide): string =>
  slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n').trim()

async function addContent(entry: string): Promise<void> {
  await h.page.getByRole('button', { name: /Add content/ }).first().click()
  await h.page.getByRole('menuitem', { name: entry, exact: true }).click()
}

/** Where the picked files go, asked once they are picked. */
const filesDialog = (): Locator => h.page.getByRole('dialog', { name: 'Import files' })
const deckDialog = (): Locator => h.page.getByRole('dialog', { name: 'Import PowerPoint' })
const importButton = (dlg: Locator): Locator => dlg.getByRole('button', { name: 'Import', exact: true })
const choice = (dlg: Locator, label: 'Library folder' | 'Playlist'): Locator => dlg.locator(`select[aria-label="${label}"]`)
/** The way a PowerPoint comes in, by its name. */
const deckAs = (name: string): Locator => deckDialog().getByRole('radio', { name: new RegExp(`^${name}`) })

const clipboard = (): Promise<string> => h.app.evaluate(({ clipboard: c }) => c.readText())
const setClipboard = (text: string): Promise<void> => h.app.evaluate(({ clipboard: c }, t) => c.writeText(t), text)

test.describe('paste', () => {
  let itemId: string
  const cards = (): Locator => h.page.locator('[data-slide-index]')
  const slideTexts = async (): Promise<string[]> =>
    ((await snapshot()).items.find((i) => i.id === itemId)?.slides ?? []).map(textOf)

  test.beforeAll(async () => {
    const made = await invoke<{ slides: Slide[] }>(h.page, 'doc:importText', 'alpha slide\n\nbeta slide\n\ngamma slide', null)
    expect(made.slides).toHaveLength(3)
    itemId = await h.page.evaluate(async (s) => {
      const store = (window as unknown as {
        __STORE__: {
          getState: () => {
            createItem: (p: unknown) => Promise<{ id: string }>
            addNewSlides: (id: string, slides: unknown[]) => Promise<void>
            setActiveItem: (id: string) => void
          }
        }
      }).__STORE__
      const item = await store.getState().createItem({ name: '119 Paste item', playlistId: null })
      await store.getState().addNewSlides(item.id, s)
      store.getState().setActiveItem(item.id)
      return item.id
    }, made.slides)
    await expect(cards()).toHaveCount(3)
  })

  test('Paste with nothing copied says so and adds nothing', async () => {
    await setClipboard('')
    await cards().first().click()
    await h.page.keyboard.press(`${MOD}+v`)
    await expect(toasts().filter({ hasText: 'Nothing to paste' }).last()).toBeVisible()
    expect(await slideTexts()).toHaveLength(3)
  })

  test('Copy then Paste duplicates the slide', async () => {
    await cards().nth(1).click()
    await h.page.keyboard.press(`${MOD}+c`)
    await expect(toasts().filter({ hasText: 'Slide copied' }).last()).toBeVisible()
    expect(await clipboard(), 'the slide\'s words were not put on the clipboard').toBe('beta slide')

    await h.page.keyboard.press(`${MOD}+v`)
    await expect(toasts().filter({ hasText: 'Pasted 1 slide' }).last()).toBeVisible()
    await expect.poll(slideTexts, { timeout: 6000 }).toHaveLength(4)
    expect((await slideTexts()).filter((t) => t === 'beta slide')).toHaveLength(2)
  })

  test('text copied somewhere else after a slide is what Paste inserts', async () => {
    await cards().first().click()
    await h.page.keyboard.press(`${MOD}+c`)
    await expect(toasts().filter({ hasText: 'Slide copied' }).last()).toBeVisible()

    // The operator copies a line from another window.
    await setClipboard('A line from the sermon notes')
    await cards().first().click()
    await h.page.keyboard.press(`${MOD}+v`)
    await expect(toasts().filter({ hasText: 'Pasted as a new slide' }).last()).toBeVisible()
    await expect
      .poll(async () => (await slideTexts()).includes('A line from the sermon notes'), { timeout: 6000 })
      .toBe(true)
    const texts = await slideTexts()
    expect(texts, 'the old copy was pasted instead of what is on the clipboard').toHaveLength(5)
    expect(texts.filter((t) => t === 'alpha slide'), 'the copied slide was pasted').toHaveLength(1)
  })

  test('the grid menu pastes text from the clipboard', async () => {
    await setClipboard('Pasted through the menu')
    // The grid's own menu, on empty space below the cards.
    const grid = h.page.locator('[data-tour="slides"]')
    const box = await grid.boundingBox()
    expect(box, 'the slide grid has no box').toBeTruthy()
    await grid.click({ button: 'right', position: { x: box!.width - 6, y: box!.height - 6 } })
    await h.page.getByRole('menuitem', { name: /Paste slide/ }).click()
    await expect
      .poll(async () => (await slideTexts()).includes('Pasted through the menu'), { timeout: 6000 })
      .toBe(true)
  })

  test('Copy slides on an item puts all its slides on the clipboard and Paste adds them', async () => {
    const before = (await slideTexts()).length
    await h.page.getByRole('button', { name: 'Presentation options' }).click()
    await h.page.getByRole('menuitem', { name: 'Copy slides' }).click()
    await expect(toasts().filter({ hasText: `${before} slides copied` }).last()).toBeVisible()
    expect((await clipboard()).split('\n\n')).toHaveLength(before)

    await cards().first().click()
    await h.page.keyboard.press(`${MOD}+v`)
    await expect(toasts().filter({ hasText: `Pasted ${before} slides` }).last()).toBeVisible()
    await expect.poll(async () => (await slideTexts()).length, { timeout: 6000 }).toBe(before * 2)
  })
})

test.describe('Import files…', () => {
  const lyrics = (dir: string, name: string, text: string): string => {
    mkdirSync(dir, { recursive: true })
    const file = join(dir, name)
    writeFileSync(file, text)
    return file
  }

  test('a lyrics file goes with the songs, as a song, in the playlist chosen', async () => {
    const file = lyrics(
      scratch,
      '119 Plain Lyrics.txt',
      'Amazing grace how sweet the sound\nThat saved a wretch like me\n\nI once was lost but now am found\nWas blind but now I see'
    )
    const before = await snapshot()
    const known = new Set(before.items.map((i) => i.id))
    const songs = before.folders.find((f) => f.name === 'Songs')!
    const playlist = before.playlists[0]
    await pick([file])

    await goTo(h.page, 'service')
    await addContent('Import files…')
    const ask = filesDialog()
    await expect(ask).toBeVisible()
    await expect(ask, 'the dialog does not say which file it is about').toContainText('119 Plain Lyrics.txt')
    await expect(ask.getByRole('radio'), 'a text file has no way to come in to choose').toHaveCount(0)
    await expect(ask.getByLabel('Item type'), 'it asks what type the file is').toHaveCount(0)
    await expect(choice(ask, 'Library folder'), 'lyrics were not offered the songs’ folder').toHaveValue(songs.id)
    await choice(ask, 'Playlist').selectOption(playlist.id)
    await importButton(ask).click()

    // Settled: the song is made, is a song, and is in the playlist.
    await expect
      .poll(
        async () => {
          const s = await snapshot()
          const m = s.items.find((i) => !known.has(i.id))
          return Boolean(m && m.kind === 'song' && m.folderId === songs.id && s.playlists.find((x) => x.id === playlist.id)?.itemIds.includes(m.id))
        },
        { timeout: 15_000 }
      )
      .toBe(true)
    await expect(toasts().filter({ hasText: 'Imported 1 presentation' }).first()).toBeVisible()
    await h.page.waitForTimeout(500)
    expect(await toasts().filter({ hasText: /^Imported/ }).count(), 'the import was announced twice').toBe(1)
    const after = await snapshot()
    const made = after.items.filter((i) => !known.has(i.id))
    expect(made).toHaveLength(1)
    expect(made[0].name).toBe('119 Plain Lyrics')
    expect(made[0].kind, 'a song file was filed as a presentation').toBe('song')
    expect(made[0].folderId).toBe(songs.id)
    expect(made[0].slides.length).toBeGreaterThan(0)
    expect(after.playlists.find((p) => p.id === playlist.id)!.itemIds).toContain(made[0].id)
    expect(await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { activeItemId: string } } }).__STORE__.getState().activeItemId)).toBe(
      made[0].id
    )
  })

  test('a text file that is no song goes in the folder picked and in no playlist', async () => {
    const file = lyrics(scratch, '119 Welcome Notes.txt', 'Welcome to church\n\nPlease find a seat')
    const before = await snapshot()
    const known = new Set(before.items.map((i) => i.id))
    await pick([file])
    await addContent('Import files…')
    const ask = filesDialog()
    const folder = before.folders.find((f) => f.name !== 'Songs')!.id
    await expect(choice(ask, 'Library folder'), 'a notice was offered the songs’ folder').not.toHaveValue(before.folders.find((f) => f.name === 'Songs')!.id)
    await choice(ask, 'Library folder').selectOption(folder)
    await choice(ask, 'Playlist').selectOption('')
    await importButton(ask).click()
    await expect
      .poll(async () => (await snapshot()).items.find((i) => !known.has(i.id))?.kind, { timeout: 15_000 })
      .toBe('presentation')
    const after = await snapshot()
    const made = after.items.find((i) => !known.has(i.id))!
    expect(made).toMatchObject({ name: '119 Welcome Notes', folderId: folder })
    expect(made.slides.map(textOf)).toEqual(['Welcome to church', 'Please find a seat'])
    expect(after.playlists.some((p) => p.itemIds.includes(made.id)), 'it was put in a playlist all the same').toBe(false)
  })

  test('the next import offers the folder and playlist chosen for the last one', async () => {
    const before = await snapshot()
    // A folder and a playlist that are not the defaults, as an operator's own sermon folder and next Sunday's order.
    const folder = before.folders.find((f) => f.name !== 'Songs') ?? before.folders[0]!
    const playlist = before.playlists[before.playlists.length - 1]!
    const ask = filesDialog()
    await pick([lyrics(scratch, '119 Remember One.txt', 'Remember me\nWhen this import is done')])
    await addContent('Import files…')
    await choice(ask, 'Library folder').selectOption(folder.id)
    await choice(ask, 'Playlist').selectOption(playlist.id)
    await importButton(ask).click()
    await expect(toasts().filter({ hasText: 'Imported 1 presentation' }).first()).toBeVisible({ timeout: 15_000 })

    // The next one is offered the same, and a PowerPoint the same playlist.
    await pick([lyrics(scratch, '119 Remember Two.txt', 'Not imported')])
    await addContent('Import files…')
    await expect(choice(ask, 'Library folder')).toHaveValue(folder.id)
    await expect(choice(ask, 'Playlist')).toHaveValue(playlist.id)
    await ask.getByRole('button', { name: 'Cancel' }).click()
    await expect(ask).toHaveCount(0)
    await pick([DECK])
    await addContent('Import PowerPoint…')
    await expect(choice(deckDialog(), 'Playlist')).toHaveValue(playlist.id)
    await expect(choice(deckDialog(), 'Library folder')).toHaveValue(folder.id)
    await deckDialog().getByRole('button', { name: 'Cancel' }).click()
  })

  test('several files filed with the songs are songs, short as they are', async () => {
    const one = lyrics(scratch, '119 Many One.txt', 'Holy holy holy\nLord God almighty')
    const two = lyrics(scratch, '119 Many Two.txt', 'Great is thy faithfulness\nO God my father')
    const before = await snapshot()
    const known = new Set(before.items.map((i) => i.id))
    await pick([one, two])

    await addContent('Import files…')
    await expect(filesDialog()).toContainText('2 files')
    // Four lines between them say little; their folder says it.
    await choice(filesDialog(), 'Library folder').selectOption(before.folders.find((f) => f.name === 'Songs')!.id)
    await importButton(filesDialog()).click()
    await expect
      .poll(async () => (await snapshot()).items.filter((i) => !known.has(i.id) && i.kind === 'song').map((i) => i.name).sort(), {
        timeout: 15_000
      })
      .toEqual(['119 Many One', '119 Many Two'])
  })

  test('a song’s parts are read from its labels', async () => {
    const file = lyrics(scratch, '119 Labelled.txt', '[Verse 1]\nLine one of the verse\nLine two of the verse\n\n[Chorus]\nSing it out')
    const known = new Set((await snapshot()).items.map((i) => i.id))
    await pick([file])
    await addContent('Import files…')
    await importButton(filesDialog()).click()
    await expect
      .poll(async () => (await snapshot()).items.find((i) => !known.has(i.id))?.kind, { timeout: 15_000 })
      .toBe('song')
    const made = (await snapshot()).items.find((i) => !known.has(i.id))!
    expect(made.slides.some((s) => s.group)).toBe(true)
  })

  test('cancelling the picker or the dialog imports nothing', async () => {
    const file = lyrics(scratch, '119 Never.txt', 'Never imported\nNot at all')
    const before = (await snapshot()).items.length

    // Nothing picked: there is nothing to ask about.
    await pick([])
    await addContent('Import files…')
    await h.page.waitForTimeout(500)
    await expect(h.page.getByRole('dialog')).toHaveCount(0)

    // Picked, then cancelled by its button and by Esc.
    await pick([file])
    await addContent('Import files…')
    await filesDialog().getByRole('button', { name: 'Cancel' }).click()
    await expect(filesDialog()).toHaveCount(0)
    await addContent('Import files…')
    await expect(filesDialog()).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(filesDialog()).toHaveCount(0)
    await h.page.waitForTimeout(500)
    expect((await snapshot()).items.length).toBe(before)
    expect(await toasts().filter({ hasText: /Cancelled|failed/i }).count(), 'cancelling raised an error').toBe(0)
  })

  test('a file that holds nothing readable says so', async () => {
    const file = lyrics(scratch, '119 Empty.txt', '')
    const before = (await snapshot()).items.length
    await pick([file])
    await addContent('Import files…')
    await importButton(filesDialog()).click()
    const why = toasts().filter({ hasText: '119 Empty.txt' })
    await expect(why.first()).toBeVisible({ timeout: 15_000 })
    await h.page.waitForTimeout(500)
    expect(await why.count(), 'the problem was reported twice').toBe(1)
    expect((await snapshot()).items.length).toBe(before)
  })
})

test.describe('Import PowerPoint…', () => {
  test('cancelling the picker imports nothing', async () => {
    const before = (await snapshot()).items.length
    await pick([])
    await addContent('Import PowerPoint…')
    await h.page.waitForTimeout(600)
    await expect(h.page.getByRole('dialog')).toHaveCount(0)
    expect((await snapshot()).items.length).toBe(before)
    expect(await toasts().filter({ hasText: /Cancelled|failed/i }).count()).toBe(0)
  })

  test('a deck comes in the way chosen, into the playlist chosen, and the way is offered again', async () => {
    const before = await snapshot()
    const known = new Set(before.items.map((i) => i.id))
    const playlist = before.playlists[0]
    await pick([DECK])
    try {
      await addContent('Import PowerPoint…')
      await expect(deckDialog()).toContainText('faith-sermon.pptx')
      await expect(deckDialog().getByRole('radio')).toHaveCount(3)
      await deckAs('Text only').click()
      await expect(deckAs('Text only')).toBeChecked()
      await choice(deckDialog(), 'Playlist').selectOption(playlist.id)
      await importButton(deckDialog()).click()
      await expect
        .poll(
          async () => {
            const s = await snapshot()
            const m = s.items.find((i) => !known.has(i.id))
            return Boolean(m && s.playlists.find((x) => x.id === playlist.id)?.itemIds.includes(m.id))
          },
          { timeout: 60_000 }
        )
        .toBe(true)
      const made = (await snapshot()).items.find((i) => !known.has(i.id))!
      expect(made.kind).toBe('presentation')
      expect(made.slides.map((s) => s.title)).toContain('Speak to the mountain')
      expect(made.slides.every((s) => s.layers.every((l) => l.kind === 'text')), 'Text only brought more than words').toBe(true)

      await addContent('Import PowerPoint…')
      await expect(deckAs('Text only'), 'the last choice was not remembered').toBeChecked()
      await deckDialog().getByRole('button', { name: 'Cancel' }).click()
    } finally {
      await pick([])
    }
  })

  test('a deck picked with a text file is asked about in one dialog', async () => {
    const text = join(scratch, '119 With a deck.txt')
    writeFileSync(text, 'A line beside the deck')
    await pick([DECK, text])
    try {
      await addContent('Import files…')
      await expect(filesDialog()).toContainText('2 files')
      await expect(filesDialog().getByRole('radio')).toHaveCount(3)
      await expect(filesDialog().getByLabel('Item type')).toHaveCount(0)
      await filesDialog().getByRole('button', { name: 'Cancel' }).click()
    } finally {
      await pick([])
    }
  })
})

test.describe('Import a service…', () => {
  test('cancelling the picker changes nothing and shows no error', async () => {
    const before = await snapshot()
    await pick([])
    await addContent('Import a service…')
    await h.page.waitForTimeout(600)
    const after = await snapshot()
    expect(after.playlists.length).toBe(before.playlists.length)
    expect(after.items.length).toBe(before.items.length)
    expect(await toasts().filter({ hasText: /Cancelled|could not/i }).count()).toBe(0)
  })

  test('a run sheet makes a playlist per service and opens the first', async () => {
    const before = await snapshot()
    const known = new Set(before.playlists.map((p) => p.id))
    await pick([join(FIXTURES, 'order-of-service.pdf'), join(FIXTURES, 'songs-first-service.pdf')])
    try {
      await addContent('Import a service…')
      await expect
        .poll(async () => (await snapshot()).playlists.filter((p) => !known.has(p.id)).length, { timeout: 30_000 })
        .toBeGreaterThanOrEqual(2)
      const made = (await snapshot()).playlists.filter((p) => !known.has(p.id))
      const names = made.map((p) => p.name).join('|')
      expect(names).toMatch(/1st Service/)
      expect(names).toMatch(/2nd Service/)
      const active = await h.page.evaluate(
        () => (window as unknown as { __STORE__: { getState: () => { activePlaylistId: string | null } } }).__STORE__.getState().activePlaylistId
      )
      expect(made.map((p) => p.id), 'the operator was not taken to a service that was read').toContain(active)
    } finally {
      await pick([])
    }
  })

  test('a file that is not a service is reported', async () => {
    const file = join(scratch, '119 not a service.txt')
    writeFileSync(file, '')
    await pick([file])
    try {
      await addContent('Import a service…')
      await expect(toasts().filter({ hasText: /119 not a service|service|read/i }).last()).toBeVisible({ timeout: 15_000 })
    } finally {
      await pick([])
    }
  })
})

test.describe('media picker', () => {
  /** The layer count the open slide editor currently shows, read from its own panel. */
  const layerCount = async (): Promise<number> => {
    const label = await h.page.locator('text=/^Layers \\(\\d+\\)$/i').first().textContent()
    return Number(/\((\d+)\)/.exec(label ?? '')?.[1] ?? 0)
  }

  test('every file an upload brings in becomes its own layer, not just the first', async () => {
    const made = await invoke<{ slides: Slide[] }>(h.page, 'doc:importText', '119 media slide', null)
    await h.page.evaluate(async (slides) => {
      const store = (window as unknown as {
        __STORE__: {
          getState: () => {
            createItem: (p: unknown) => Promise<{ id: string }>
            addNewSlides: (id: string, slides: unknown[]) => Promise<void>
            setOverlay: (p: unknown) => void
          }
        }
      }).__STORE__
      const item = await store.getState().createItem({ name: '119 Media item', playlistId: null })
      await store.getState().addNewSlides(item.id, slides)
      store.getState().setOverlay({ editorOpen: true, editorItemId: item.id, mediaModal: 'media' })
    }, made.slides)
    await h.page.waitForSelector('text=Slide editor')

    const upload = h.page.locator('button').filter({ hasText: 'Upload' }).first()
    await expect(upload).toBeVisible()
    const before = await layerCount()

    const files = ['red', 'green', 'blue'].map((tag) => {
      const file = join(scratch, `119 media ${tag}.png`)
      writeFileSync(file, `not really a png, just ${tag} and distinct`)
      return file
    })
    await pick(files)
    try {
      await upload.click()
      // All three uploads land as layers on the slide being edited; the old
      // code kept only the first and dropped the other two into the library.
      await expect.poll(layerCount, { timeout: 8000 }).toBe(before + files.length)
    } finally {
      await pick([])
      await h.page.evaluate(() =>
        (window as unknown as { __STORE__: { getState: () => { setOverlay: (p: unknown) => void } } }).__STORE__
          .getState()
          .setOverlay({ editorOpen: false, mediaModal: null })
      )
      await h.page.waitForTimeout(250)
    }
  })

  test('doc:openDialog without "several" only ever gives one path back', async () => {
    // The media picker asks for one file when picking a slide's background or
    // a layer's own file (MediaModal.tsx upload()); under E2E the environment
    // would otherwise hand back everything a spec staged, several-or-not.
    const files = ['one', 'two', 'three'].map((tag) => {
      const file = join(scratch, `119 single-pick ${tag}.png`)
      writeFileSync(file, `not really a png, just ${tag}`)
      return file
    })
    await pick(files)
    try {
      const single = await invoke<{ canceled: boolean; paths: string[] }>(
        h.page,
        'doc:openDialog',
        [{ name: 'Images', extensions: ['png'] }],
        false
      )
      expect(single.paths).toEqual([files[0]])

      const several = await invoke<{ canceled: boolean; paths: string[] }>(
        h.page,
        'doc:openDialog',
        [{ name: 'Images', extensions: ['png'] }],
        true
      )
      expect(several.paths).toEqual(files)
    } finally {
      await pick([])
    }
  })
})
