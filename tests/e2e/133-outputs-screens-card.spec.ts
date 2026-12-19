/**
 * Settings → Outputs › Screens tab: the controls spec 133-outputs-display-card
 * does not already cover — Default themes, the sample screens (the assistant's, with no button of their own), the
 * right-click menu, a stage output's own controls, and the background
 * colour picker.
 *
 * One real bug lives here too: the background swatch sent a settings write
 * and a new ProgramState to every window on every drag tick, the same flood
 * the name field (OutputName, in OutputsCard.tsx) was fixed for.
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, pickTheme, type Harness } from './helpers'
import type { Output, ProgramState, Theme } from '../../src/shared/types'

let h: Harness

/** Everything this spec writes carries this prefix (rule 6). */
const P = '133s'

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
    S.getState().setSettingsPage('display')
  })
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    const outputs = await invoke<Output[]>(h.page, 'program:outputs').catch(() => [])
    for (const o of outputs.filter((x) => x.windowed)) {
      await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot').catch(() => null)
    for (const t of snap?.themes ?? []) {
      if (t.id.startsWith(P)) await invoke(h.page, 'library:deleteTheme', t.id).catch(() => undefined)
    }
  }
  await h?.close()
})

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const storeState = <T,>(path: string): Promise<T> =>
  h.page.evaluate(
    (p) =>
      p
        .split('.')
        .reduce<unknown>(
          (acc, key) => (acc as Record<string, unknown>)?.[key],
          (window as unknown as { __STORE__: { getState: () => unknown } }).__STORE__.getState()
        ),
    path
  ) as Promise<T>

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms
  let last = await read()
  while (Date.now() < deadline) {
    last = await read()
    if (ok(last)) return last
    await h.page.waitForTimeout(100)
  }
  throw new Error(`${what}: last saw ${JSON.stringify(last)}`)
}

const placeholder = async (name: string, opts: Partial<Output> = {}): Promise<Output> => {
  const o = await invoke<Output>(h.page, 'program:addOutput', name, null, { windowed: true })
  if (Object.keys(opts).length) await invoke(h.page, 'program:updateOutput', o.id, opts)
  return { ...o, ...opts }
}

// `data-output` marks both the monitor-grid tile and the control block below
// it; `.last()` is the block, matching 41-multi-output's own convention.
const block = (id: string) => h.page.locator(`[data-output="${id}"]`).last()

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string, what: string): Promise<Page> {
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
  throw new Error(`the window for ${what} never opened`)
}

const paintedText = (win: Page): Promise<string> => win.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim())

/* --------------------------------------------------------------- tests */

test('Default themes: the Scripture theme changes what an output with no theme of its own falls back to', async () => {
  const out = await placeholder(`${P} fallback screen`)
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-scripture')!
  // The shipped default sets the reference in a box of its own; the alt has
  // none, so the reference goes under the words, and which one is painted is
  // unambiguous.
  const alt: Theme = { ...base, id: `${P}-alt-scripture`, name: `${P} No reference box`, system: false, textSlots: [] }
  await invoke(h.page, 'library:saveTheme', alt)

  const select = h.page.locator('[data-default-theme="scripture"]')
  await expect(select).toBeVisible()
  await expect(select).toHaveAttribute('data-value', base.id)

  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  const win = await awaitWindow(out.id, 'the fallback screen')

  await pickTheme(h.page, select, 'Scripture', alt.name)
  await expect(select).toHaveAttribute('data-value', alt.id)
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    verses: [{ book: 'John', chapter: 3, verse: 16, text: `${P} loved the world` }],
    ref: 'John 3:16',
    translation: 'KJV'
  })
  await until(() => paintedText(win), (t) => t.includes('loved the world — John 3:16'), 'the Scripture theme never changed the default fallback')

  await pickTheme(h.page, select, 'Scripture', base.name)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    verses: [{ book: 'John', chapter: 3, verse: 16, text: `${P} loved the world` }],
    ref: 'John 3:16',
    translation: 'KJV'
  })
  await until(
    () => paintedText(win),
    (t) => t.includes('John 3:16 (KJV)') && !t.includes('— John 3:16'),
    'switching back to the shipped default never reached the output'
  )

  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await invoke(h.page, 'program:removeOutput', out.id)
  await invoke(h.page, 'library:deleteTheme', alt.id)
})

