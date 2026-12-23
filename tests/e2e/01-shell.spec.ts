import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

test('boots into the Presentation screen with the seeded library', async () => {
  const { page } = h

  await expect(page.locator('header')).toContainText('AutoSermon')
  await expect(page.locator('main[data-screen], main')).toBeVisible()

  // The first run seeds a Sample Service so a new user has something to drive.
  const items = await storeState<unknown[]>(page, 'items')
  expect(items.length).toBeGreaterThan(0)

  const playlists = await storeState<Array<{ name: string }>>(page, 'playlists')
  expect(playlists.length).toBeGreaterThan(0)
})

test('navigates between every workspace', async () => {
  const { page } = h

  for (const screen of ['bible', 'timer', 'recorder', 'service'] as const) {
    await goTo(page, screen)
    expect(await storeState<string>(page, 'screen')).toBe(
      screen === 'bible' ? 'verses' : screen
    )
  }
})

test('opens and closes the command palette with the keyboard', async () => {
  const { page } = h

  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeHidden()
})

test('command palette finds a seeded item and opens it', async () => {
  const { page } = h

  await page.keyboard.press('ControlOrMeta+k')
  const input = page.getByPlaceholder(/Search title, artist, lyric/i)
  await input.fill('Amazing')
  await page.waitForTimeout(350)

  // Scoped to the palette's own listbox: an unscoped match also finds the
  // sidebar row of the same name sitting behind the backdrop.
  const first = page.getByRole('option', { name: /Amazing Grace/i }).first()
  await expect(first).toBeVisible()
  await first.click()

  await expect(page.getByPlaceholder(/Search title, artist, lyric/i)).toBeHidden()
})

test('toggles the assistant drawer with Shift+A', async () => {
  const { page } = h

  await page.keyboard.press('Shift+A')
  expect(await storeState<boolean>(page, 'assistantOpen')).toBe(true)
  await expect(page.getByText('Assistant', { exact: true }).first()).toBeVisible()

  await page.keyboard.press('Escape')
  expect(await storeState<boolean>(page, 'assistantOpen')).toBe(false)
})

test('settings persist across a reload', async () => {
  const { page } = h

  await invoke(page, 'settings:patch', { ui: { thumbWidth: 333 } })
  const after = await invoke<{ ui: { thumbWidth: number } }>(page, 'settings:get')
  expect(after.ui.thumbWidth).toBe(333)

  await page.reload()
  await page.waitForSelector('header')
  await page.waitForFunction(() => {
    const s = (window as unknown as { __STORE__?: { getState: () => { ready: boolean } } }).__STORE__
    return s?.getState().ready === true
  })

  const reloaded = await invoke<{ ui: { thumbWidth: number } }>(page, 'settings:get')
  expect(reloaded.ui.thumbWidth).toBe(333)
})

test('panels are resizable and the size is persisted', async () => {
  const { page } = h
  await goTo(page, 'service')

  // The screen's own handle, not the divider inside the Library tab, which comes first in the page.
  const handle = page.locator('[data-panel-group="service"] > [role="separator"]').first()
  await expect(handle).toBeVisible()

  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  if (!box) return

  const before = await page.locator('[data-panel]').first().boundingBox()

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 90, box.y + box.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(250)

  const after = await page.locator('[data-panel]').first().boundingBox()
  expect(after?.width ?? 0).toBeGreaterThan((before?.width ?? 0) + 40)

  const settings = await invoke<{ panels: Record<string, number[]> }>(page, 'settings:get')
  expect(Object.keys(settings.panels).length).toBeGreaterThan(0)
})

test('a handle let go of right after its last move keeps its size', async () => {
  const { page } = h
  await goTo(page, 'service')
  const errors: string[] = []
  const onError = (err: Error): void => void errors.push(err.message)
  page.on('pageerror', onError)

  const drag = await page.evaluate(() => {
    const group = document.querySelector('[data-panel-group="service"]')!
    const handle = group.querySelector(':scope > [role="separator"]')!
    const panel = handle.previousElementSibling as HTMLElement
    const at = handle.getBoundingClientRect()
    const before = panel.getBoundingClientRect().width
    const point = (type: string, dx: number): PointerEvent =>
      new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, clientX: at.x + dx, clientY: at.y + at.height / 2 })
    handle.dispatchEvent(point('pointerdown', 0))
    // In one task, as a quick hand's come: the move is not drawn yet when the button comes up.
    const by = before > 300 ? -45 : 45
    window.dispatchEvent(point('pointermove', by))
    window.dispatchEvent(point('pointerup', by))
    return { before, wanted: before + by }
  })

  const width = (): Promise<number> =>
    page.evaluate(() => document.querySelector('[data-panel-group="service"] > [data-panel]')!.getBoundingClientRect().width)
  await expect.poll(width).toBeCloseTo(drag.wanted, 1)
  await expect.poll(async () => (await invoke<{ panels: Record<string, number[]> }>(page, 'settings:get')).panels.leftWidth?.[0]).toBeCloseTo(drag.wanted, 1)
  // The save used to set off drawing after drawing, until React stopped it with an error.
  expect(errors).toEqual([])
  page.off('pageerror', onError)
})
