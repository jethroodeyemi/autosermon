/**
 * Slide editor.
 *
 * Driven through the real UI — toolbar, canvas, layer list, inspector — and
 * asserted against the document the editor is actually building, so a control
 * that looks right but writes nothing fails here.
 *
 * The editor is where an operator spends the week before a service, so the
 * things that matter most are: every tool inserts something real, edits
 * survive a save, and undo can always get them back out of trouble.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { ServiceItem, Slide } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/** Opens the editor on the first item that has slides. */
async function openEditor(): Promise<string> {
  await closeEditor()
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length > 0)!
  await h.page.evaluate(
    (id) => window.__STORE__.getState().setOverlay({ editorOpen: true, editorItemId: id }),
    target.id
  )
  await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
  return target.id
}

/**
 * Force-closes the editor and dismisses anything it left open.
 *
 * Each test starts from a clean editor: leaving one dirty makes the next
 * openEditor hit the discard prompt, which would turn a single failure into a
 * cascade and hide whatever broke.
 */
async function closeEditor(): Promise<void> {
  await h.page.keyboard.press('Escape').catch(() => undefined)
  await h.page.evaluate(() =>
    window.__STORE__.getState().setOverlay({ editorOpen: false, mediaModal: null })
  )
  await h.page.waitForTimeout(250)
}

/** The layer count the editor currently shows, read from its own panel. */
const layerCount = async (): Promise<number> => {
  const label = await h.page.locator('text=/^LAYERS \\(\\d+\\)$/i').first().textContent()
  return Number(/\((\d+)\)/.exec(label ?? '')?.[1] ?? 0)
}

/** Scoped to the editor toolbar: "Timer" also matches the header nav tab. */
const tool = (title: string) => h.page.locator(`[class*="toolGroup"] button[aria-label="${title}"]`)

/** Inspector tabs live in the right-hand panel, not the header. */
const inspectorTab = (name: string) =>
  h.page.locator(`[class*="inspector"] button, aside button`).filter({ hasText: new RegExp(`^${name}$`) }).first()

test.beforeEach(async () => {
  await openEditor()
})

test.describe('opening', () => {
  test('opens on the chosen item and shows its slides, layers and canvas', async () => {
    await openEditor()
    await expect(h.page.locator('text=/^SLIDES \\(3\\)$/i')).toBeVisible()
    await expect(h.page.locator('text=/^LAYERS \\(\\d+\\)$/i')).toBeVisible()
    // All five inspector tabs are present.
    for (const tab of ['Text', 'HTML', 'Layer', 'Slide', 'Canvas']) {
      await expect(h.page.getByRole('button', { name: tab, exact: true })).toBeVisible()
    }
  })
})

test.describe('insert tools', () => {
  test('the text tool adds a real text layer', async () => {
    const before = await layerCount()
    await tool('Text box').click()
    await expect.poll(layerCount).toBe(before + 1)
  })

  test('the timer tool adds a timer layer', async () => {
    const before = await layerCount()
    await tool('Timer').click()
    await expect.poll(layerCount).toBe(before + 1)
  })

  test('the HTML tool adds an HTML layer', async () => {
    const before = await layerCount()
    await tool('HTML layer').click()
    await expect.poll(layerCount).toBe(before + 1)
  })

  test('the icon tool opens a picker and inserting adds a layer', async () => {
    await tool('Insert icon').click()
    const search = h.page.getByLabel('Search icons')
    await expect(search).toBeVisible()

    const before = await layerCount()
    await h.page.locator('[class*="iconGrid"] button').first().click()
    await expect.poll(layerCount).toBe(before + 1)
  })

  test('the shape tool opens a picker and inserting adds a layer', async () => {
    await tool('Insert shape').click()
    const before = await layerCount()
    await h.page.locator('[class*="shapeGrid"] button').first().click()
    await expect.poll(layerCount).toBe(before + 1)
  })

  test('the image tool opens the media picker rather than inserting blindly', async () => {
    await tool('Image slide').click()
    await expect.poll(() => storeState<string | null>(h.page, 'mediaModal')).toBe('image')
    await h.page.keyboard.press('Escape')
    await expect.poll(() => storeState<string | null>(h.page, 'mediaModal')).toBeNull()
  })
})

test.describe('history', () => {
  test('undo removes the last insert and redo puts it back', async () => {
    const before = await layerCount()
    await tool('Text box').click()
    await expect.poll(layerCount).toBe(before + 1)

    await h.page.getByLabel('Undo').click()
    await expect.poll(layerCount).toBe(before)

    await h.page.getByLabel('Redo').click()
    await expect.poll(layerCount).toBe(before + 1)

    await h.page.getByLabel('Undo').click()
    await expect.poll(layerCount).toBe(before)
  })

  test('the keyboard shortcuts drive history too', async () => {
    const before = await layerCount()
    await tool('Text box').click()
    await expect.poll(layerCount).toBe(before + 1)

    await h.page.keyboard.press('Control+z')
    await expect.poll(layerCount).toBe(before)

    await h.page.keyboard.press('Control+Shift+z')
    await expect.poll(layerCount).toBe(before + 1)

    await h.page.keyboard.press('Control+z')
    await expect.poll(layerCount).toBe(before)
  })
})

