/**
 * Quick edit: every way into the dialog and every way out of it.
 *
 * It used to drop what was typed without a word: Cancel, Esc, the ✕ and a click
 * outside all closed it at once, and Open full editor opened the editor on the
 * slide as it was before the typing. A drag that selects text and lets go
 * outside the box is enough to do the same by accident. Now every way out saves
 * the words, but Cancel, which lets them go and asks first.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { refuseSaves } from './saving'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem, Slide, TextLayer } from '../../src/shared/types'

let h: Harness
let page: Page
let userData: string

const stamp = Date.now()
const ITEM = `qe-item-${stamp}`
const NAME = 'Quick edit item'

test.describe.configure({ mode: 'serial' })

const layerTexts = (slide: Slide): string[] => slide.layers.filter((l): l is TextLayer => l.kind === 'text').map((l) => l.text)

/** Slide 0 has a body and a reference line, slide 1 one line, slide 2 no text at all. */
const seedSlides = (): Slide[] => {
  const first = textSlide('Amazing grace\nhow sweet the sound', { id: `qe-s0-${stamp}` })
  const reference = { ...(first.layers[0] as TextLayer), id: `qe-ref-${stamp}`, name: 'Reference', text: 'John 3:16' }
  return [
    { ...first, layers: [{ ...(first.layers[0] as TextLayer), name: 'Words' }, reference] },
    textSlide('Second slide', { id: `qe-s1-${stamp}` }),
    textSlide('', { id: `qe-s2-${stamp}`, layers: [] })
  ]
}

const reseed = async (): Promise<void> => {
  const now = Date.now()
  await invoke(page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: NAME,
    color: '#4f46e5',
    folderId: null,
    tags: [],
    slides: seedSlides(),
    createdAt: now,
    updatedAt: now
  })
  await page.evaluate(async (id) => {
    const st = (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }).__STORE__.getState()
    await st.refreshLibrary()
    st.closeOverlays()
    st.setActiveItem(id)
  }, ITEM)
}

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-119qe-'))
  h = await launch({ userData })
  page = h.page
  await expect(page.getByRole('banner')).toBeVisible()
})
test.afterAll(async () => {
  await h?.close()
  rmSync(userData, { recursive: true, force: true })
})
test.beforeEach(async () => {
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { setState: (p: object) => void } }).__STORE__.setState({ screen: 'service' })
  )
  await reseed()
  await expect(page.locator('[data-slide-index="0"]')).toBeVisible()
})

/* ---------------------------------------------------------------- helpers */

const dialog = (): Locator => page.getByRole('dialog', { name: 'Quick edit' })
const confirm = (): Locator => page.getByRole('dialog', { name: 'Discard changes?' })
const box = (name: string): Locator => dialog().getByRole('textbox', { name })

const slides = async (): Promise<Slide[]> => (await invoke<{ items: ServiceItem[] }>(page, 'library:snapshot')).items.find((i) => i.id === ITEM)!.slides
const updatedAt = async (): Promise<number> => (await invoke<{ items: ServiceItem[] }>(page, 'library:snapshot')).items.find((i) => i.id === ITEM)!.updatedAt

/**
 * Right-click a slide, then Quick edit.
 *
 * The dialog puts the cursor in the first box a moment after it opens. Waiting
 * for that keeps a fast test from typing into one box and having the focus
 * taken away to another half way through.
 */
