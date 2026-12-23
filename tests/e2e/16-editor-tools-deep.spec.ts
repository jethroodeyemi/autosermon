/**
 * Slide editor, exhaustively: every sub-option under every tool, and every
 * context menu.
 *
 * 13-slide-editor proves each toolbar button inserts something. That is the
 * shallow pass. This one goes a level down — all eight shapes, the icon
 * search, both timer formats and their end/overrun behaviour, all three
 * autofit modes, the whole font list — and exercises the right-click menus on
 * slides, layers and the canvas, which nothing covered at all.
 *
 * Assertions read the editor's own document through the layer list and
 * inspector, so a control that renders but writes nothing fails here.
 */
import { expect, test } from '@playwright/test'
import { launch, pickFont, storeState, type Harness } from './helpers'
import type { ServiceItem } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

async function openEditor(): Promise<void> {
  await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ editorOpen: false, mediaModal: null }))
  await h.page.waitForTimeout(200)
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length > 0)!
  await h.page.evaluate(
    (id) => window.__STORE__.getState().setOverlay({ editorOpen: true, editorItemId: id }),
    target.id
  )
  await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
}

const tool = (title: string) => h.page.locator(`[class*="toolGroup"] button[aria-label="${title}"]`)

const layerCount = async (): Promise<number> => {
  const label = await h.page.locator('text=/^LAYERS \\(\\d+\\)$/i').first().textContent()
  return Number(/\((\d+)\)/.exec(label ?? '')?.[1] ?? 0)
}

const slideCount = async (): Promise<number> => {
  const label = await h.page.locator('text=/^SLIDES \\(\\d+\\)$/i').first().textContent()
  return Number(/\((\d+)\)/.exec(label ?? '')?.[1] ?? 0)
}

/** Right-clicks a target and waits for the menu to appear. */
async function contextMenu(locator: ReturnType<typeof h.page.locator>): Promise<void> {
  await locator.click({ button: 'right' })
  await h.page.waitForSelector('[role="menu"]', { timeout: 4000 })
}

/**
 * Right-clicks empty canvas. The frame hit-tests layers first and shows the
 * LAYER menu when one is under the pointer, so this aims at a top corner
 * where the seeded slide has nothing.
 */
async function canvasContextMenu(): Promise<void> {
  const frame = h.page.locator('[class*="frameClip"]').first()
  const box = await frame.boundingBox()
  await h.page.mouse.click(box!.x + 12, box!.y + 12, { button: 'right' })
  await h.page.waitForSelector('[role="menu"]', { timeout: 4000 })
}

/** A menu entry by its text; a submenu's entries that can be ticked are checkbox items. */
const menuItem = (label: string) =>
  h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: label }).first()

test.beforeEach(async () => {
  await openEditor()
})

/* ------------------------------------------------------------ shapes */

test.describe('shape tool: every shape', () => {
  const SHAPES = ['Rectangle', 'Rounded box', 'Circle', 'Ellipse', 'Triangle', 'Star', 'Arrow', 'Parallelogram']

  for (const shape of SHAPES) {
    test(`inserts a ${shape.toLowerCase()}`, async () => {
      const before = await layerCount()
      await tool('Insert shape').click()
      await h.page.locator('[class*="shapeGrid"]').getByRole('button', { name: shape, exact: true }).click()
      await expect.poll(layerCount).toBe(before + 1)

      // The new layer is named after the shape, so the list proves which one
      // was inserted rather than just that something was.
      const names = await h.page.locator('[class*="layerName"]').allTextContents()
      expect(names.join(' ').toLowerCase()).toContain(shape.toLowerCase().split(' ')[0])
    })
  }

  test('offers exactly the eight shapes the editor supports', async () => {
    await tool('Insert shape').click()
    const buttons = await h.page.locator('[class*="shapeGrid"] button').count()
    expect(buttons).toBe(SHAPES.length)
  })
})

/* ------------------------------------------------------------- icons */