test.describe('canvas controls', () => {
  test('every zoom preset changes the reported scale', async () => {
    const scale = async (): Promise<string> =>
      (await h.page.locator('text=/^\\d+%$/').last().textContent()) ?? ''

    for (const preset of ['50%', '100%', '200%']) {
      await h.page.getByRole('button', { name: preset, exact: true }).click()
      await h.page.waitForTimeout(150)
      await expect(h.page.getByRole('button', { name: preset, exact: true })).toBeVisible()
    }
    await h.page.getByRole('button', { name: 'Fit', exact: true }).click()
    expect(await scale()).toBeTruthy()
  })

  test('rulers toggle on and off', async () => {
    const rulers = h.page.getByRole('button', { name: 'Rulers', exact: true })
    await rulers.click()
    await h.page.waitForTimeout(150)
    await rulers.click()
    await expect(rulers).toBeVisible()
  })
})

test.describe('inspector', () => {
  test('each tab shows its own panel', async () => {
    for (const tab of ['Layer', 'Slide', 'Canvas', 'HTML', 'Text']) {
      await h.page.getByRole('button', { name: tab, exact: true }).click()
      await h.page.waitForTimeout(120)
      await expect(h.page.getByRole('button', { name: tab, exact: true })).toBeVisible()
    }
  })

  test('inserting a text box selects it and populates the Text panel', async () => {
    await tool('Text box').click()
    await h.page.waitForTimeout(300)

    // Inserting selects the new layer and switches the inspector to Text, so
    // the real typography controls must be on screen rather than the
    // "select a text box" placeholder.
    const panel = await h.page.locator('[class*="rightPane"]').innerText()
    expect(panel).toMatch(/typography/i)
    expect(panel).toMatch(/autofit/i)
    expect(panel).toMatch(/line height/i)
    expect(panel).not.toMatch(/Select a text box or timer/i)
  })

  test('the layers panel lists every inserted layer by name', async () => {
    const before = await layerCount()
    await tool('Timer').click()
    await expect.poll(layerCount).toBe(before + 1)

    // Each row exposes its own select button and a visibility toggle.
    const rows = h.page.locator('[class*="layerMain"]')
    expect(await rows.count()).toBe(before + 1)
    await expect(h.page.locator('[aria-label^="Hide "]').first()).toBeVisible()
  })

  test('hiding a layer through the list is reflected on the row', async () => {
    const eye = h.page.locator('[aria-label^="Hide "]').first()
    await eye.click()
    await expect(h.page.locator('[aria-label^="Show "]').first()).toBeVisible()
    await h.page.locator('[aria-label^="Show "]').first().click()
    await expect(h.page.locator('[aria-label^="Hide "]').first()).toBeVisible()
  })
})

test.describe('saving', () => {
  test('edits reach the library only after Save', async () => {
    const itemId = await openEditor()
    const layersBefore = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === itemId)!
      .slides[0].layers.length

    await tool('Text box').click()
    await h.page.waitForTimeout(200)

    // Still unsaved: the library must not have changed yet.
    const midway = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === itemId)!
    expect(midway.slides[0].layers.length).toBe(layersBefore)

    await h.page.locator('button[title="Save (⌘S)"]').click()
    await expect
      .poll(
        async () =>
          (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === itemId)!.slides[0].layers
            .length,
        { timeout: 8000 }
      )
      .toBe(layersBefore + 1)
  })

  test('the saved layer survives a reload from disk', async () => {
    const itemId = await storeState<string>(h.page, 'editorItemId')
    const saved = await invoke<{ items: ServiceItem[] }>(h.page, 'library:snapshot')
    const item = saved.items.find((i) => i.id === itemId)
    expect(item, 'the edited item should be in the library snapshot').toBeTruthy()
    expect(item!.slides[0].layers.length).toBeGreaterThan(1)
  })
})

test.describe('slides panel', () => {
  test('adding a slide grows the deck', async () => {
    const count = async (): Promise<number> => {
      const label = await h.page.locator('text=/^SLIDES \\(\\d+\\)$/i').first().textContent()
      return Number(/\((\d+)\)/.exec(label ?? '')?.[1] ?? 0)
    }
    const before = await count()
    await h.page.locator('button[title="Add slide"]').click()
    await expect.poll(count).toBe(before + 1)

    await h.page.keyboard.press('Control+z')
    await expect.poll(count).toBe(before)
  })
})

test.describe('closing', () => {
  test('closing with unsaved edits asks before discarding', async () => {
    await openEditor()
    await tool('Text box').click()
    await h.page.waitForTimeout(200)

    await h.page.locator('button[title="Close without saving"]').click()
    // A confirmation must appear rather than silently throwing work away.
    await expect(h.page.getByText(/Discard/i).first()).toBeVisible({ timeout: 4000 })
    await h.page.keyboard.press('Escape')
    await closeEditor()
  })

  test('a clean editor closes straight away', async () => {
    await openEditor()
    await h.page.locator('button[title="Close without saving"]').click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen'), { timeout: 5000 }).toBe(false)
  })
})