test('Default themes: the AI notes theme changes what an output with no notes theme of its own falls back to', async () => {
  const out = await placeholder(`${P} notes screen`)
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-notes')!
  // The shipped default leaves out what the note is; the alt has a Title box for it.
  const alt: Theme = {
    ...base,
    id: `${P}-alt-notes`,
    name: `${P} With kind`,
    system: false,
    textSlots: [
      ...(base.textSlots ?? []),
      { id: `${P}-alt-notes-title`, name: 'Title', style: base.textStyle, rect: { x: 120, y: 640, w: 1680, h: 80 }, sampleText: 'Key point' }
    ]
  }
  await invoke(h.page, 'library:saveTheme', alt)

  const select = h.page.locator('[data-default-theme="notes"]')
  await expect(select).toBeVisible()
  await expect(select).toHaveAttribute('data-value', base.id)

  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  const win = await awaitWindow(out.id, 'the notes screen')
  const note = { id: `${P}-note`, text: `${P} grace is not earned`, type: 'point', at: Date.now(), starred: false, shared: false }

  await pickTheme(h.page, select, 'AI notes', alt.name)
  await expect.poll(() => invoke<{ display: { notesLayoutId: string } }>(h.page, 'settings:get').then((s) => s.display.notesLayoutId)).toBe(alt.id)
  await invoke(h.page, 'program:show', { type: 'note', note })
  await until(() => paintedText(win), (t) => t.includes('grace is not earned') && t.includes('Key point'), 'the AI notes theme never changed the default fallback')

  await pickTheme(h.page, select, 'AI notes', base.name)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:show', { type: 'note', note })
  await until(() => paintedText(win), (t) => t.includes('grace is not earned') && !t.includes('Key point'), 'switching back to the shipped default never reached the output')

  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await invoke(h.page, 'program:removeOutput', out.id)
  await invoke(h.page, 'library:deleteTheme', alt.id)
})

test('Automatic slides: Clear after is saved as typed, held to its range, and reads "off" at 0', async () => {
  const field = h.page.locator('input[title="Clear after (0–3600)"]')
  const saved = () => invoke<{ display: { autoClearSeconds: number } }>(h.page, 'settings:get').then((s) => s.display.autoClearSeconds)
  const unit = h.page.locator('section').filter({ has: h.page.getByText('Automatic slides', { exact: true }) }).last()

  await field.fill('45')
  await field.press('Enter')
  await until(saved, (v) => v === 45, 'Clear after never saved what was typed')
  await expect(unit).toContainText('seconds')

  await field.fill('99999')
  await field.press('Enter')
  await until(saved, (v) => v === 3600, 'Clear after was not held to 3600')

  await field.fill('0')
  await field.press('Enter')
  await until(saved, (v) => v === 0, 'Clear after never took 0')
  await expect(unit).toContainText('off')

  await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 120 } })
})

test('B6: a screen’s Edit scripture theme opens the theme it sets verses in, its own or else the default', async () => {
  /*
   * The scripture theme editor is gone: verses are set in themes, edited in
   * the theme editor like any other. The right-click entry opens the one this
   * screen uses, and never one a screen edited before it.
   */
  const out = await placeholder(`${P} edited screen`)
  const editIt = async (): Promise<void> => {
    await block(out.id).click({ button: 'right', position: { x: 8, y: 8 } })
    const menu = h.page.locator('[role="menu"]').last()
    await menu.getByRole('menuitem', { name: `Edit “${out.name}” scripture theme…` }).click()
  }
  const closeEditor = (): Promise<void> =>
    h.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: Record<string, unknown>) => void } } }).__STORE__
        .getState()
        .setOverlay({ editorOpen: false })
    )

  // None of its own: the default.
  await editIt()
  await expect.poll(() => storeState<boolean>('editorOpen')).toBe(true)
  expect(await storeState<string | null>('editorThemeId')).toBe((await program()).scriptureLayoutId ?? 'layout-scripture')
  await closeEditor()
  await expect.poll(() => storeState<boolean>('editorOpen')).toBe(false)

  // Its own: that one.
  await invoke(h.page, 'program:updateOutput', out.id, { scriptureLayoutId: 'layout-scripture-lower-third' })
  await editIt()
  await expect.poll(() => storeState<string | null>('editorThemeId')).toBe('layout-scripture-lower-third')
  await closeEditor()

  await invoke(h.page, 'program:removeOutput', out.id)
})

