/**
 * The Messages pane, the Props pane and the Looks card: the keys, fields and
 * edge cases an operator reaches, and what the screens paint.
 *
 * 94 to 97 cover the happy paths. This covers what they leave out: a click on
 * a message that must not put it up, one that cannot go up yet, keys on both of
 * its buttons, fields with a limit, an open message changed from elsewhere,
 * saves that fail. Run against real output
 * windows (two placeholders), because what matters is what they paint.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import type { Message, Output, ProgramState, Prop, ServiceItem } from '../../src/shared/types'

let h: Harness
let userData = ''
let A: Output
const switchedOff: string[] = []

const P = '117m'
const PP = '117p'

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const upIds = async (): Promise<string[]> => ((await program()).messages ?? []).map((m) => m.id)
const library = async (): Promise<Message[]> => (await invoke<{ messages: Message[] }>(h.page, 'library:snapshot')).messages
const saved = async (id: string): Promise<Message | undefined> => (await library()).find((m) => m.id === id)

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string): Promise<Page> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = windowFor(id)
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await h.page.waitForTimeout(150)
  }
  throw new Error(`the window for ${id} never opened`)
}

const painted = (win: Page): Promise<string> => win.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))

/** A message in the Top banner, which does not scroll, so its words read plainly. */
const banner = (over: Partial<Message>): Message => ({
  id: `${P}-msg`,
  name: `${P} Message`,
  text: `${P} words`,
  themeId: 'msgtheme-top-banner',
  dismiss: 'manual',
  values: {},
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...over
})

const row = (id: string): Locator => h.page.locator(`[data-message-row="${id}"]`)
const detail = (id: string): Locator => h.page.locator(`[data-message-detail="${id}"]`)
/** A message's name: a click opens it, and closes it again. */
const opener = (id: string): Locator => row(id).locator('button[aria-expanded]').first()
/** Its Show button, which is Hide while it is up. */
const show = (id: string): Locator => row(id).getByRole('button', { name: /^(Show|Hide) / })

/**
 * Makes the main process refuse the given IPC keys, the way a full disk or a
 * locked file would, until called again with none.
 */
async function failing(keys: string[]): Promise<void> {
  await h.app.evaluate(({ ipcMain }, refused) => {
    const g = globalThis as unknown as { __faults?: { keys: Set<string> } }
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    if (!g.__faults) {
      const original = handlers.get('autosermon:invoke')
      if (!original) throw new Error('the IPC router is not installed')
      const faults = { keys: new Set<string>() }
      g.__faults = faults
      ipcMain.removeHandler('autosermon:invoke')
      ipcMain.handle('autosermon:invoke', (event, key, ...args) => {
        if (faults.keys.has(key as string)) throw new Error('Disk full')
        return original(event, key, ...args)
      })
    }
    g.__faults.keys = new Set(refused)
  }, keys)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-117m-'))
  h = await launch({ userData })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  A = await invoke<Output>(h.page, 'program:addOutput', `${P} A`, null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(A.id)
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Messages' }).click()
})

test.afterAll(async () => {
  if (h) {
    await failing([]).catch(() => undefined)
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    const props = await invoke<{ props: Prop[] }>(h.page, 'library:snapshot').then((s) => s.props).catch(() => [] as Prop[])
    for (const p of props) if (p.id.startsWith(PP)) await invoke(h.page, 'props:delete', p.id).catch(() => undefined)
  }
  await h?.close()
})

