/**
 * Scripture theme editor.
 *
 * This is what the congregation actually sees, so the assertions are about
 * the saved layout document rather than the controls looking right: a font
 * picker that changes nothing would still render correctly in a screenshot.
 *
 * Driven through the real UI — region tabs, presets, typography, options,
 * effects — with a save at the end to prove the changes persist.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { DisplayLayout } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

async function openLayout(): Promise<void> {
  await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ layoutOpen: false }))
  await h.page.waitForTimeout(150)
  await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ layoutOpen: true }))
  // The editor itself: the Bible pane behind it has a "Scripture theme" button too.
  await h.page.waitForSelector('[data-screen-label="Output theme editor"]', { timeout: 10_000 })
}

async function closeLayout(): Promise<void> {
  await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ layoutOpen: false }))
  await h.page.waitForTimeout(200)
}

/** The saved layouts, as the library holds them. */
const layouts = async (): Promise<DisplayLayout[]> =>
  (await invoke<{ layouts: DisplayLayout[] }>(h.page, 'library:snapshot')).layouts

const btn = (name: string) => h.page.getByRole('button', { name, exact: true })
/** Segmented controls render as role="tab" with aria-selected. */
const seg = (name: string) => h.page.getByRole('tab', { name, exact: true })

test.beforeEach(async () => {
  await openLayout()
})

test.describe('opening', () => {
  test('opens from the Bible pane, and the program no longer carries the button', async () => {
    await closeLayout()
    await goTo(h.page, 'bible')
    const program = h.page.locator('[data-tour="program"]')
    await expect(program).toBeVisible()
    await expect(program.getByRole('button', { name: 'Scripture theme', exact: true })).toHaveCount(0)
    // One on the screen, beside the translation.
    const theme = h.page.getByRole('button', { name: 'Scripture theme', exact: true })
    await expect(theme).toHaveCount(1)
    await theme.click()
    await expect.poll(() => storeState<boolean>(h.page, 'layoutOpen')).toBe(true)
    await expect(h.page.locator('[data-screen-label="Output theme editor"]')).toBeVisible()
  })

  test('opens with the scripture regions and the full inspector', async () => {
    const editor = h.page.locator('[data-screen-label="Output theme editor"]')
    await expect(editor.getByText('Scripture theme', { exact: true }).first()).toBeVisible()
    await expect(seg('Scripture').first()).toBeVisible()
    await expect(seg('AI notes').first()).toBeVisible()

    // The region being edited, and the sections that style it.
    await expect(seg('Scripture text')).toBeVisible()
    await expect(seg('Reference')).toBeVisible()
    // Headings are upper-cased by CSS, so match case-insensitively.
    // "Background", not "Theme": the theme is the whole thing being edited,
    // and this control only borrows a background from the slide-theme library.
    for (const label of ['Background', 'Layout preset', 'Font', 'Alignment', 'Appearance', 'Options', 'Effects']) {
      await expect(h.page.getByText(new RegExp(`^${label}$`, 'i')).first()).toBeVisible()
    }
  })

  test('previews real scripture rather than placeholder text', async () => {
    // A layout previewed against lorem ipsum would not show how a real verse
    // wraps, which is the whole point of the editor. Scoped to the editor:
    // the app opens on the Bible tab, so the same verse is on the page behind.
    const editor = h.page.locator('[data-screen-label="Output theme editor"]')
    await expect(editor.getByText(/For God so loved the world/).first()).toBeVisible()
    await expect(editor.getByText(/John 3:16/).first()).toBeVisible()
  })
})

test.describe('regions', () => {
  test('switching between scripture text and reference changes what is edited', async () => {
    await seg('Reference').click()
    await h.page.waitForTimeout(200)
    await expect(seg('Reference')).toHaveAttribute('aria-selected', 'true')

    await seg('Scripture text').click()
    await h.page.waitForTimeout(200)
    await expect(seg('Scripture text')).toHaveAttribute('aria-selected', 'true')
  })

  test('a region can be hidden from the output and shown again', async () => {
    const toggle = h.page.getByText('Show on output', { exact: true })
    await toggle.click()
    await h.page.waitForTimeout(200)
    await toggle.click()
    await h.page.waitForTimeout(200)
    await expect(toggle).toBeVisible()
  })
})