test('the sample screens: no button of their own; set up (as the assistant does) they are the four standard screens, and twice does not double them', async () => {
  await expect(h.page.getByRole('button', { name: 'Identify' }), 'the Screens tab is not showing').toBeVisible()
  await expect(h.page.getByRole('button', { name: 'Set up sample screens' })).toHaveCount(0)
  const before = (await program()).outputs.length
  await invoke(h.page, 'program:setupScreens')
  await until(() => program().then((p) => p.outputs.length), (n) => n >= before + 4, 'setting up the sample screens never added screens')
  const names = (await program()).outputs.map((o) => o.name)
  for (const n of ['Stage', 'Confidence monitor', 'Livestream', 'Audience']) expect(names).toContain(n)

  const afterFirst = (await program()).outputs.length
  await invoke(h.page, 'program:setupScreens')
  await h.page.waitForTimeout(500)
  expect((await program()).outputs.length, 'running it again must update, not duplicate, the four screens').toBe(afterFirst)

  for (const n of ['Stage', 'Confidence monitor', 'Livestream', 'Audience']) {
    const o = (await program()).outputs.find((x) => x.name === n)!
    await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
  }
})

test('right-click Turn off/on and Black out/End blackout drive the same switches their rows do', async () => {
  const out = await placeholder(`${P} menu screen`)
  const openMenu = () => block(out.id).click({ button: 'right', position: { x: 8, y: 8 } })
  const menu = () => h.page.locator('[role="menu"]').last()

  await openMenu()
  await menu().getByRole('menuitem', { name: 'Turn off' }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.enabled), (v) => v === false, 'Turn off never disabled the output')

  await openMenu()
  await menu().getByRole('menuitem', { name: 'Turn on' }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.enabled), (v) => v === true, 'Turn on never re-enabled the output')

  await openMenu()
  await menu().getByRole('menuitem', { name: 'Black out' }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.blackout), (v) => v === true, 'Black out never set it')

  await openMenu()
  await menu().getByRole('menuitem', { name: 'End blackout' }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.blackout), (v) => v === false, 'End blackout never cleared it')

  await openMenu()
  await menu().getByRole('menuitem', { name: 'Remove placeholder' }).click()
  await until(() => program().then((p) => p.outputs.some((o) => o.id === out.id)), (gone) => gone === false, 'Remove placeholder never removed it')
})

test('Blackout this screen switch and the Background colour (Clear) reach the output', async () => {
  const out = await placeholder(`${P} bg screen`)
  await block(out.id).locator('[title="Blackout this screen — currently off"]').click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.blackout), (v) => v === true, 'the Blackout switch never reached the output')
  await block(out.id).locator('[title="Blackout this screen — currently on"]').click()

  const swatch = block(out.id).locator('[data-output-background]')
  await swatch.fill('#ff00aa')
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.background), (v) => v === '#ff00aa', 'the colour swatch never reached the output')

  await block(out.id).getByRole('button', { name: 'Clear' }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.background), (v) => v === null, 'Clear never removed the background')

  await invoke(h.page, 'program:removeOutput', out.id)
})