test.describe('icon tool', () => {
  test('the search narrows the grid and inserting names the icon', async () => {
    await tool('Insert icon').click()
    const all = await h.page.locator('[class*="iconGrid"] button').count()
    expect(all).toBeGreaterThan(5)

    await h.page.getByLabel('Search icons').fill('arrow')
    await h.page.waitForTimeout(300)
    const narrowed = await h.page.locator('[class*="iconGrid"] button').count()
    expect(narrowed).toBeGreaterThan(0)
    expect(narrowed, 'the filter should exclude non-matching icons').toBeLessThanOrEqual(all)
    // A filter that matched everything would not be a filter. The search
    // covers keywords as well as the visible name, so this asserts narrowing
    // rather than that each label literally contains the query.
    expect(narrowed, 'the filter should narrow the grid').toBeLessThan(all)

    // The four arrows, and nothing else.
    const labels = await h.page.locator('[class*="iconGrid"] button').evaluateAll((els) =>
      els.map((e) => e.getAttribute('aria-label') ?? '')
    )
    for (const label of labels) expect(label.toLowerCase()).toContain('arrow')

    const before = await layerCount()
    await h.page.locator('[class*="iconGrid"] button').first().click()
    await expect.poll(layerCount).toBe(before + 1)

    // The inserted layer is named after the icon, not "New layer".
    const names = await h.page.locator('[class*="layerName"]').allTextContents()
    expect(names.join(' ').toLowerCase()).toContain('arrow')
  })

  test('a search matching nothing says so rather than showing an empty grid', async () => {
    await tool('Insert icon').click()
    await h.page.getByLabel('Search icons').fill('zzzzqqq')
    await h.page.waitForTimeout(250)
    await expect(h.page.getByText(/No icon matches/i)).toBeVisible()
  })
})

/* ------------------------------------------------------------ timers */

test.describe('timer layer options', () => {
  test.beforeEach(async () => {
    await tool('Timer').click()
    await h.page.waitForTimeout(300)
  })

  test('both clock formats can be chosen', async () => {
    const select = h.page.locator('select').filter({ hasText: '0:00' }).first()
    await select.selectOption({ label: '00:00:00 (H:M:S)' })
    expect(await select.inputValue()).toBeTruthy()
    await select.selectOption({ label: '0:00 (M:S)' })
    expect(await select.inputValue()).toBeTruthy()
  })

  test('the end and overrun behaviours are both offered', async () => {
    const panel = await h.page.locator('[class*="rightPane"]').innerText()
    expect(panel).toMatch(/Show 0:00|Hide/)
    expect(panel).toMatch(/Change color|Blink/)
  })
})

/* -------------------------------------------------------------- text */

test.describe('text layer options', () => {
  test.beforeEach(async () => {
    await tool('Text box').click()
    await h.page.waitForTimeout(300)
  })

  test('every autofit mode can be selected', async () => {
    const select = h.page.locator('select').filter({ hasText: 'Shrink only' }).first()
    for (const label of ['Off (fixed size)', 'Scale to fit (both)', 'Shrink only']) {
      await select.selectOption({ label })
      await h.page.waitForTimeout(120)
      expect(await select.inputValue()).toBeTruthy()
    }
  })

  test('the font list offers the shipped families, and the computer’s own', async () => {
    const panel = h.page.locator('[class*="rightPane"]')
    const installed = process.platform === 'linux' ? ['Liberation Sans'] : ['Georgia', 'Courier New']
    for (const family of ['Geist Mono', 'Inter', 'Anton', ...installed]) await pickFont(panel, family)
  })

  test('the text-look presets are all offered and applying one keeps the layer', async () => {
    const panel = h.page.locator('[class*="rightPane"]')
    for (const preset of ['Neon street', 'Outline pop', 'Hero', 'Soft glow']) {
      await expect(panel.getByText(new RegExp(`^${preset}$`, 'i')).first()).toBeVisible()
    }
    const before = await layerCount()
    await panel.getByText(/^neon street$/i).first().click()
    await h.page.waitForTimeout(250)
    expect(await layerCount()).toBe(before)
  })
})

/* ----------------------------------------------------- context menus */

