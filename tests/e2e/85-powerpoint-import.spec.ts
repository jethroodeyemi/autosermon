/**
 * A PowerPoint deck, imported into the library.
 *
 * On 27 Sep the sermon and the welcome both had presentations and the app had
 * no way to take them in. The fixture is a five-slide sermon PowerPoint wrote:
 * a title, a slide with speaker notes, a hidden backup slide, and two more.
 *
 * It comes in one of three ways: Images, where PowerPoint draws each slide;
 * Editable slides, built from the file; and Text only. Driven both ways a
 * church PC can meet it, with PowerPoint installed and without.
 */
import { test, expect, type Locator } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { PowerPointImport } from '../../src/shared/import-files'
import type { ServiceItem, Slide } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { goTo, invoke, launch, type Harness } from './helpers'

/** The picture PowerPoint drew for a slide: its image layer. */
const pictureOf = (slide: { layers: Array<{ kind: string }> }): string =>
  (slide.layers.find((l) => l.kind === 'image') as { assetId?: string } | undefined)?.assetId ?? ''

const DECK = join(__dirname, 'fixtures', 'faith-sermon.pptx')

const hasPowerPoint = (): boolean => {
  if (process.platform !== 'win32') return false
  try {
    execFileSync('reg', ['query', 'HKCR\\PowerPoint.Application'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** The fixture imported `as` one of the three ways; Images when it is left out. */
const importDeck = async (h: Harness, as?: PowerPointImport): Promise<ServiceItem> => {
  const result = await invoke<{ ok: boolean; created: { items: string[] }; error?: string }>(
    h.page,
    'doc:import',
    [DECK],
    ...(as ? [{ powerPoint: as }] : [])
  )
  expect(result.error ?? null).toBeNull()
  expect(result.created.items).toHaveLength(1)
  const snapshot = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const item = snapshot.items.find((i) => i.id === result.created.items[0])
  expect(item).toBeTruthy()
  return item as ServiceItem
}

const shownSlides = (item: ServiceItem): string[] => item.slides.map((s: Slide) => s.title ?? '')

/** The words a slide shows, box by box. */
const wordsOf = (slide: Slide): string => slide.layers.flatMap((l) => (l.kind === 'text' ? [l.text] : [])).join('\n')

/** Opens + Add content → Import PowerPoint… with the fixture as the file picked. */
const openImport = async (h: Harness): Promise<Locator> => {
  await h.app.evaluate((_, paths) => {
    process.env.AUTOSERMON_E2E_OPEN_PATHS = paths
  }, JSON.stringify([DECK]))
  await goTo(h.page, 'service')
  await h.page.getByRole('button', { name: /Add content/ }).first().click()
  await h.page.getByRole('menuitem', { name: 'Import PowerPoint…' }).click()
  const dlg = h.page.getByRole('dialog', { name: 'Import PowerPoint' })
  await expect(dlg).toBeVisible()
  return dlg
}

const noPick = (h: Harness): Promise<void> =>
  h.app.evaluate(() => {
    delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  })

test.describe('without PowerPoint', () => {
  let h: Harness
  test.beforeAll(async () => {
    h = await launch({ env: { AUTOSERMON_NO_POWERPOINT: '1' } })
  })
  test.afterAll(async () => h?.close())

  test('builds each slide from the file, and gives it its words as notes', async () => {
    const item = await importDeck(h)
    expect(item.kind).toBe('presentation')
    expect(item.name).toBe('faith-sermon')
    // The hidden backup slide is left out, as a slide show leaves it out.
    expect(shownSlides(item)).toEqual([
      'Faith That Moves Mountains',
      'Have faith in God',
      'Speak to the mountain',
      'Believe that you receive'
    ])
    const speak = item.slides[2]!
    expect(speak.kind).toBe('text')
    expect(wordsOf(speak)).toContain('Whosoever shall say unto this mountain')
    expect(speak.notes).toContain('Be thou removed')
    // The speaker's notes follow the slide's own words.
    expect(item.slides[1]!.notes).toBe(
      'Have faith in God\nJesus spoke to the fig tree\nThe disciples saw it withered away from the roots\n\n' +
        'Tell the story of the fig tree before reading verse 22.'
    )
  })

  test('Text only keeps the words and the speaker’s notes, in the default theme', async () => {
    const item = await importDeck(h, 'text')
    expect(shownSlides(item)).toEqual([
      'Faith That Moves Mountains',
      'Have faith in God',
      'Speak to the mountain',
      'Believe that you receive'
    ])
    for (const slide of item.slides) {
      expect(slide.kind).toBe('text')
      expect(slide.layers.every((l) => l.kind === 'text'), 'a text import brought a picture or a shape').toBe(true)
    }
    expect(wordsOf(item.slides[2]!)).toContain('Whosoever shall say unto this mountain')
    expect(item.slides[1]!.notes).toContain('Tell the story of the fig tree before reading verse 22.')
  })

  test('the dialog says Images needs PowerPoint, and starts on Editable slides', async () => {
    const dlg = await openImport(h)
    try {
      const images = dlg.getByRole('radio', { name: /^Images/ })
      await expect(images).toBeDisabled()
      await expect(dlg.getByText('Requires PowerPoint on this computer')).toBeVisible()
      await expect(dlg.getByRole('radio', { name: /^Editable slides/ })).toBeChecked()
      await expect(dlg.getByRole('radio', { name: /^Text only/ })).toBeEnabled()
      await dlg.getByRole('button', { name: 'Cancel' }).click()
      await expect(dlg).toHaveCount(0)
    } finally {
      await noPick(h)
    }
  })

  test('+ Add content → Import PowerPoint… files the deck in the folder chosen', async () => {
    /*
     * The folder asked for was ignored: items were filed before the library had
     * loaded them, and updateItem skips an item it has not loaded, so every
     * import stayed in its default folder while its pictures showed up in Media.
     */
    const before = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const songs = before.folders.find((f) => f.name === 'Songs')!
    const known = new Set(before.items.map((i) => i.id))
    const dlg = await openImport(h)
    try {
      await dlg.getByLabel('Library folder').selectOption(songs.id)
      await dlg.getByRole('button', { name: 'Import', exact: true }).click()

      await expect
        .poll(async () => (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => !known.has(i.id))?.folderId, {
          message: 'the imported deck was not filed in the folder chosen',
          timeout: 30_000
        })
        .toBe(songs.id)
    } finally {
      await noPick(h)
    }
  })
})

test.describe('with PowerPoint', () => {
  test.skip(!hasPowerPoint(), 'PowerPoint is not installed on this machine')
  let h: Harness
  test.beforeAll(async () => {
    h = await launch()
  })
  test.afterAll(async () => h?.close())

  test('has PowerPoint draw each slide, and keeps the pictures out of the media library', async () => {
    test.setTimeout(180_000)
    const item = await importDeck(h)
    expect(shownSlides(item)).toHaveLength(4)
    for (const slide of item.slides) {
      expect(slide.kind).toBe('image')
      // The drawn slide is a picture layer filling the slide, not its background.
      expect(slide.background.type).toBe('solid')
      expect(slide.layers).toHaveLength(1)
      expect(slide.layers[0]).toMatchObject({ kind: 'image', rect: { x: 0, y: 0, w: 1920, h: 1080 } })
      expect(pictureOf(slide)).toBeTruthy()
    }
    expect(item.slides[3]!.notes).toContain('believe that ye receive them')

    /*
     * The pictures are the slides' own. They were filed on a
     * "PowerPoint/<deck>" shelf in the media dock, where forty slides a deck
     * buried the backgrounds a church keeps there.
     */
    const snapshot = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    expect(snapshot.mediaFolders.map((f) => f.name)).not.toContain('PowerPoint')
    expect(snapshot.mediaFolders.map((f) => f.name)).not.toContain('faith-sermon')
    const ids = item.slides.map(pictureOf)
    const kept = ids.map((id) => snapshot.media.find((a) => a.id === id))
    expect(kept.every((a) => a?.internal === true), 'a slide picture is not kept as the slide’s own').toBe(true)
    expect(kept[0]).toMatchObject({ width: 1920, height: 1080 })

    const listed = await invoke<Array<{ id: string }>>(h.page, 'media:list')
    expect(listed.filter((a) => ids.includes(a.id)), 'media:list offers the slide pictures').toEqual([])
    await goTo(h.page, 'service')
    for (const id of ids) await expect(h.page.locator(`[data-media-dock] [data-asset-id="${id}"]`)).toHaveCount(0)
    await expect(h.page.locator('[data-media-dock] [class*="shelf"]', { hasText: 'PowerPoint' })).toHaveCount(0)
  })

  test('Editable slides are built from the file even here, with nothing drawn by PowerPoint', async () => {
    const item = await importDeck(h, 'slides')
    expect(shownSlides(item)).toHaveLength(4)
    for (const slide of item.slides) {
      expect(slide.kind).toBe('text')
      expect(wordsOf(slide)).toContain(slide.title ?? 'no title')
    }
    // One deck by this name is enough for the tests after this one.
    await invoke(h.page, 'library:deleteItem', item.id)
    await invoke(h.page, 'library:purgeDeleted', item.id)
  })

  test('shows the notes under the canvas in the slide editor, and keeps what is typed there', async () => {
    const { page } = h
    await goTo(page, 'service')
    const snapshot = await invoke<LibrarySnapshot>(page, 'library:snapshot')
    const item = snapshot.items.find((i) => i.name === 'faith-sermon')!
    await page.evaluate(
      ([id]) =>
        (window as unknown as { __STORE__: { getState: () => { openEditor: (i: string, s: number) => void } } }).__STORE__
          .getState()
          .openEditor(id as string, 2),
      [item.id]
    )
    const notes = page.getByRole('textbox', { name: 'Slide notes' })
    await expect(notes).toHaveValue(/Speak to the mountain/)
    await notes.press('End')
    await notes.pressSequentially(' Point to Mark 11:23.')
    await page.keyboard.press('ControlOrMeta+S')
    await expect
      .poll(async () => {
        const after = await invoke<LibrarySnapshot>(page, 'library:snapshot')
        return after.items.find((i) => i.id === item.id)?.slides[2]?.notes ?? ''
      })
      .toContain('Point to Mark 11:23.')
  })

  test('paints the slides from those pictures, in the deck and on the output', async () => {
    test.setTimeout(90_000)
    const { page } = h
    const snapshot = await invoke<LibrarySnapshot>(page, 'library:snapshot')
    const item = snapshot.items.find((i) => i.name === 'faith-sermon')!
    const picture = snapshot.media.find((a) => a.id === pictureOf(item.slides[0]!))!
    const url = `asset://media/${encodeURIComponent(picture.file)}`

    /** Whether a page paints this picture, as a picture or an element's background, and it loads there. */
    const paints = (target: typeof page, scope: string) =>
      target.evaluate(
        async ([sel, want]) => {
          const root = document.querySelector(sel)
          if (!root) return 'no root'
          const hit = [root, ...Array.from(root.querySelectorAll('*'))].find(
            (el) => getComputedStyle(el).backgroundImage.includes(want) || (el instanceof HTMLImageElement && el.src.includes(want))
          )
          if (!hit) return 'not painted'
          const loaded = await new Promise<number>((resolve) => {
            const img = new Image()
            img.onload = () => resolve(img.naturalWidth)
            img.onerror = () => resolve(0)
            img.src = want
          })
          return loaded === 1920 ? 'painted' : `did not load (${loaded})`
        },
        [scope, url] as const
      )

    // The deck's own thumbnail, once the editor the notes were typed in is closed.
    await page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__
        .getState()
        .closeOverlays()
    )
    await expect(page.locator('[data-screen-label="Slide editor"]')).toHaveCount(0)
    await goTo(page, 'service')
    await page.evaluate(
      (id) =>
        (window as unknown as { __STORE__: { getState: () => { setActiveItem: (i: string) => void } } }).__STORE__
          .getState()
          .setActiveItem(id),
      item.id
    )
    await expect.poll(() => paints(page, '[data-slide-index="0"]'), { timeout: 15_000 }).toBe('painted')

    // The output.
    await invoke(page, 'program:setDisplay', null)
    await invoke(page, 'program:setLive', true)
    await invoke(page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
    let output: typeof page | undefined
    await expect
      .poll(() => (output = h.app.windows().find((w) => w.url().includes('projection.html'))) !== undefined, {
        timeout: 20_000
      })
      .toBe(true)
    await expect.poll(() => paints(output!, '[data-program-content]'), { timeout: 15_000 }).toBe('painted')
    await invoke(page, 'program:clear')
    await invoke(page, 'program:setLive', false)
  })

  test('takes its pictures with it once it is deleted for good, not while it can be restored', async () => {
    const { page } = h
    const snapshot = await invoke<LibrarySnapshot>(page, 'library:snapshot')
    const item = snapshot.items.find((i) => i.name === 'faith-sermon')!
    const files = item.slides.map((s) => snapshot.media.find((a) => a.id === pictureOf(s))!.file)
    const info = await invoke<{ paths: { media: string } }>(page, 'app:info')
    const onDisk = (): boolean[] => files.map((f) => existsSync(join(info.paths.media, f)))
    expect(onDisk().every(Boolean)).toBe(true)

    // In Recovery it can be put back, so its slides must come back whole.
    await invoke(page, 'library:deleteItem', item.id)
    await page.waitForTimeout(500)
    expect(onDisk().every(Boolean), 'the pictures went while the item could still be restored').toBe(true)

    await invoke(page, 'library:purgeDeleted', item.id)
    await expect.poll(() => onDisk().some(Boolean), { timeout: 10_000 }).toBe(false)
    const after = await invoke<LibrarySnapshot>(page, 'library:snapshot')
    expect(after.media.filter((a) => item.slides.some((s) => pictureOf(s) === a.id))).toEqual([])
  })
})