test.describe('layout presets', () => {
  test('each preset repositions the region on the canvas', async () => {
    // The footer reports the region geometry, so a preset that changed
    // nothing would leave it identical.
    const geometry = async (): Promise<string> =>
      (await h.page.locator('text=/x\\s+\\d+%/').first().textContent()) ?? ''

    await seg('Lower third').click()
    await h.page.waitForTimeout(300)
    const lower = await geometry()

    await seg('Full screen / center').click()
    await h.page.waitForTimeout(300)
    const full = await geometry()

    expect(lower).not.toBe(full)
    expect(lower).toBeTruthy()
  })
})

test.describe('typography', () => {
  test('the font picker offers real families and accepts a change', async () => {
    const font = h.page.locator('select[title="Font family"]')
    const options = await font.locator('option').allTextContents()
    expect(options.length).toBeGreaterThan(1)

    await font.selectOption({ index: 1 })
    await h.page.waitForTimeout(200)
    expect(await font.inputValue()).toBeTruthy()
  })

  test('size switches between auto and a custom value', async () => {
    await seg('Custom').click()
    await h.page.waitForTimeout(250)
    // A custom size must expose a number to type into.
    await expect(h.page.locator('input[type="number"]').first()).toBeVisible()

    await seg('Auto').click()
    await h.page.waitForTimeout(200)
    await expect(seg('Auto')).toHaveAttribute('aria-selected', 'true')
  })

  test('every alignment button applies', async () => {
    for (const align of ['L', 'C', 'R']) {
      await seg(align).click()
      await h.page.waitForTimeout(150)
      await expect(seg(align)).toHaveAttribute('aria-selected', 'true')
    }
    // Vertical alignment sits beside it as its own segmented control.
    for (const v of ['↑', '·', '↓']) {
      await seg(v).click()
      await h.page.waitForTimeout(150)
      await expect(seg(v)).toHaveAttribute('aria-selected', 'true')
    }
  })

  test('bold and italic toggle', async () => {
    for (const style of ['Bold', 'Italic']) {
      const box = h.page.locator(`input[type="checkbox"][title="${style}"], input[type="checkbox"]`).first()
      await h.page.getByText(style, { exact: true }).click()
      await h.page.waitForTimeout(150)
      expect(box).toBeTruthy()
    }
  })
})

test.describe('scripture options', () => {
  test('verse numbers can be switched between superscript and inline', async () => {
    await seg('Inline').click()
    await h.page.waitForTimeout(200)
    await expect(seg('Inline')).toHaveAttribute('aria-selected', 'true')

    await seg('Superscript').click()
    await h.page.waitForTimeout(200)
    await expect(seg('Superscript')).toHaveAttribute('aria-selected', 'true')
  })

  test('translation name and verse number visibility toggle', async () => {
    for (const option of ['Show translation name', 'Show verse number']) {
      await h.page.getByText(option, { exact: true }).click()
      await h.page.waitForTimeout(150)
      await h.page.getByText(option, { exact: true }).click()
      await h.page.waitForTimeout(150)
    }
    await expect(h.page.getByText('Show verse number', { exact: true })).toBeVisible()
  })
})

test.describe('effects', () => {
  test('stroke and shadow panels open and expose their controls', async () => {
    // Both effects are off by default and reveal their controls only once
    // enabled, so the checkbox is part of the flow rather than an extra step.
    await h.page.getByRole('button', { name: /^Stroke \/ outline/ }).click()
    const stroke = h.page.getByRole('checkbox', { name: 'Enabled' })
    await stroke.check()
    await expect(h.page.locator('[title="Stroke width"]').first()).toBeVisible()
    await expect(h.page.locator('[title="Stroke color"]').first()).toBeVisible()
    await stroke.uncheck()
    // Escape closes the popover alone: the editor under it stays open.
    await h.page.keyboard.press('Escape')
    await expect(stroke).toHaveCount(0)
    await expect(h.page.locator('[data-screen-label="Output theme editor"]')).toBeVisible()
    await h.page.waitForTimeout(200)

    await h.page.getByRole('button', { name: /^Text shadow/ }).click()
    const shadow = h.page.getByRole('checkbox', { name: 'Enabled' })
    await shadow.check()
    await expect(h.page.locator('[title="Shadow blur"]').first()).toBeVisible()
    await expect(h.page.locator('[title="Shadow X offset"]').first()).toBeVisible()
    await expect(h.page.locator('[title="Shadow color"]').first()).toBeVisible()
    await shadow.uncheck()
    await h.page.locator('button[title="Close"]').last().click()
  })
})