test.describe('messages', () => {
  test('a click on a message opens it and another closes it, and neither puts it up', async () => {
    // One that could go up as it is: a click used to show it, and an operator who meant to change it put it on the screens.
    const win = await awaitWindow(A.id)
    await invoke(h.page, 'messages:save', banner({}))
    await expect(opener(`${P}-msg`)).toHaveAttribute('aria-expanded', 'false')
    await opener(`${P}-msg`).click()
    await expect(detail(`${P}-msg`)).toBeVisible()
    await expect(opener(`${P}-msg`)).toHaveAttribute('aria-expanded', 'true')
    await opener(`${P}-msg`).click()
    await expect(detail(`${P}-msg`)).toHaveCount(0)
    // A double-click is one click: open, not opened and closed again.
    await opener(`${P}-msg`).dblclick()
    await expect(detail(`${P}-msg`)).toBeVisible()
    // Another opened takes its place.
    await opener('msg-announcement').click()
    await expect(detail('msg-announcement')).toBeVisible()
    await expect(detail(`${P}-msg`)).toHaveCount(0)
    await opener('msg-announcement').click()
    await h.page.waitForTimeout(400)
    expect(await upIds()).toEqual([])
    expect(await painted(win)).not.toContain(`${P} words`)
  })

  test('Show on a message with an empty fill-in opens it on that field and shows nothing', async () => {
    const win = await awaitWindow(A.id)
    expect((await saved('msg-nursery'))?.values).toEqual({})
    await show('msg-nursery').click()
    await expect(detail('msg-nursery')).toBeVisible()
    await expect(detail('msg-nursery').locator('input[aria-label="Child"]')).toBeFocused()
    await h.page.waitForTimeout(400)
    expect(await upIds()).toEqual([])
    expect(await painted(win)).not.toContain('Parent of')
    // Typed, it goes up with the name in it.
    await detail('msg-nursery').locator('input[aria-label="Child"]').fill('Sam')
    await show('msg-nursery').click()
    await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Parent of Sam, please come to the nursery')
    await invoke(h.page, 'program:clear')
  })

  test('a message with no words opens on its text instead of going up', async () => {
    await invoke(h.page, 'messages:save', banner({ id: `${P}-empty`, name: `${P} Empty`, text: '' }))
    await show(`${P}-empty`).click()
    await expect(detail(`${P}-empty`)).toBeVisible()
    await expect(detail(`${P}-empty`).getByLabel('Message text')).toBeFocused()
    expect(await upIds()).toEqual([])
  })

  test('the program refuses a message with a gap in it, however it is asked', async () => {
    const refusal = async (call: () => Promise<unknown>): Promise<string> => {
      try {
        await call()
      } catch (err) {
        return err instanceof Error ? err.message : String(err)
      }
      return ''
    }
    // Forgotten first: the test above remembered a name for it.
    await invoke(h.page, 'messages:save', { ...(await saved('msg-nursery'))!, values: {} })
    expect(await refusal(() => invoke(h.page, 'program:showMessage', 'msg-nursery'))).toContain('Fill in Child')
    expect(await refusal(() => invoke(h.page, 'program:showMessage', 'msg-nursery', { Child: '   ' }))).toContain('Fill in Child')
    expect(await refusal(() => invoke(h.page, 'program:toggleMessage', 'msg-nursery'))).toContain('Fill in Child')
    expect(await refusal(() => invoke(h.page, 'program:showMessage', `${P}-empty`))).toContain('no words')
    expect(await upIds()).toEqual([])
    // A value typed for it goes up, and is remembered for next time.
    await invoke(h.page, 'program:showMessage', 'msg-nursery', { Child: 'Eve' })
    expect(await upIds()).toEqual(['msg-nursery'])
    expect((await saved('msg-nursery'))?.values).toEqual({ Child: 'Eve' })
    // A second toggle takes it down: a message that is up never needs its values.
    expect(await invoke(h.page, 'program:toggleMessage', 'msg-nursery')).toBe(false)
    // Remembered, it goes up with nothing typed.
    expect(await invoke(h.page, 'program:toggleMessage', 'msg-nursery')).toBe(true)
    await invoke(h.page, 'program:clear')
  })

  test('Enter on a message opens and closes it, and on its Show button puts it up and takes it down; Space is the deck’s', async () => {
    await invoke(h.page, 'messages:save', banner({}))
    await expect(row(`${P}-msg`)).toBeVisible()
    const deck = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.slides.length > 2)!
    await h.page.evaluate((id) => {
      ;(window as unknown as { __STORE__: { getState: () => { setActiveItem: (i: string) => void; goLiveSlide: (i: string, at: number) => void } } }).__STORE__.getState().setActiveItem(id)
      ;(window as unknown as { __STORE__: { getState: () => { goLiveSlide: (i: string, at: number) => void } } }).__STORE__.getState().goLiveSlide(id, 0)
    }, deck.id)
    const liveSlide = async (): Promise<number | null> => {
      const c = (await program()).content
      return c?.type === 'slide' ? c.slideIndex : null
    }
    await expect.poll(liveSlide).toBe(0)

    await opener(`${P}-msg`).focus()
    await h.page.keyboard.press('Enter')
    await expect(detail(`${P}-msg`)).toBeVisible()
    await h.page.keyboard.press('Enter')
    await expect(detail(`${P}-msg`)).toHaveCount(0)
    await h.page.waitForTimeout(400)
    expect(await upIds(), 'a key on the message’s name put it up').toEqual([])
    await h.page.keyboard.press('Tab')
    await expect(show(`${P}-msg`)).toBeFocused()
    await h.page.keyboard.press('Enter')
    await expect.poll(upIds).toEqual([`${P}-msg`])
    await h.page.keyboard.press('Enter')
    await expect.poll(upIds).toEqual([])
    expect(await liveSlide()).toBe(0)

    // The key that runs the service, from here as from every other button: the
    // row used to keep it after a click, and the next Space took the message
    // down instead of moving the deck on.
    await show(`${P}-msg`).click()
    await expect.poll(upIds).toEqual([`${P}-msg`])
    await h.page.keyboard.press('Space')
    await expect.poll(liveSlide).toBe(1)
    expect(await upIds()).toEqual([`${P}-msg`])
    await opener(`${P}-msg`).click()
    await h.page.keyboard.press('Space')
    await expect.poll(liveSlide).toBe(2)
    await expect(detail(`${P}-msg`), 'Space closed the message').toBeVisible()
    await opener(`${P}-msg`).click()
    await invoke(h.page, 'program:clear')
  })

  test('the words are capped at what the library keeps, and a fill-in at its own limit', async () => {
    await opener('msg-nursery').click()
    const box = detail('msg-nursery')
    const text = box.getByLabel('Message text')
    await text.fill('x'.repeat(2000))
    await text.press('End')
    await text.press('x')
    expect((await text.inputValue()).length).toBe(2000)
    await text.fill('Parent of {Child}, please come to the nursery')
    await text.blur()
    await expect.poll(async () => (await saved('msg-nursery'))?.text).toBe('Parent of {Child}, please come to the nursery')

    const child = box.locator('input[aria-label="Child"]')
    await child.fill('y'.repeat(200))
    await child.press('End')
    await child.press('y')
    expect((await child.inputValue()).length).toBe(200)
    await child.fill('')
    await opener('msg-nursery').click()
    await expect(box).toHaveCount(0)
  })

  test('words typed and then another change are both kept', async () => {
    await invoke(h.page, 'messages:save', banner({ text: 'Old words' }))
    await opener(`${P}-msg`).click()
    const box = detail(`${P}-msg`)
    await expect(box.getByLabel('Message text')).toHaveValue('Old words')
    // The field loses focus and the theme changes in the same instant, as a click on the theme does.
    await h.page.evaluate((id) => {
      const root = document.querySelector(`[data-message-detail="${id}"]`)!
      const ta = root.querySelector('textarea') as HTMLTextAreaElement
      ta.focus()
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'New words')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      ta.blur()
      const sel = root.querySelector('select[aria-label="Theme"]') as HTMLSelectElement
      sel.value = 'msgtheme-alert'
      sel.dispatchEvent(new Event('change', { bubbles: true }))
    }, `${P}-msg`)
    await expect.poll(async () => (await saved(`${P}-msg`))?.themeId).toBe('msgtheme-alert')
    await h.page.waitForTimeout(500)
    expect((await saved(`${P}-msg`))?.text, 'the theme change saved the old words over the new ones').toBe('New words')
    await expect(box.getByLabel('Message text')).toHaveValue('New words')
    await invoke(h.page, 'messages:save', banner({ text: 'New words' }))
  })

  test('a message changed from elsewhere reaches the one open', async () => {
    const box = detail(`${P}-msg`)
    await expect(box).toBeVisible()
    const stored = (await saved(`${P}-msg`))!
    await invoke(h.page, 'messages:save', { ...stored, text: 'Hello {Who}', values: { Who: 'Ada' }, dismiss: 7 })
    await expect(box.locator('input[aria-label="Who"]')).toHaveValue('Ada')
    await expect(box.getByLabel('Seconds')).toHaveValue('7')
    await invoke(h.page, 'messages:save', { ...(await saved(`${P}-msg`))!, values: { Who: 'Bea' }, dismiss: 'manual' })
    await expect(box.locator('input[aria-label="Who"]')).toHaveValue('Bea')
    await expect(box.getByLabel('Seconds')).toBeDisabled()
    await opener(`${P}-msg`).click()
    await expect(box).toHaveCount(0)
  })

  test('a save that fails says so, and Show does not go up without the words saved', async () => {
    const win = await awaitWindow(A.id)
    await opener(`${P}-msg`).click()
    const box = detail(`${P}-msg`)
    await failing(['messages:save'])
    await box.getByLabel('Message text').fill('Typed but not saved')
    await box.getByLabel('Message text').blur()
    await expect(h.page.getByText(/Could not save/).first()).toBeVisible()
    await show(`${P}-msg`).click()
    await h.page.waitForTimeout(500)
    expect(await upIds(), 'Show put up words that were never saved').toEqual([])
    expect(await painted(win)).not.toContain('Typed but not saved')
    await failing([])
    await show(`${P}-msg`).click()
    await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Typed but not saved')
    expect((await saved(`${P}-msg`))?.text).toBe('Typed but not saved')
    await invoke(h.page, 'program:clear')
  })

  test('a rename, a delete and Clear that fail say so', async () => {
    await failing(['messages:save', 'messages:delete', 'program:clearMessages'])
    // Rename from the menu.
    await opener(`${P}-msg`).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Rename' }).click()
    await h.page.getByRole('dialog').getByRole('textbox').fill(`${P} Renamed`)
    await h.page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click()
    await expect(h.page.getByText(/Could not rename/).first()).toBeVisible()
    // Delete.
    await opener(`${P}-msg`).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Delete' }).click()
    await h.page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(h.page.getByText(/Could not delete/).first()).toBeVisible()
    // Clear, with one up.
    await failing([])
    await invoke(h.page, 'program:showMessage', `${P}-msg`)
    await failing(['program:clearMessages'])
    await h.page.locator('[data-rail-pane]').getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(h.page.getByText(/Could not clear/).first()).toBeVisible()
    await failing([])
    expect((await saved(`${P}-msg`))?.name).toBe(`${P} Message`)
    await invoke(h.page, 'program:clear')
  })

  test('Add token puts a timer, Clock and a named fill-in at the caret, and {Timer} brings the timer into the message', async () => {
    await invoke(h.page, 'messages:save', banner({ id: `${P}-insert`, name: `${P} Insert`, text: 'Welcome' }))
    await opener(`${P}-insert`).click()
    const box = detail(`${P}-insert`)
    const text = box.getByLabel('Message text')
    await expect(box.locator('[data-message-timer]'), 'a message without {Timer} shows the timer').toHaveCount(0)
    // The caption is the text box's label, not the Add token button's.
    await box.getByText('Text', { exact: true }).click()
    await expect(text).toBeFocused()
    await expect(h.page.getByRole('menuitem', { name: /^Session timer/ })).toHaveCount(0)
    // The end of the text: End on Windows and Linux; a Mac's End only scrolls, Cmd+Down moves the caret.
    await text.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'End')
    await box.getByRole('button', { name: 'Add token', exact: true }).click()
    // Every timer by its name; the Session timer's token names none.
    await h.page.getByRole('menuitem', { name: /^Session timer/ }).click()
    await expect(text).toHaveValue('Welcome{Timer}')
    await expect.poll(async () => (await saved(`${P}-insert`))?.text).toBe('Welcome{Timer}')
    // The timer the words show, with its Start, in the message: as ProPresenter's message panel.
    await expect(box.locator('[data-message-timer]')).toBeVisible()
    await expect(box.locator('[data-message-timer]').getByRole('button', { name: /^(Start|Pause) Session timer$/ })).toBeVisible()

    await box.getByRole('button', { name: 'Add token', exact: true }).click()
    await h.page.getByRole('menuitem', { name: /^Clock/ }).click()
    await expect(text).toHaveValue('Welcome{Timer}{Clock}')

    await box.getByRole('button', { name: 'Add token', exact: true }).click()
    await h.page.getByRole('menuitem', { name: 'Fill-in…', exact: true }).click()
    await expect(h.page.getByRole('dialog')).toBeVisible()
    await h.page.getByRole('dialog').getByRole('textbox').fill('Who')
    await h.page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click()
    await expect(text).toHaveValue('Welcome{Timer}{Clock}{Who}')
    await expect(box.locator('input[aria-label="Who"]')).toBeVisible()
    await expect.poll(async () => (await saved(`${P}-insert`))?.text).toBe('Welcome{Timer}{Clock}{Who}')
    await invoke(h.page, 'messages:delete', `${P}-insert`).catch(() => undefined)
  })

  test('Theme select changes the saved theme, and its picture beside it, no larger than a line of the list, is that theme', async () => {
    await invoke(h.page, 'messages:save', banner({ id: `${P}-theme`, name: `${P} Theme`, text: 'Theme words' }))
    await opener(`${P}-theme`).click()
    const box = detail(`${P}-theme`)
    const preview = box.locator('[data-message-theme]')
    await expect(preview).toContainText('Theme words')
    // It filled the pane's width, and what there is to type was below it.
    expect((await preview.boundingBox())!.width).toBeLessThan(100)

    await box.getByLabel('Theme').selectOption('msgtheme-alert')
    await expect.poll(async () => (await saved(`${P}-theme`))?.themeId).toBe('msgtheme-alert')
    // The preview is the theme just picked: still the same words, in its slide.
    await expect(preview).toContainText('Theme words')
    await invoke(h.page, 'messages:delete', `${P}-theme`).catch(() => undefined)
  })

  test('Dismiss: Manually keeps a message up; After + Seconds takes it down on its own', async () => {
    const win = await awaitWindow(A.id)
    await invoke(h.page, 'messages:save', banner({ id: `${P}-dismiss`, name: `${P} Dismiss`, text: 'Dismiss words' }))
    await opener(`${P}-dismiss`).click()
    const box = detail(`${P}-dismiss`)
    await expect(box.getByRole('tab', { name: 'Manually', exact: true })).toHaveAttribute('aria-selected', 'true')

    await box.getByRole('tab', { name: 'After', exact: true }).click()
    const seconds = box.getByLabel('Seconds', { exact: true })
    await seconds.fill('1')
    await seconds.press('Enter')
    await expect.poll(async () => (await saved(`${P}-dismiss`))?.dismiss).toBe(1)

    await show(`${P}-dismiss`).click()
    await expect.poll(() => painted(win), { timeout: 10_000 }).toContain('Dismiss words')
    expect(await upIds()).toContain(`${P}-dismiss`)
    // Nobody asked for it to come down; the timer set up when it was shown does it.
    await expect.poll(upIds, { timeout: 5_000 }).not.toContain(`${P}-dismiss`)
    await expect.poll(() => painted(win), { timeout: 5_000 }).not.toContain('Dismiss words')

    // Back to Manually: showing it again leaves it up until Hide is clicked.
    await box.getByRole('tab', { name: 'Manually', exact: true }).click()
    await expect.poll(async () => (await saved(`${P}-dismiss`))?.dismiss).toBe('manual')
    await show(`${P}-dismiss`).click()
    await expect.poll(upIds).toContain(`${P}-dismiss`)
    await h.page.waitForTimeout(1500)
    expect(await upIds(), 'a manual message came down on its own').toContain(`${P}-dismiss`)
    await expect(show(`${P}-dismiss`)).toHaveText('Hide')
    await show(`${P}-dismiss`).click()
    await expect.poll(upIds).not.toContain(`${P}-dismiss`)
    await expect.poll(() => painted(win)).not.toContain('Dismiss words')
    await invoke(h.page, 'messages:delete', `${P}-dismiss`).catch(() => undefined)
  })
})

