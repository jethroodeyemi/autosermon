/**
 * Multi-selection, the go-live gesture, quick edit, and what the audience
 * window actually paints.
 *
 * These all come from the same gap: the earlier editor specs only ever right
 * clicked a single slide, so every bulk action was asserted against a
 * selection of one — which is exactly the case where a single-slide bug looks
 * correct. Everything here selects several slides first, and everything that
 * claims to go live is checked against real program state rather than against
 * a class name on a card.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { ProgramState, ServiceItem, Slide } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/* ------------------------------------------------------------- helpers */

/** Cards carry their own index, which beats guessing at hashed class names. */
const slideCards = () => h.page.locator('[data-slide-index]')
const slideCard = (index: number) => h.page.locator(`[data-slide-index="${index}"]`)

/** The presentation the grid is currently showing. */
async function activeItem(): Promise<ServiceItem> {
  const id = await storeState<string>(h.page, 'activeItemId')
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  return items.find((i) => i.id === id)!
}

const slidesNow = async (): Promise<Slide[]> => (await activeItem()).slides

/** Picks an item with enough slides to make a multi-selection meaningful. */
async function useItemWithSlides(min = 3): Promise<ServiceItem> {
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length >= min)!
  await h.page.evaluate((id) => window.__STORE__.getState().setActiveItem(id), target.id)
  await h.page.waitForTimeout(200)
  return target
}

/** Which cards the grid is currently showing as selected. */
async function selectedNow(): Promise<number[]> {
  return h.page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-slide-index]'))
      .filter((el) => el.querySelector('[class*="thumbSelected"]'))
      .map((el) => Number(el.getAttribute('data-slide-index')))
  )
}

/**
 * Ctrl-clicks until exactly `indices` are selected, and nothing goes live.
 *
 * Ctrl-click toggles, and the grid opens with slide 0 already selected, so
 * clicking a fixed list blind would deselect whatever was already on.
 */
async function multiSelect(indices: number[]): Promise<void> {
  const want = new Set(indices)
  const have = new Set(await selectedNow())
  for (const i of [...want].filter((i) => !have.has(i))) {
    await slideCard(i).click({ modifiers: ['ControlOrMeta'] })
  }
  for (const i of [...have].filter((i) => !want.has(i))) {
    await slideCard(i).click({ modifiers: ['ControlOrMeta'] })
  }
  await h.page.waitForTimeout(150)
  expect(await selectedNow()).toEqual([...want].sort((a, b) => a - b))
}

async function rightClick(index: number): Promise<void> {
  await slideCard(index).click({ button: 'right' })
  await h.page.waitForSelector('[role="menu"]', { timeout: 5000 })
}

const menuItem = (name: RegExp) => h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: name }).first()

/**
 * Clears anything modal before a test starts.
 *
 * A test that leaves the quick-edit modal open blocks the next test's very
 * first click behind its backdrop, which reads as an unrelated failure.
 */
async function clearOverlays(): Promise<void> {
  await h.page.evaluate(() => window.__STORE__.getState().closeOverlays())
  await h.page.keyboard.press('Escape').catch(() => undefined)
  await h.page.waitForTimeout(150)
}

test.beforeEach(async () => {
  await clearOverlays()
})

async function closeMenu(): Promise<void> {
  await h.page.keyboard.press('Escape').catch(() => undefined)
  await h.page.waitForTimeout(120)
}

/* ------------------------------------------------ the go-live gesture */

test.describe('single click goes live', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'service')
    await useItemWithSlides()
  })

  test('a plain click on a slide sends it to the program', async () => {
    await invoke(h.page, 'program:clear')
    const item = await activeItem()

    await slideCard(1).click()

    // Poll rather than sleep: going live crosses an IPC boundary, and a fixed
    // wait that is fine on its own gets flaky under a loaded full-suite run.
    await expect
      .poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).content?.type, { timeout: 5000 })
      .toBe('slide')

    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content).toMatchObject({ itemId: item.id, slideIndex: 1 })
  })

  test('ctrl-click builds a selection without sending anything live', async () => {
    await invoke(h.page, 'program:clear')
    await multiSelect([0, 2])

    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content).toBeNull()
    expect(await selectedNow()).toEqual([0, 2])
  })

  test('shift-click extends a range without sending anything live', async () => {
    await invoke(h.page, 'program:clear')
    await slideCard(0).click({ modifiers: ['ControlOrMeta'] })
    await slideCard(2).click({ modifiers: ['Shift'] })
    await h.page.waitForTimeout(200)

    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.content).toBeNull()
  })

  test('no tooltip still tells the operator to double-click', async () => {
    const titles = await slideCards().evaluateAll((els) => els.map((e) => e.getAttribute('title') ?? ''))
    expect(titles.length).toBeGreaterThan(0)
    for (const t of titles) expect(t).not.toMatch(/double-click/i)
  })
})

/* -------------------------------------------- multi-selection actions */