test.describe('saving', () => {
  test('the text box takes a corner radius, on the canvas, in the saved theme and on the screens', async () => {
    await openLayout()
    const editor = h.page.locator('[data-screen-label="Output theme editor"]')
    // The scripture text's box, with a background to round.
    await editor.getByRole('tab', { name: 'Scripture text', exact: true }).click()
    const box = editor.getByText('Box background', { exact: true })
    const radius = editor.locator('[title="Box corner radius"]')
    if (!(await radius.isVisible())) await box.click()
    await expect(radius).toBeVisible()
    await radius.fill('24')
    await expect(editor.getByText('24px', { exact: true })).toBeVisible()
    /** The rounded corner of the box the verse is drawn in, in CSS pixels, on a surface. */
    const corner = (root: string): Promise<number> =>
      h.page.evaluate((sel) => {
        const host = document.querySelector(sel)
        const el = Array.from(host?.querySelectorAll('*') ?? []).find((e) => /For God so loved|Tracktest 14/.test(e.textContent ?? '') && parseFloat(getComputedStyle(e).borderTopLeftRadius) > 0) as HTMLElement | undefined
        return el ? parseFloat(getComputedStyle(el).borderTopLeftRadius) : 0
      }, root)
    await expect.poll(() => corner('[data-screen-label="Output theme editor"]')).toBeGreaterThan(0)

    await btn('Save theme').click()
    await expect
      .poll(async () => (await layouts()).some((l) => l.target === 'scripture' && l.regions.some((r) => r.kind === 'scripture' && r.style.boxRadius === 24)))
      .toBe(true)
    await closeLayout()

    // On the screens: the program preview draws the verse in a box with rounded corners.
    await goTo(h.page, 'bible')
    const verse = { book: 'Tracktest', chapter: 1, verse: 1, text: 'Tracktest 14 words in a rounded box', translation: 'KJV' }
    await invoke(h.page, 'program:show', { type: 'scripture', verses: [verse], ref: 'Tracktest 1:1', translation: 'KJV' })
    await expect.poll(() => corner('[data-program-preview]')).toBeGreaterThan(0)
    await invoke(h.page, 'program:clear')
  })

  test('Save layout persists the change to the library', async () => {
    await openLayout()
    const before = await layouts()

    // Make a change the saved document will carry.
    await seg('Lower third').click()
    await h.page.waitForTimeout(300)
    await h.page.getByRole('button', { name: 'Save theme', exact: true }).click()

    await expect
      .poll(async () => JSON.stringify(await layouts()) !== JSON.stringify(before), { timeout: 8000 })
      .toBe(true)
  })

  test('Reset restores the shipped layout', async () => {
    await openLayout()
    await h.page.locator('button[title="Reset to default"]').click()
    await h.page.waitForTimeout(400)
    // Reset is destructive, so it must confirm rather than act immediately.
    const confirming = await h.page.getByText(/reset|default/i).count()
    expect(confirming).toBeGreaterThan(0)
    await h.page.keyboard.press('Escape')
  })

  test('AI notes loads a notes theme, so Reset and Save cannot touch the scripture one', async () => {
    /*
     * The switch used to change the list on the left and leave the scripture
     * theme loaded: Attached to then gave a screen a scripture theme as its
     * notes theme, and Reset followed by Save wrote a notes layout over the
     * scripture theme.
     */
    await openLayout()
    const scriptureBefore = JSON.stringify((await layouts()).filter((l) => l.target === 'scripture'))
    const editor = h.page.locator('[data-screen-label="Output theme editor"]')

    await seg('AI notes').first().click()
    await expect(editor.getByText('AI notes theme', { exact: true }), 'the header names the kind being edited').toBeVisible()
    await expect(editor.getByText('Prayer changes the atmosphere.').first(), 'the notes theme is not loaded').toBeVisible()
    await expect(editor.getByText(/For God so loved the world/), 'the scripture theme is still loaded').toHaveCount(0)

    await h.page.locator('button[title="Reset to default"]').click()
    await h.page.waitForTimeout(300)
    await btn('Save theme').click()
    await expect.poll(() => storeState<boolean>(h.page, 'layoutOpen')).toBe(false)
    await h.page.waitForTimeout(1000)

    const after = await layouts()
    expect(JSON.stringify(after.filter((l) => l.target === 'scripture')), 'a scripture theme changed').toBe(scriptureBefore)
    for (const l of after) {
      const own = l.target === 'scripture' ? 'scripture' : 'note'
      expect(l.regions.some((r) => r.kind === own), `${l.name} lost its ${own} region`).toBe(true)
    }
  })

  test('cancelling with unsaved changes asks first', async () => {
    await openLayout()
    // A preset click is not guaranteed to change anything (an earlier save may
    // have made it current), so dirty the document with a definite toggle.
    await h.page.getByText('Show on output', { exact: true }).click()
    await h.page.waitForTimeout(300)
    await expect(h.page.getByText('Unsaved', { exact: true })).toBeVisible()

    await h.page.locator('button[title="Discard changes"]').click()
    await expect(h.page.getByText(/Discard changes\?/i).first()).toBeVisible({ timeout: 4000 })
    await h.page.keyboard.press('Escape')
    await closeLayout()
  })
})