test('B13: the background colour commits once per pick, not once per drag tick', async () => {
  await h.app.evaluate(({ ipcMain }) => {
    type Handler = (e: unknown, key: string, ...args: unknown[]) => unknown
    const g = globalThis as unknown as { __calls133s?: Array<{ key: string; args: unknown[] }>; __wrapped133s?: boolean }
    g.__calls133s = []
    if (g.__wrapped133s) return
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const real = map.get('autosermon:invoke')
    if (!real) throw new Error('the invoke handler is not where the test looks for it')
    map.set('autosermon:invoke', (e, key, ...args) => {
      g.__calls133s?.push({ key, args })
      return real(e, key, ...args)
    })
    g.__wrapped133s = true
  })

  const out = await placeholder(`${P} flood screen`)
  const swatch = block(out.id).locator('[data-output-background]')

  // Several drag ticks (native `input`), then the picker closing (`change`):
  // only the last should ever be committed.
  await swatch.evaluate((el: HTMLInputElement) => {
    el.value = '#111111'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.value = '#222222'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.value = '#ff0000'
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.background), (v) => v === '#ff0000', 'the final colour never committed')

  const calls = (await h.app.evaluate(() => (globalThis as unknown as { __calls133s?: Array<{ key: string; args: unknown[] }> }).__calls133s ?? []))
    .filter((c) => c.key === 'program:updateOutput' && c.args[0] === out.id && typeof (c.args[1] as { background?: unknown })?.background === 'string')
  expect(calls.length, `expected one background commit, saw ${calls.length}`).toBe(1)

  await invoke(h.page, 'program:removeOutput', out.id)
})

test('a Stage output: the Type switch, the Stage layout select, and "Edit stage layout" all reach the real paint', async () => {
  const out = await placeholder(`${P} stage screen`)
  await block(out.id).getByRole('tab', { name: 'Stage', exact: true }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.role), (r) => r === 'stage', 'the Type switch never made it a stage screen')

  const layoutSelect = block(out.id).locator('select[title="Stage layout"]')
  await expect(layoutSelect).toBeVisible()
  await layoutSelect.selectOption('stage-countdown')
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.stageLayoutId), (v) => v === 'stage-countdown', 'the Stage layout select never reached the output')

  await invoke(h.page, 'program:updateOutput', out.id, { enabled: true })
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  const win = await awaitWindow(out.id, 'the stage screen')
  await until(
    () => win.evaluate(() => document.querySelector('[data-stage-view]')?.getAttribute('data-stage-view')),
    (v) => v === 'stage-countdown',
    'the stage window never painted the selected layout'
  )

  // Back to Audience: the same window stops painting the stage layout and paints the program.
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    verses: [{ book: 'John', chapter: 3, verse: 16, text: `${P} audience again` }],
    ref: 'John 3:16',
    translation: 'KJV'
  })
  await block(out.id).getByRole('tab', { name: 'Audience', exact: true }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.role), (r) => r === 'audience', 'the Type switch never made it an audience screen again')
  await until(
    () => win.evaluate(() => document.querySelector('[data-stage-view]') === null),
    (gone) => gone,
    'the window kept painting the stage layout after Audience'
  )
  await until(() => paintedText(win), (t) => t.includes(`${P} audience again`), 'the audience screen never painted the program')
  await expect(block(out.id).locator('select[title="Stage layout"]')).toHaveCount(0)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await block(out.id).getByRole('tab', { name: 'Stage', exact: true }).click()
  await until(() => program().then((p) => p.outputs.find((o) => o.id === out.id)?.role), (r) => r === 'stage', 'the Type switch never made it a stage screen again')

  await block(out.id).click({ button: 'right', position: { x: 8, y: 8 } })
  const menu = h.page.locator('[role="menu"]').last()
  await menu.getByRole('menuitem', { name: `Edit “${out.name}” stage layout…` }).click()
  const stageEditor = await storeState<{ layoutId: string | null; outputId: string | null }>('stageEditor')
  expect(stageEditor).toEqual({ layoutId: 'stage-countdown', outputId: out.id })

  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__.getState().closeOverlays()
  )
  await invoke(h.page, 'program:removeOutput', out.id)
})