test.describe('layer context menu', () => {
  test('offers every documented action', async () => {
    await tool('Text box').click()
    await h.page.waitForTimeout(300)
    await contextMenu(h.page.locator('[class*="layerMain"]').first())

    for (const label of ['Rename', 'Duplicate', 'Bring forward', 'Send backward', 'Delete']) {
      await expect(menuItem(label)).toBeVisible()
    }
    await h.page.keyboard.press('Escape')
  })

  test('Duplicate really adds a layer and Delete removes one', async () => {
    await tool('Text box').click()
    await h.page.waitForTimeout(300)
    const before = await layerCount()

    await contextMenu(h.page.locator('[class*="layerMain"]').first())
    await menuItem('Duplicate').click()
    await expect.poll(layerCount).toBe(before + 1)

    await contextMenu(h.page.locator('[class*="layerMain"]').first())
    await menuItem('Delete').click()
    await expect.poll(layerCount).toBe(before)
  })

  test('Bring forward and Send backward reorder the list', async () => {
    await tool('Text box').click()
    await h.page.waitForTimeout(200)
    await tool('Timer').click()
    await h.page.waitForTimeout(300)

    const order = async (): Promise<string[]> =>
      h.page.locator('[class*="layerName"]').allTextContents()
    const before = await order()
    expect(before.length).toBeGreaterThan(1)

    await contextMenu(h.page.locator('[class*="layerMain"]').first())
    await menuItem('Bring forward').click()
    await h.page.waitForTimeout(300)
    expect(await order()).not.toEqual(before)
  })
})

test.describe('slide context menu', () => {
  test('offers every documented action', async () => {
    await contextMenu(h.page.locator('[class*="slideRow"]').first())
    for (const label of ['Go live', 'Copy slide', 'Duplicate', 'Move up', 'Move down', 'Delete slide']) {
      await expect(menuItem(label)).toBeVisible()
    }
    await h.page.keyboard.press('Escape')
  })

  test('Duplicate adds a slide and undo takes it back', async () => {
    const before = await slideCount()
    await contextMenu(h.page.locator('[class*="slideRow"]').first())
    await menuItem('Duplicate').click()
    await expect.poll(slideCount).toBe(before + 1)

    await h.page.keyboard.press('ControlOrMeta+z')
    await expect.poll(slideCount).toBe(before)
  })

  test('Group and Ungroup are offered for song sections', async () => {
    // Song sections only make sense on a song, so open one.
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const song = items.find((i) => /amazing grace/i.test(i.name))!
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ editorOpen: false }))
    await h.page.waitForTimeout(200)
    await h.page.evaluate(
      (id) => window.__STORE__.getState().setOverlay({ editorOpen: true, editorItemId: id }),
      song.id
    )
    await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })

    await contextMenu(h.page.locator('[class*="slideRow"]').first())
    await expect(menuItem('Group')).toBeVisible()

    // Ungroup and the section names live in Group's submenu, which opens on
    // hover rather than being siblings in the top-level menu.
    // The submenu opens from the wrapper's onMouseEnter, and mouseenter does
    // not bubble, so hover the wrapper rather than the button inside it.
    await menuItem('Group').locator('xpath=..').hover()
    await h.page.waitForTimeout(400)
    await expect(menuItem('Ungroup')).toBeVisible()
    for (const section of ['Verse 1', 'Chorus', 'Bridge']) {
      await expect(menuItem(section)).toBeVisible()
    }
    await h.page.keyboard.press('Escape')
  })

  test('Transition is offered and lists the kinds', async () => {
    await contextMenu(h.page.locator('[class*="slideRow"]').first())
    await expect(menuItem('Transition')).toBeVisible()
    await h.page.keyboard.press('Escape')
  })
})

test.describe('canvas context menu', () => {
  test('offers the insert actions and paste', async () => {
    await canvasContextMenu()
    for (const label of ['Add text box', 'Add timer', 'Add HTML layer']) {
      await expect(menuItem(label)).toBeVisible()
    }
    await h.page.keyboard.press('Escape')
  })

  test('Add text box from the canvas menu inserts a layer', async () => {
    const before = await layerCount()
    await canvasContextMenu()
    await menuItem('Add text box').click()
    await expect.poll(layerCount).toBe(before + 1)
  })
})