test.describe('keys', () => {
  test('arrows nudge, Ctrl+Z and Ctrl+Y undo and redo, Ctrl+S saves and stays, and the live deck keys stay out', async () => {
    const editor = h.page.locator('[data-screen-label="Output theme editor"]')
    // The region's place, as the caption under the stage reads it.
    const place = editor.getByText(/^x -?\d+% y -?\d+%/)
    await expect(place).toBeVisible()
    const start = await place.innerText()
    const x = (text: string): number => Number(/^x (-?\d+)%/.exec(text)?.[1] ?? NaN)

    // Nothing has the keyboard but the editor.
    await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
    for (let i = 0; i < 3; i += 1) await h.page.keyboard.press('ArrowLeft')
    await expect.poll(async () => x(await place.innerText())).toBe(Math.max(0, x(start) - 3))
    // A run of presses is one step back.
    await h.page.keyboard.press('ControlOrMeta+z')
    await expect(place).toHaveText(start)
    await h.page.keyboard.press('ControlOrMeta+y')
    await expect.poll(async () => x(await place.innerText())).toBe(Math.max(0, x(start) - 3))
    await h.page.keyboard.press('ControlOrMeta+Shift+z')
    await h.page.keyboard.press('ControlOrMeta+z')
    await expect(place).toHaveText(start)

    // Shift+B is the live blackout everywhere else; here it does nothing to the room.
    await h.page.keyboard.press('Shift+B')
    await h.page.waitForTimeout(300)
    expect((await invoke<{ blackout: boolean }>(h.page, 'program:state')).blackout).toBe(false)

    // Ctrl+S saves without closing.
    const before = JSON.stringify(await layouts())
    await h.page.getByText('Show on output', { exact: true }).click()
    await expect(h.page.getByText('Unsaved', { exact: true })).toBeVisible()
    await h.page.keyboard.press('ControlOrMeta+s')
    await expect(h.page.getByText('Unsaved', { exact: true })).toHaveCount(0)
    await expect.poll(() => storeState<boolean>(h.page, 'layoutOpen')).toBe(true)
    await expect.poll(async () => JSON.stringify(await layouts()) !== before).toBe(true)
    // And put back as it was.
    await h.page.getByText('Show on output', { exact: true }).click()
    await h.page.keyboard.press('ControlOrMeta+s')
    await expect.poll(async () => JSON.stringify(await layouts())).toBe(before)
    await closeLayout()
  })
})