test.describe('context menu acts on the whole selection', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'service')
    await useItemWithSlides()
  })

  test('the menu names the number of slides it will affect', async () => {
    await multiSelect([0, 1, 2])
    await rightClick(1)
    await expect(menuItem(/Group 3 slides/i)).toBeVisible()
    await expect(menuItem(/Duplicate 3 slides/i)).toBeVisible()
    await closeMenu()
  })

  test('Group applies the section to every selected slide', async () => {
    await multiSelect([0, 1, 2])
    await rightClick(1)
    await menuItem(/Group \d+ slides/i).hover()
    await h.page.waitForTimeout(200)
    await h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: /^Chorus$/ }).first().click()
    await h.page.waitForTimeout(400)

    const slides = await slidesNow()
    // This is the bug that was reported: only the right-clicked slide changed.
    expect([slides[0].group, slides[1].group, slides[2].group]).toEqual(['Chorus', 'Chorus', 'Chorus'])
  })

  test('Duplicate copies every selected slide', async () => {
    const before = (await slidesNow()).length
    await multiSelect([0, 1])
    await rightClick(0)
    await menuItem(/Duplicate \d+ slides/i).click()
    await h.page.waitForTimeout(400)

    expect((await slidesNow()).length).toBe(before + 2)
  })

  test('Delete removes every selected slide', async () => {
    const before = await slidesNow()
    await multiSelect([0, 1])
    await rightClick(0)
    await menuItem(/Delete \d+ slides/i).click()
    await h.page.waitForTimeout(300)
    // Deleting slides asks first.
    await h.page.getByRole('button', { name: /^Delete$/ }).last().click()
    await h.page.waitForTimeout(400)

    expect((await slidesNow()).length).toBe(before.length - 2)
  })
})

/* ------------------------------------------------------- quick edit */

test.describe('quick edit', () => {
  test.beforeEach(async () => {
    await goTo(h.page, 'service')
    await useItemWithSlides()
  })

  test('edits text inline instead of opening the full editor', async () => {
    await rightClick(0)
    await menuItem(/^Quick edit/).click()
    await h.page.waitForSelector('text=Quick edit', { timeout: 5000 })

    // The full editor must not have opened.
    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(false)
    await expect(h.page.locator('[class*="qeInput"]').first()).toBeVisible()
  })

  test('saving writes the new text back to the slide', async () => {
    const before = await slidesNow()
    const original = before[0]

    await rightClick(0)
    await menuItem(/^Quick edit/).click()
    await h.page.waitForSelector('[class*="qeInput"]', { timeout: 5000 })

    const box = h.page.locator('[class*="qeInput"]').first()
    await box.fill('Quick edited line')
    await h.page.getByRole('button', { name: 'Save', exact: true }).click()
    await h.page.waitForTimeout(500)

    const after = (await slidesNow())[0]
    const text = after.layers.find((l) => l.kind === 'text')
    expect(text && 'text' in text ? text.text : '').toBe('Quick edited line')
    // Only the words changed: the design is untouched.
    expect(after.layers.length).toBe(original.layers.length)
    expect(after.background.type).toBe(original.background.type)
    expect(after.background.value).toBe(original.background.value)
    expect(after.transition).toEqual(original.transition)
  })

  test('Cancel leaves the slide alone', async () => {
    const before = JSON.stringify((await slidesNow())[0])
    await rightClick(0)
    await menuItem(/^Quick edit/).click()
    await h.page.waitForSelector('[class*="qeInput"]', { timeout: 5000 })
    await h.page.locator('[class*="qeInput"]').first().fill('discard me')
    await h.page.getByRole('button', { name: 'Cancel', exact: true }).click()
    // Typed words are not dropped without asking (119-quick-edit.spec.ts drives the question).
    await h.page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard' }).click()
    await h.page.waitForTimeout(300)

    expect(JSON.stringify((await slidesNow())[0])).toBe(before)
  })

  test('the full editor is still one click away', async () => {
    await rightClick(0)
    await menuItem(/^Quick edit/).click()
    await h.page.waitForSelector('[class*="qeInput"]', { timeout: 5000 })
    await h.page.getByRole('button', { name: /Open full editor/i }).click()
    await h.page.waitForTimeout(400)

    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ editorOpen: false }))
  })
})

/* -------------------------------------------------- audience output */

test.describe('audience output', () => {
  test('a slide with an image resolves a real URL, not a guess at the id', async () => {
    await goTo(h.page, 'service')

    // Import a real file so there is an asset on disk to resolve.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    const file = join(mkdtempSync(join(tmpdir(), 'autosermon-media-')), 'e2e-dot.png')
    writeFileSync(file, png)
    const imported = await invoke<Array<{ id: string }>>(h.page, 'media:import', [file])
    expect(imported.length, 'the PNG should import').toBe(1)

    const list = await invoke<Array<{ id: string; file: string; name: string }>>(h.page, 'media:list')
    const dot = list.find((a) => a.name === 'e2e-dot.png')
    expect(dot, 'the imported image should be in the library').toBeTruthy()

    const url = await invoke<string>(h.page, 'media:url', dot!.id)
    // Stored files are named `<id>.<ext>`. The audience window used to build
    // `asset://media/<id>` with no extension, which matches nothing on disk —
    // so every image 404'd on the output while the operator's preview, which
    // asks the main process for the real URL, looked correct.
    expect(url).toBe(`asset://media/${encodeURIComponent(dot!.file)}`)
    expect(url).not.toBe(`asset://media/${dot!.id}`)
    expect(url).toMatch(/\.png$/)
  })

  test('slide transitions reach the program state instead of always fading', async () => {
    await goTo(h.page, 'service')
    const item = await useItemWithSlides()

    await h.page.evaluate(
      (id) =>
        window.__STORE__.getState().updateSlide(id, 0, (sl) => ({
          ...sl,
          transition: { kind: 'zoom', duration: 500 }
        })),
      item.id
    )
    await h.page.waitForTimeout(300)
    await slideCard(0).click()
    await h.page.waitForTimeout(300)

    const state = await invoke<ProgramState>(h.page, 'program:state')
    expect(state.transition).toEqual({ kind: 'zoom', duration: 500 })
  })
})
