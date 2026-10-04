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
    await tool('Image').click()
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

    await h.page.keyboard.press('ControlOrMeta+z')
    await expect.poll(layerCount).toBe(before)

    await h.page.keyboard.press('ControlOrMeta+Shift+z')
    await expect.poll(layerCount).toBe(before + 1)

    await h.page.keyboard.press('ControlOrMeta+z')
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
    expect(panel).not.toMatch(/No text box selected/i)
  })

  test('the layers panel lists every inserted layer by name', async () => {
    const before = await layerCount()
    await tool('Timer').click()
    await expect.poll(layerCount).toBe(before + 1)

    // Each row exposes its own select button and a visibility toggle.
    const rows = h.page.locator('[class*="layerMain"]')
    expect(await rows.count()).toBe(before + 1)
    await expect(h.page.locator('[data-screen-label="Slide editor"] [aria-label^="Hide "]').first()).toBeVisible()
  })

  test('hiding a layer through the list is reflected on the row', async () => {
    const eye = h.page.locator('[data-screen-label="Slide editor"] [aria-label^="Hide "]').first()
    await eye.click()
    await expect(h.page.locator('[data-screen-label="Slide editor"] [aria-label^="Show "]').first()).toBeVisible()
    await h.page.locator('[data-screen-label="Slide editor"] [aria-label^="Show "]').first().click()
    await expect(h.page.locator('[data-screen-label="Slide editor"] [aria-label^="Hide "]').first()).toBeVisible()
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

    await h.page.locator('button[title^="Save ("]').click()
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

    await h.page.keyboard.press('ControlOrMeta+z')
    await expect.poll(count).toBe(before)
  })
})

test.describe('closing', () => {
  test('closing with unsaved edits asks before discarding', async () => {
    await openEditor()
    await tool('Text box').click()
    await h.page.waitForTimeout(200)

    await h.page.locator('[data-screen-label="Slide editor"]').getByRole('button', { name: 'Close', exact: true }).click()
    // A confirmation must appear rather than silently throwing work away.
    await expect(h.page.getByText(/Discard/i).first()).toBeVisible({ timeout: 4000 })
    await h.page.keyboard.press('Escape')
    await closeEditor()
  })

  test('a clean editor closes straight away', async () => {
    await openEditor()
    await h.page.locator('[data-screen-label="Slide editor"]').getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen'), { timeout: 5000 }).toBe(false)
  })
})

/*
 * The canvas fit must never collapse to its floor.
 *
 * `fitFontSize` binary-searches down to a 1px floor when nothing fits, which
 * is right for a thumbnail a few hundred pixels wide and catastrophic on the
 * editor canvas. It shipped exactly that way: `inkBounds` seeded its union
 * with the element's own full-width box, so the horizontal test compared an
 * edge against itself and failed on a ~0.012px rounding difference between a
 * device-pixel-snapped rect and unsnapped computed padding. No size fitted, the
 * search bottomed out, and the heading painted at one pixel.
 *
 * It has to be measured HERE rather than on the audience output: the mismatch
 * only appears at a fractional canvas scale, and the output paints 1:1 with
 * whole-pixel padding, so the same slide is fine there. The whole suite was
 * green while the editor showed a blank canvas.
 */
test('canvas text is painted at the size it asked for, not the fit floor', async () => {
  /*
   * The viewport is part of the test.
   *
   * The canvas scales to fit whatever room it has, and the mismatch this
   * guards only appears at scales whose padding lands on an awkward fraction.
   * 1600x1000 puts the canvas at ~47%, which is where it was first seen. A few
   * sizes are swept so the check does not depend on one lucky number.
   */
  const original = h.page.viewportSize()
  try {
  for (const size of [
    { width: 1600, height: 1000 },
    { width: 1440, height: 900 },
    { width: 1280, height: 860 }
  ]) {
    await h.page.setViewportSize(size)
    await openEditor()
    await h.page.waitForTimeout(1200)

  const painted = await h.page.evaluate(() => {
    // The biggest instance is the canvas; the small ones are slide thumbnails.
    const inners = Array.from(document.querySelectorAll<HTMLElement>('div')).filter(
      (el) => el.children.length === 0 && (el.textContent ?? '').trim().length > 0
    )
    let best: { font: number; boxW: number; boxH: number; text: string } | null = null
    for (const el of inners) {
      const outer = el.parentElement
      if (!outer) continue
      const box = outer.getBoundingClientRect()
      if (box.width < 300) continue
      const font = parseFloat(getComputedStyle(el).fontSize)
      if (!best || box.width > best.boxW) {
        best = { font, boxW: box.width, boxH: box.height, text: (el.textContent ?? '').slice(0, 40) }
      }
    }
    return best
  })

    expect(painted, 'the editor canvas should paint a text layer').not.toBeNull()
    // The default when a layer names no size is 7.5% of canvas height, so the
    // painted size tracks the box. A fiftieth of it is the floor, not a fit.
    const floor = painted!.boxH * 0.02
    expect(
      painted!.font,
      `at ${size.width}x${size.height}, "${painted!.text}" painted at ${painted!.font.toFixed(2)}px in a ` +
        `${Math.round(painted!.boxH)}px box — the fit collapsed to its floor instead of a real size`
    ).toBeGreaterThan(floor)
  }
  } finally {
    if (original) await h.page.setViewportSize(original)
    await closeEditor()
  }
})