async function openByMenu(index = 0): Promise<Locator> {
  await page.locator(`[data-slide-index="${index}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Quick edit/ }).click()
  await expect(dialog()).toBeVisible()
  if (index !== 2) await expect(dialog().getByRole('textbox').first()).toBeFocused()
  return dialog()
}

/** Leaves by a click on the dimmed area, away from the title bar. */
const clickOutside = (): Promise<void> => page.mouse.click(5, 400)

/** Opens it, types into the first box, and leaves it unsaved. */
async function typeSomething(text = 'Typed and not saved'): Promise<void> {
  await openByMenu(0)
  await box('Words').fill(text)
}

/* ----------------------------------------------------------------- opening */

test.describe('opening', () => {
  test('the context menu opens it on that slide, with every text layer under its name', async () => {
    await openByMenu(0)
    await expect(dialog()).toContainText(`Slide 1 of ${NAME}`)
    await expect(box('Words')).toHaveValue('Amazing grace\nhow sweet the sound')
    await expect(box('Reference')).toHaveValue('John 3:16')
    // The full editor stays shut, and the words are selected so typing replaces them.
    expect(await storeState<boolean>(page, 'editorOpen')).toBe(false)
    await expect(box('Words')).toBeFocused()
  })

  test('Enter on a selected slide opens it, and a later slide opens on its own words', async () => {
    await page.locator('[data-slide-index="1"]').click()
    await page.keyboard.press('Enter')
    await expect(dialog()).toContainText(`Slide 2 of ${NAME}`)
    // A slide the app made calls its text box Text, the name a theme styles (shared/text-slots.ts).
    await expect(box('Text')).toHaveValue('Second slide')
  })

  test('a slide with no text says so and has nothing to type into', async () => {
    await openByMenu(2)
    await expect(dialog()).toContainText('This slide has no text')
    await expect(dialog().getByRole('textbox')).toHaveCount(0)
    // Save has nothing to write, and just closes.
    const before = await updatedAt()
    await dialog().getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog()).toHaveCount(0)
    expect(await updatedAt()).toBe(before)
  })
})

/* ------------------------------------------------- leaving with nothing typed */

test.describe('leaving without typing', () => {
  test('Cancel, ✕, Escape and a click outside each close it without asking', async () => {
    for (const how of ['cancel', 'close', 'escape', 'outside'] as const) {
      await openByMenu(0)
      if (how === 'cancel') await dialog().getByRole('button', { name: 'Cancel', exact: true }).click()
      else if (how === 'close') await dialog().getByTitle('Close').click()
      else if (how === 'escape') await page.keyboard.press('Escape')
      else await clickOutside()
      await expect(dialog(), how).toHaveCount(0)
      await expect(confirm(), how).toHaveCount(0)
    }
    expect(layerTexts((await slides())[0])).toEqual(['Amazing grace\nhow sweet the sound', 'John 3:16'])
  })

  test('typing the original words back is not a change either', async () => {
    await openByMenu(0)
    await box('Words').fill('something else')
    await box('Words').fill('Amazing grace\nhow sweet the sound')
    await dialog().getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog()).toHaveCount(0)
    await expect(confirm()).toHaveCount(0)
  })
})

/* ------------------------------------------------ leaving with words typed */

test.describe('leaving with words typed', () => {
  test('Cancel asks, "Cancel" there keeps the dialog and the words', async () => {
    await typeSomething()
    await dialog().getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(confirm()).toBeVisible()
    await confirm().getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(confirm()).toHaveCount(0)
    await expect(dialog()).toBeVisible()
    await expect(box('Words')).toHaveValue('Typed and not saved')
    expect(layerTexts((await slides())[0])[0]).toBe('Amazing grace\nhow sweet the sound')
  })

  test('Discard closes it and leaves the slide as it was', async () => {
    await typeSomething()
    const before = await updatedAt()
    await dialog().getByRole('button', { name: 'Cancel', exact: true }).click()
    await confirm().getByRole('button', { name: 'Discard' }).click()
    await expect(dialog()).toHaveCount(0)
    await expect(confirm()).toHaveCount(0)
    expect(layerTexts((await slides())[0])).toEqual(['Amazing grace\nhow sweet the sound', 'John 3:16'])
    expect(await updatedAt()).toBe(before)
  })

  test('Escape, ✕ and a click outside each save the words and close, without asking', async () => {
    for (const how of ['escape', 'close', 'outside'] as const) {
      await reseed()
      await typeSomething(`Left by ${how}`)
      if (how === 'escape') await page.keyboard.press('Escape')
      else if (how === 'close') await dialog().getByTitle('Close').click()
      else await clickOutside()
      await expect(dialog(), how).toHaveCount(0)
      await expect(confirm(), how).toHaveCount(0)
      expect(layerTexts((await slides())[0]), how).toEqual([`Left by ${how}`, 'John 3:16'])
    }
  })

  test('words that cannot be saved are asked about: Escape on the question keeps them, Discard lets them go', async () => {
    await typeSomething()
    await refuseSaves(h, true)
    try {
      await page.keyboard.press('Escape')
      await expect(confirm()).toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: 'Could not save that edit' }).first()).toBeVisible()
      // Escape answers the question only: it neither discards nor closes the edit.
      await page.keyboard.press('Escape')
      await expect(confirm()).toHaveCount(0)
      await expect(dialog()).toBeVisible()
      await expect(box('Words')).toHaveValue('Typed and not saved')

      // A click outside the question keeps them too.
      await dialog().getByTitle('Close').click()
      await expect(confirm()).toBeVisible()
      await clickOutside()
      await expect(confirm()).toHaveCount(0)
      await expect(box('Words')).toHaveValue('Typed and not saved')

      await page.keyboard.press('Escape')
      await confirm().getByRole('button', { name: 'Discard' }).click()
      await expect(dialog()).toHaveCount(0)
    } finally {
      await refuseSaves(h, false)
    }
    // The deck and the box, opened again, are the slide's own words.
    await expect(page.locator('[data-slide-index="0"]').first()).toContainText('Amazing grace')
    await openByMenu(0)
    await expect(box('Words')).toHaveValue('Amazing grace\nhow sweet the sound')
  })

  test('opened again after Discard, it starts from the slide, not from the old words', async () => {
    await typeSomething()
    await dialog().getByRole('button', { name: 'Cancel', exact: true }).click()
    await confirm().getByRole('button', { name: 'Discard' }).click()
    await expect(dialog()).toHaveCount(0)
    await openByMenu(0)
    await expect(box('Words')).toHaveValue('Amazing grace\nhow sweet the sound')
  })

  test('a change in the second text box counts', async () => {
    await openByMenu(0)
    await box('Reference').fill('John 3:17')
    await dialog().getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(confirm()).toBeVisible()
  })
})

/* ----------------------------------------------------------------- saving */

test.describe('saving', () => {
  test('Save writes only the box that changed and closes', async () => {
    await openByMenu(0)
    await box('Reference').fill('John 3:17')
    await dialog().getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog()).toHaveCount(0)
    await expect.poll(async () => layerTexts((await slides())[0])).toEqual(['Amazing grace\nhow sweet the sound', 'John 3:17'])
  })

  test('Ctrl+Enter saves from the keyboard, and Enter alone adds a line', async () => {
    await openByMenu(0)
    await box('Words').fill('First line')
    await box('Words').press('Enter')
    await box('Words').pressSequentially('second line')
    await expect(dialog()).toBeVisible()
    await box('Words').press('ControlOrMeta+Enter')
    await expect(dialog()).toHaveCount(0)
    await expect.poll(async () => layerTexts((await slides())[0])[0]).toBe('First line\nsecond line')
  })

  test('Save with nothing changed closes without writing the item', async () => {
    await openByMenu(0)
    const before = await updatedAt()
    await dialog().getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog()).toHaveCount(0)
    expect(await updatedAt()).toBe(before)
  })

  test('a save that fails keeps the dialog open with the words, and says so', async () => {
    await openByMenu(0)
    await box('Words').fill('Will not save yet')
    await refuseSaves(h, true)
    try {
      await dialog().getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page.getByRole('status').filter({ hasText: 'Could not save that edit' })).toBeVisible()
      await expect(dialog()).toBeVisible()
      await expect(box('Words')).toHaveValue('Will not save yet')
    } finally {
      await refuseSaves(h, false)
    }
    // With the disk back, the same press saves.
    await dialog().getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog()).toHaveCount(0)
    await expect.poll(async () => layerTexts((await slides())[0])[0]).toBe('Will not save yet')
  })
})

/* -------------------------------------------------------- full editor */

test.describe('Open full editor', () => {
  test('with nothing typed, it opens the editor on that slide', async () => {
    await openByMenu(1)
    await dialog().getByRole('button', { name: 'Open full editor' }).click()
    await expect(dialog()).toHaveCount(0)
    expect(await storeState<boolean>(page, 'editorOpen')).toBe(true)
    expect(await storeState<string>(page, 'editorItemId')).toBe(ITEM)
    expect(await storeState<number>(page, 'selectedSlideIndex')).toBe(1)
  })

  test('with words typed, it saves them first, so the editor opens on them', async () => {
    await typeSomething('Carried across')
    await dialog().getByRole('button', { name: 'Open full editor' }).click()
    await expect(dialog()).toHaveCount(0)
    expect(await storeState<boolean>(page, 'editorOpen')).toBe(true)
    await expect.poll(async () => layerTexts((await slides())[0])[0]).toBe('Carried across')
    // The editor itself shows the same words.
    const inStore = await page.evaluate((id) => {
      const st = (window as unknown as { __STORE__: { getState: () => { items: ServiceItem[] } } }).__STORE__.getState()
      const slide = st.items.find((i) => i.id === id)!.slides[0]
      return slide.layers.map((l) => (l.kind === 'text' ? l.text : ''))
    }, ITEM)
    expect(inStore[0]).toBe('Carried across')
  })
})
