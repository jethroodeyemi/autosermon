/**
 * A PowerPoint deck, imported into the library.
 *
 * On 27 Sep the sermon and the welcome both had presentations and the app had
 * no way to take them in. The fixture is a five-slide sermon PowerPoint wrote:
 * a title, a slide with speaker notes, a hidden backup slide, and two more.
 *
 * Driven both ways a church PC can meet it: with PowerPoint installed, where
 * each slide is drawn by PowerPoint, and without, where the slides are built
 * from the file.
 */
import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { ServiceItem, Slide } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { goTo, invoke, launch, type Harness } from './helpers'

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

const importDeck = async (h: Harness): Promise<ServiceItem> => {
  const result = await invoke<{ ok: boolean; created: { items: string[] }; error?: string }>(h.page, 'doc:import', [DECK])
  expect(result.error ?? null).toBeNull()
  expect(result.created.items).toHaveLength(1)
  const snapshot = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const item = snapshot.items.find((i) => i.id === result.created.items[0])
  expect(item).toBeTruthy()
  return item as ServiceItem
}

const shownSlides = (item: ServiceItem): string[] => item.slides.map((s: Slide) => s.title ?? '')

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
    const words = speak.layers.flatMap((l) => (l.kind === 'text' ? [l.text] : []))
    expect(words.join('\n')).toContain('Whosoever shall say unto this mountain')
    expect(speak.notes).toContain('Be thou removed')
    // The speaker's notes follow the slide's own words.
    expect(item.slides[1]!.notes).toBe(
      'Have faith in God\nJesus spoke to the fig tree\nThe disciples saw it withered away from the roots\n\n' +
        'Tell the story of the fig tree before reading verse 22.'
    )
  })

  test('+ Add content → PowerPoint… files the deck in the folder chosen', async () => {
    /*
     * The folder asked for was ignored: items were filed before the library had
     * loaded them, and updateItem skips an item it has not loaded, so every
     * import stayed in its default folder while its pictures showed up in Media.
     */
    const before = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const songs = before.folders.find((f) => f.name === 'Songs')!
    const known = new Set(before.items.map((i) => i.id))
    await h.app.evaluate((_, paths) => {
      process.env.AUTOSERMON_E2E_OPEN_PATHS = paths
    }, JSON.stringify([DECK]))
    try {
      await goTo(h.page, 'service')
      await h.page.getByRole('button', { name: /Add content/ }).first().click()
      await h.page.getByRole('menuitem', { name: 'PowerPoint…' }).click()
      await h.page.selectOption('select[aria-label="Library folder"]', songs.id)
      await h.page.getByRole('button', { name: 'Continue', exact: true }).click()

      await expect
        .poll(async () => (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).items.find((i) => !known.has(i.id))?.folderId, {
          message: 'the imported deck was not filed in the folder chosen',
          timeout: 30_000
        })
        .toBe(songs.id)
    } finally {
      await h.app.evaluate(() => {
        delete process.env.AUTOSERMON_E2E_OPEN_PATHS
      })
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

  test('has PowerPoint draw each slide, and files the pictures on a shelf of their own', async () => {
    test.setTimeout(180_000)
    const item = await importDeck(h)
    expect(shownSlides(item)).toHaveLength(4)
    for (const slide of item.slides) {
      expect(slide.kind).toBe('image')
      expect(slide.background.type).toBe('image')
      expect(slide.background.assetId).toBeTruthy()
    }
    expect(item.slides[3]!.notes).toContain('believe that ye receive them')

    const snapshot = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const root = snapshot.mediaFolders.find((f) => f.name === 'PowerPoint' && f.parentId === null)
    const shelf = snapshot.mediaFolders.find((f) => f.parentId === root?.id && f.name === 'faith-sermon')
    expect(shelf).toBeTruthy()
    const assets = await invoke<Array<{ id: string; folderId?: string | null; width?: number; height?: number }>>(
      h.page,
      'media:list'
    )
    const pictures = item.slides.map((s) => assets.find((a) => a.id === s.background.assetId))
    expect(pictures.every((a) => a?.folderId === shelf?.id)).toBe(true)
    expect(pictures[0]).toMatchObject({ width: 1920, height: 1080 })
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
    await page.keyboard.press('Control+S')
    await expect
      .poll(async () => {
        const after = await invoke<LibrarySnapshot>(page, 'library:snapshot')
        return after.items.find((i) => i.id === item.id)?.slides[2]?.notes ?? ''
      })
      .toContain('Point to Mark 11:23.')
  })
})