test.describe('props', () => {
  const propOf = (id: string, name: string): Prop => ({
    id,
    name,
    slide: textSlide(`${name} words`),
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  const pane = (): Locator => h.page.locator('[data-rail-pane]')
  const tile = (id: string): Locator => pane().locator(`[data-prop-tile="${id}"]`)
  const propsLib = (): Promise<Prop[]> => invoke<{ props: Prop[] }>(h.page, 'library:snapshot').then((s) => s.props)
  const propOn = async (id: string): Promise<boolean> => ((await program()).props ?? []).some((p) => p.id === id)
  const closeOverlayEditor = (): Promise<void> =>
    h.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { closeOverlayEditor: () => void } } }).__STORE__
        .getState()
        .closeOverlayEditor()
    )

  test.beforeAll(async () => {
    await pane().locator('[role="tab"]', { hasText: 'Props' }).click()
    await invoke(h.page, 'props:save', propOf(`${PP}-alpha`, `${PP} Alpha`))
    await invoke(h.page, 'props:save', propOf(`${PP}-beta`, `${PP} Beta`))
  })

  test('Filter narrows the grid to matching names', async () => {
    await pane().getByPlaceholder('Filter').fill('Alpha')
    await expect(tile(`${PP}-alpha`)).toBeVisible()
    await expect(tile(`${PP}-beta`)).toHaveCount(0)
    await pane().getByPlaceholder('Filter').fill('')
    await expect(tile(`${PP}-beta`)).toBeVisible()
  })

  test('Grid and List switch which is pressed, and Thumbnail size resizes the grid', async () => {
    await expect(pane().getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const columnsAt = (): Promise<string> =>
      tile(`${PP}-alpha`).locator('..').evaluate((el) => getComputedStyle(el).gridTemplateColumns)
    const before = await columnsAt()
    await pane().locator('input[aria-label="Thumbnail size"]').fill('260')
    await expect.poll(columnsAt).not.toBe(before)

    await pane().getByRole('button', { name: 'List', exact: true }).click()
    await expect(pane().getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(pane().getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await expect(tile(`${PP}-alpha`)).toBeVisible()
    await pane().getByRole('button', { name: 'Grid', exact: true }).click()
  })

  test('The menu Shows, Hides, Edits, Duplicates, Renames and Deletes a prop', async () => {
    const contextMenu = (): Locator => h.page.getByRole('menu').last()
    await tile(`${PP}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Show', exact: true }).click()
    await expect.poll(() => propOn(`${PP}-alpha`)).toBe(true)
    await tile(`${PP}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Hide', exact: true }).click()
    await expect.poll(() => propOn(`${PP}-alpha`)).toBe(false)

    await tile(`${PP}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Edit', exact: true }).click()
    await expect(h.page.locator('[data-screen-label="Props editor"]')).toBeVisible()
    await closeOverlayEditor()

    const before = (await propsLib()).length
    await tile(`${PP}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
    await expect.poll(async () => (await propsLib()).length).toBe(before + 1)
    const copy = (await propsLib()).find((p) => p.id !== `${PP}-alpha` && p.id !== `${PP}-beta`)!

    await tile(copy.id).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await h.page.getByRole('dialog').getByRole('textbox').fill(`${PP} renamed`)
    await h.page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
    await expect(tile(copy.id)).toContainText(`${PP} renamed`)

    await tile(copy.id).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(async () => (await propsLib()).some((p) => p.id === copy.id)).toBe(false)
  })
})

test.describe('messages pane', () => {
  const PM = '117q'
  const pane = (): Locator => h.page.locator('[data-rail-pane]')
  const msgRow = (id: string): Locator => pane().locator(`[data-message-row="${id}"]`)
  /** Its name, which a right-click is on: under it, once it is open, are fields. */
  const msgHead = (id: string): Locator => msgRow(id).locator('button[aria-expanded]').first()
  const contextMenu = (): Locator => h.page.getByRole('menu').last()

  test.beforeAll(async () => {
    await pane().locator('[role="tab"]', { hasText: 'Messages' }).click()
    await invoke(h.page, 'messages:save', {
      id: `${PM}-alpha`,
      name: `${PM} Alpha`,
      text: `${PM} alpha words`,
      themeId: 'msgtheme-top-banner',
      dismiss: 'manual',
      values: {},
      createdAt: Date.now(),
      updatedAt: Date.now()
    } satisfies Message)
    await invoke(h.page, 'messages:save', {
      id: `${PM}-beta`,
      name: `${PM} Beta`,
      text: `${PM} beta words`,
      themeId: 'msgtheme-top-banner',
      dismiss: 'manual',
      values: {},
      createdAt: Date.now(),
      updatedAt: Date.now()
    } satisfies Message)
  })

  test('Filter narrows the list to matching names or text', async () => {
    await pane().getByPlaceholder('Filter').fill('Alpha')
    await expect(msgRow(`${PM}-alpha`)).toBeVisible()
    await expect(msgRow(`${PM}-beta`)).toHaveCount(0)
    await pane().getByPlaceholder('Filter').fill('')
    await expect(msgRow(`${PM}-beta`)).toBeVisible()
  })

  test('The menu Shows, Hides, Edits, Duplicates, Renames and Deletes a message', async () => {
    await msgHead(`${PM}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Show', exact: true }).click()
    await expect.poll(upIds).toContain(`${PM}-alpha`)
    await msgHead(`${PM}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Hide', exact: true }).click()
    await expect.poll(upIds).not.toContain(`${PM}-alpha`)

    await msgHead(`${PM}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Edit', exact: true }).click()
    await expect(h.page.locator(`[data-message-detail="${PM}-alpha"]`)).toBeVisible()

    const before = (await library()).length
    await msgHead(`${PM}-alpha`).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
    await expect.poll(async () => (await library()).length).toBe(before + 1)
    const copy = (await library()).find((m) => m.id !== `${PM}-alpha` && m.id !== `${PM}-beta` && m.name.startsWith(PM))!

    await msgHead(copy.id).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await h.page.getByRole('dialog').getByRole('textbox').fill(`${PM} renamed`)
    await h.page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
    await expect(msgRow(copy.id)).toContainText(`${PM} renamed`)

    await msgHead(copy.id).click({ button: 'right' })
    await contextMenu().getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(async () => (await library()).some((m) => m.id === copy.id)).toBe(false)
  })

  test.afterAll(async () => {
    for (const m of await library().catch(() => [] as Message[])) {
      if (m.name.startsWith(PM)) await invoke(h.page, 'messages:delete', m.id).catch(() => undefined)
    }
  })
})
