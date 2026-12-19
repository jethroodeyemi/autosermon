/**
 * Many outputs at once.
 *
 * A church rarely has one screen: a projector faces the congregation, a stage
 * display faces the platform, a television sits in the foyer. The same moment
 * of the service reaches all of them, and they rarely look the same.
 *
 * So almost everything here runs against real projection windows — several
 * live Electron BrowserWindows at once, each rendering through the same
 * ProgramView the congregation gets — and asserts on painted pixels rather
 * than on state. The distinction matters: per-output theming is a render-time
 * transform, so state alone would prove nothing about what is on the wall.
 *
 * The two regressions it exists to catch:
 *   - closing one of several outputs used to take the whole program off air,
 *     blanking the other screens mid-service;
 *   - an output's theme has to reach its own window and no other.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, invoke, launch, menuEntry, pickTheme, storeState, type Harness } from './helpers'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CANVAS, defaultTextStyle } from '../../src/shared/defaults'
import type { Output, ProgramState, Settings, Theme } from '../../src/shared/types'

let h: Harness

/** Everything this spec writes to the library carries this prefix (rule 6). */
const P = '41'

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    // Leave exactly one output behind, as a fresh install has.
    const outputs = await invoke<Output[]>(h.page, 'program:outputs').catch(() => [])
    for (const o of outputs.filter((x) => x.windowed)) {
      await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    const first = outputs.find((o) => !o.windowed)
    if (first) {
      await invoke(h.page, 'program:updateOutput', first.id, {
        name: 'Main screen',
        themeId: null,
        scriptureLayoutId: null,
        notesLayoutId: null,
        blackout: false,
        showTimer: false,
        enabled: true
      }).catch(() => undefined)
    }
    const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot').catch(() => null)
    for (const t of snap?.themes ?? []) {
      if (t.id.startsWith(P)) await invoke(h.page, 'library:deleteTheme', t.id).catch(() => undefined)
    }
  }
  await h?.close()
})

/* ------------------------------------------------------------- harness */

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/*
 * Outputs are addressed by what they ARE, never by position.
 *
 * Every monitor now has an output, so the list starts at however many screens
 * this machine has and index 1 is whichever monitor came second — not the
 * output a test just made.
 */
const monitors = async (): Promise<Output[]> => (await program()).outputs.filter((o) => !o.windowed)
/*
 * The first monitor that is switched on. With two screens or more, the one
 * AutoSermon itself runs on starts switched off so a live output never covers
 * the operator's window (program.ts, settleOperatorScreen), and waiting for
 * its window waited for one that is rightly never opened.
 */
const mainOutput = async (): Promise<Output> => {
  const all = await monitors()
  return all.find((o) => o.enabled) ?? all[0]!
}
const named = async (name: string): Promise<Output> => {
  const found = (await program()).outputs.find((o) => o.name === name)
  if (!found) throw new Error(`no output named ${name}`)
  return found
}

/** A placeholder, which is the only kind an operator can make or remove. */
const placeholder = async (name: string): Promise<Output> =>
  invoke<Output>(h.page, 'program:addOutput', name, null, { windowed: true })

/** The live window for one output, or null while it is closed. */
function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

/** Waits for an output's window to exist and finish loading. */
async function awaitWindow(id: string, name: string): Promise<Page> {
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
  throw new Error(`the window for ${name} never opened`)
}

/** Waits for an output's window to be gone. */
async function awaitNoWindow(id: string, name: string): Promise<void> {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if (!windowFor(id)) return
    await h.page.waitForTimeout(150)
  }
  throw new Error(`the window for ${name} never closed`)
}

/**
 * Waits until a window paints what is expected.
 *
 * Polls a predicate over the painted DOM rather than sleeping: it proves the
 * IPC round trip landed *and* that React committed, before anything is read.
 */
async function until<T>(win: Page, read: () => Promise<T>, ok: (v: T) => boolean, what: string): Promise<T> {
  const deadline = Date.now() + 15_000
  let last: T = await read()
  while (Date.now() < deadline) {
    last = await read()
    if (ok(last)) return last
    await win.waitForTimeout(100)
  }
  throw new Error(`${what} — last saw ${JSON.stringify(last)}`)
}

/**
 * Every background colour actually painted in a window.
 *
 * A set rather than "the biggest": the projection page letterboxes the 16:9
 * canvas inside a black page, so the largest painted box is the letterbox and
 * says nothing about the slide. Asking whether a colour is present at all is
 * both simpler and the question the assertions actually want answered.
 */
const paintedColours = (win: Page): Promise<string[]> =>
  win.evaluate(() => {
    const out = new Set<string>()
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      const bg = getComputedStyle(el).backgroundColor
      if (bg && bg !== 'rgba(0, 0, 0, 0)') out.add(bg)
    }
    return Array.from(out)
  })

/** Every run of text painted in a window, whitespace collapsed. */
const paintedText = (win: Page): Promise<string> =>
  win.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim())

const slide = (text: string): unknown => ({
  type: 'slide',
  itemId: `${P}-item`,
  slideIndex: 0,
  slide: {
    id: `${P}-slide`,
    background: { type: 'solid', value: '#101010' },
    transition: { kind: 'none', duration: 0 },
    notes: '',
    layers: [
      {
        id: `${P}-text`,
        kind: 'text',
        name: 'Body',
        rect: { x: 120, y: 300, w: 1680, h: 480 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text,
        style: { ...defaultTextStyle(), color: '#ffffff', fontSize: 90 },
        highlights: [],
        linkedKey: null
      }
    ]
  }
})

/* --------------------------------------------------------------- tests */

test.describe.configure({ mode: 'serial' })

test('the first output is created on demand and reaches the renderer', async () => {
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  expect(outputs.length).toBeGreaterThanOrEqual(1)

  // ensureOutputs() creating output one is a state change like any other; if
  // it does not publish, the settings screen that asked for it is the only
  // thing that ever learns the output exists.
  const seen = await until(
    h.page,
    () => storeState<Output[]>(h.page, 'program.outputs'),
    (v) => Array.isArray(v) && v.length >= 1,
    'the renderer store never received the first output'
  )
  expect(seen[0]!.id).toBe(outputs[0]!.id)
})

test('two outputs open two real windows, each knowing which it is', async () => {
  await invoke(h.page, 'program:setDisplay', null)
  const first = await mainOutput()
  const second = await placeholder(`${P} Foyer`)

  await invoke(h.page, 'program:setLive', true)

  const winA = await awaitWindow(first!.id, 'output one')
  const winB = await awaitWindow(second.id, 'the foyer output')
  expect(winA).not.toBe(winB)

  // Both are showing the same moment of the service.
  await invoke(h.page, 'program:show', slide(`${P} ONE SERVICE`))
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => t.includes(`${P} ONE SERVICE`), 'slide never painted')
  }
})

test('an output theme repaints its own window and no other', async () => {
  const theme: Theme = {
    id: `${P}-theme-red`,
    name: `${P} Red`,
    system: false,
    active: true,
    background: { type: 'solid', value: '#c81e1e' },
    textStyle: { ...defaultTextStyle(), color: '#ffff00', fontSize: 90 },
    layers: [],
    sampleText: 'Sample',
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await invoke(h.page, 'library:saveTheme', theme)

  const first = await mainOutput()
  const second = await named(`${P} Foyer`)
  const winA = await awaitWindow(first!.id, 'output one')
  const winB = await awaitWindow(second!.id, 'the foyer output')

  await invoke(h.page, 'program:show', slide(`${P} THEMED`))
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => t.includes(`${P} THEMED`), 'slide never painted')
  }
  const RED = 'rgb(200, 30, 30)'
  const AUTHORED = 'rgb(16, 16, 16)'
  // Both screens start on the slide as it was authored.
  expect(await paintedColours(winA)).toContain(AUTHORED)
  expect(await paintedColours(winB)).toContain(AUTHORED)

  // Theme the foyer only.
  await invoke(h.page, 'program:updateOutput', second!.id, { themeId: theme.id })

  await until(
    winB,
    () => paintedColours(winB),
    (c) => c.includes(RED),
    'the themed output never repainted in its theme colour'
  )
  // The theme replaces the authored background on that screen, not adds to it.
  expect(await paintedColours(winB)).not.toContain(AUTHORED)

  // The congregation's screen is untouched: this is the whole point.
  const onA = await paintedColours(winA)
  expect(onA).toContain(AUTHORED)
  expect(onA).not.toContain(RED)

  // And the theme's text style reached the themed window only.
  const colours = async (win: Page): Promise<string[]> =>
    win.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('*'))
        .filter((el) => el.textContent?.includes('THEMED') && el.children.length === 0)
        .map((el) => getComputedStyle(el).color)
    )
  expect((await colours(winB)).some((c) => c === 'rgb(255, 255, 0)')).toBe(true)
  expect((await colours(winA)).some((c) => c === 'rgb(255, 255, 0)')).toBe(false)

  await invoke(h.page, 'program:updateOutput', second!.id, { themeId: null })
})

test('per-output blackout cuts one screen; the program blackout cuts all', async () => {
  const first = await mainOutput()
  const second = await named(`${P} Foyer`)
  const winA = await awaitWindow(first!.id, 'output one')
  const winB = await awaitWindow(second!.id, 'the foyer output')

  await invoke(h.page, 'program:show', slide(`${P} BLACKOUT`))
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => t.includes(`${P} BLACKOUT`), 'slide never painted')
  }

  await invoke(h.page, 'program:updateOutput', second!.id, { blackout: true })
  await until(winB, () => paintedText(winB), (t) => !t.includes(`${P} BLACKOUT`), 'the foyer never went dark')
  // The congregation still sees the service.
  expect(await paintedText(winA)).toContain(`${P} BLACKOUT`)

  await invoke(h.page, 'program:updateOutput', second!.id, { blackout: false })
  await until(winB, () => paintedText(winB), (t) => t.includes(`${P} BLACKOUT`), 'the foyer never came back')

  // The program's own blackout is the one that cuts everything.
  await invoke(h.page, 'program:blackout', true)
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => !t.includes(`${P} BLACKOUT`), 'a screen stayed lit')
  }
  await invoke(h.page, 'program:blackout', false)
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => t.includes(`${P} BLACKOUT`), 'a screen never came back')
  }
})

test('a per-output timer shows on that screen alone', async () => {
  const first = await mainOutput()
  const second = await named(`${P} Foyer`)
  const winA = await awaitWindow(first!.id, 'output one')
  const winB = await awaitWindow(second!.id, 'the foyer output')

  await invoke(h.page, 'program:show', slide(`${P} TIMER`))
  await until(winB, () => paintedText(winB), (t) => t.includes(`${P} TIMER`), 'slide never painted')

  // A stage display wants the countdown; the congregation does not.
  await invoke(h.page, 'program:updateOutput', second!.id, { showTimer: true })
  const clock = /\d+:\d\d/
  await until(winB, () => paintedText(winB), (t) => clock.test(t), 'the stage display never showed the clock')
  expect(clock.test(await paintedText(winA))).toBe(false)

  await invoke(h.page, 'program:updateOutput', second!.id, { showTimer: false })
  await until(winB, () => paintedText(winB), (t) => !clock.test(t), 'the clock never came off')
})

test('a screen can refuse the countdown the program-wide switch turned on', async () => {
  /*
   * "Timer on this screen" used to be OR'd with the program-wide setting, so
   * it could only ever ADD a countdown: an operator turning it off for the
   * foyer while Settings had the timer on watched the foyer keep counting.
   * The program-wide setting is the default and writes through to every
   * output; the switch on the screen itself is the one that decides.
   */
  const first = await mainOutput()
  const second = await named(`${P} Foyer`)
  const winA = await awaitWindow(first!.id, 'output one')
  const winB = await awaitWindow(second!.id, 'the foyer output')
  await invoke(h.page, 'program:show', slide(`${P} COUNTDOWN`))
  const clock = /\d+:\d\d/

  // Turned on for everything from Settings.
  await invoke(h.page, 'settings:patch', { display: { timer: { show: true } } })
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => clock.test(t), 'the program-wide switch lit no screen')
  }

  // And off again for the foyer alone.
  await invoke(h.page, 'program:updateOutput', second!.id, { showTimer: false })
  await until(winB, () => paintedText(winB), (t) => !clock.test(t), 'the foyer would not give up the clock')
  expect(clock.test(await paintedText(winA)), 'the other screen keeps it').toBe(true)

  await invoke(h.page, 'settings:patch', { display: { timer: { show: false } } })
  for (const win of [winA, winB]) {
    await until(win, () => paintedText(win), (t) => !clock.test(t), 'the clock never came off')
  }
})

test('disabling an output closes its window without taking the program off air', async () => {
  const first = await mainOutput()
  const second = await named(`${P} Foyer`)
  await awaitWindow(first!.id, 'output one')
  await awaitWindow(second!.id, 'the foyer output')

  await invoke(h.page, 'program:updateOutput', second!.id, { enabled: false })
  await awaitNoWindow(second!.id, 'the foyer output')

  // The regression this test exists for: one window closing used to be read as
  // the operator going off air, blanking every other screen mid-service.
  const after = await program()
  expect(after.live).toBe(true)
  expect(windowFor(first!.id)).not.toBeNull()
  expect(await paintedText(windowFor(first!.id)!)).toContain(P)

  await invoke(h.page, 'program:updateOutput', second!.id, { enabled: true })
  await awaitWindow(second!.id, 'the foyer output')
  expect((await program()).live).toBe(true)
})

test('removing an output closes its window and leaves the rest live', async () => {
  const first = await mainOutput()
  const second = await named(`${P} Foyer`)
  await awaitWindow(second!.id, 'the foyer output')

  await invoke(h.page, 'program:removeOutput', second!.id)
  await awaitNoWindow(second!.id, 'the removed output')

  const after = await program()
  expect(after.outputs.some((o) => o.id === second!.id)).toBe(false)
  expect(after.live).toBe(true)
  expect(windowFor(first!.id)).not.toBeNull()
})

test('a monitor cannot be removed, only switched off', async () => {
  /*
   * A monitor's output exists because the monitor does. Deleting one would
   * have it back the moment the screen was seen again, so the way to stop
   * using a screen is to switch it off — or unplug it.
   */
  const monitor = await mainOutput()
  await expect(invoke(h.page, 'program:removeOutput', monitor.id)).rejects.toThrow(/display cannot be removed/i)
  expect((await program()).outputs.some((o) => o.id === monitor.id)).toBe(true)

  // A placeholder is the operator's own, so it can go.
  const mine = await placeholder(`${P} Temporary`)
  await invoke(h.page, 'program:removeOutput', mine.id)
  expect((await program()).outputs.some((o) => o.id === mine.id)).toBe(false)
})

test('a patch may not reassign an output id, and an unknown id is refused', async () => {
  const only = await mainOutput()
  await invoke(h.page, 'program:updateOutput', only.id, { id: 'hijacked', name: `${P} Renamed` })

  const after = (await program()).outputs.find((o) => o.id === only.id)!
  expect(after.id).toBe(only.id)
  expect(after.name).toBe(`${P} Renamed`)

  await expect(invoke(h.page, 'program:updateOutput', 'no-such-output', { name: 'x' })).rejects.toThrow(
    /no longer exists/i
  )
  await expect(invoke(h.page, 'program:removeOutput', 'no-such-output')).rejects.toThrow(/no longer exists/i)
})

test('the setup is written to settings, so it survives a restart', async () => {
  const extra = await placeholder(`${P} Stage`)
  await invoke(h.page, 'program:updateOutput', extra.id, { showTimer: true })

  const stored = await until(
    h.page,
    () => invoke<Settings>(h.page, 'settings:get').then((s) => s.display.outputs),
    (o) => Array.isArray(o) && o.some((x) => x.id === extra.id && x.showTimer),
    'the output setup never reached settings'
  )
  const saved = stored.find((o) => o.id === extra.id)!
  expect(saved.name).toBe(`${P} Stage`)
  expect(saved.showTimer).toBe(true)

  await invoke(h.page, 'program:removeOutput', extra.id)
  const afterRemoval = await until(
    h.page,
    () => invoke<Settings>(h.page, 'settings:get').then((s) => s.display.outputs),
    (o) => !o.some((x) => x.id === extra.id),
    'the removed output was never taken out of settings'
  )
  expect(afterRemoval.some((o) => o.id === extra.id)).toBe(false)
})

/* ------------------------------------------------- the operator's hands */

/*
 * Everything above drives IPC. These drive the actual controls, because a
 * feature an operator cannot reach is not a feature: the user's standing
 * requirement is that every option and button works.
 */

test('the settings card adds, renames, configures and removes a placeholder', async () => {
  // The settings screen is reached through the store, as the other specs do:
  // the gear lives in a menu whose position is not this spec's subject.
  await h.page.evaluate(() => {
    const S = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
    }).__STORE__
    S.getState().setSettingsPage('display')
  })

  // The card is the one carrying the Add button; class names are hashed by
  // CSS modules, so nothing here may depend on them.
  const card = h.page
    .locator('section')
    .filter({ has: h.page.getByRole('button', { name: /add placeholder/i }) })
    .first()
  await expect(card).toBeVisible()

  const before = (await program()).outputs.length
  await card.getByRole('button', { name: /add placeholder/i }).click()
  await until(
    h.page,
    () => program().then((p) => p.outputs.length),
    (n) => n === before + 1,
    'the Add placeholder button never added one'
  )

  // The name field writes straight through to the output.
  const added = (await program()).outputs[before]!
  // The field commits on blur, not per keystroke: a round trip on every
  // character dropped letters and moved the caret as the pushes landed.
  const nameField = card.getByLabel(`Name of ${added.name}`)
  await nameField.fill(`${P} Balcony`)
  expect(
    (await program()).outputs.find((o) => o.id === added.id)?.name,
    'typing alone must not publish a new program state'
  ).toBe(added.name)
  await nameField.press('Enter')
  await until(
    h.page,
    () => program().then((p) => p.outputs.find((o) => o.id === added.id)?.name ?? ''),
    (n) => n === `${P} Balcony`,
    'renaming an output in the card never reached the program'
  )

  // That output's own block. Class names are hashed by CSS modules, so the
  // card carries a data-output hook — the same convention as data-tour.
  const block = card.locator(`[data-output="${added.id}"]`)

  // The Enabled switch takes this screen down and brings it back.
  await block.locator('[title="Enabled — currently on"]').click()
  await until(
    h.page,
    () => program().then((p) => p.outputs.find((o) => o.id === added.id)?.enabled),
    (v) => v === false,
    'the Enabled switch never disabled the output'
  )
  await block.locator('[title="Enabled — currently off"]').click()
  await until(
    h.page,
    () => program().then((p) => p.outputs.find((o) => o.id === added.id)?.enabled),
    (v) => v === true,
    'the Enabled switch never re-enabled the output'
  )

  // Its timer switch is per-screen, and reaches the output it belongs to.
  await block.locator('[title="Timer on this screen — currently off"]').click()
  await until(
    h.page,
    () => program().then((p) => p.outputs.find((o) => o.id === added.id)?.showTimer),
    (v) => v === true,
    'the per-screen timer switch never reached the output'
  )

  // Removing it takes the count back, and the last one left cannot be removed.
  await block.getByRole('button', { name: /^remove$/i }).click()
  await until(
    h.page,
    () => program().then((p) => p.outputs.length),
    (n) => n === before,
    'the Remove button never removed the output'
  )
  // Only a placeholder offers Remove: a monitor's output exists because the
  // monitor does, so the last one — a monitor — has no Remove to press.
  const left = (await program()).outputs
  // (The screen's own settings only: the Looks card above has a Remove of its own.)
  if (left.length === 1 && !left[0]!.windowed) {
    await expect(card.locator(`[data-output="${left[0]!.id}"]`).getByRole('button', { name: /^remove$/i })).toHaveCount(0)
  }
})

test('the live look chooses a monitor’s theme, and right-clicking its settings edits its own scripture theme', async () => {
  /*
   * The slide theme could only be set by "Set up four screens", though every
   * output has one; it is the look's now (Settings › Looks), chosen from the
   * theme categories. Right-clicking a screen's settings opened the theme
   * editor without saying which screen, and offered a Remove that a monitor
   * always refuses.
   */
  await h.page.evaluate(() => {
    const S = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
    }).__STORE__
    S.getState().setSettingsPage('display')
  })
  const monitor = await mainOutput()
  const block = h.page.locator(`[data-output="${monitor.id}"]`).last()
  await expect(block).toBeVisible()

  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  // One of the slide themes that ship, filed in System.
  const theme = snap.themes.find((t) => t.active && t.system && !t.categoryId)!
  const slideTheme = h.page.locator(`[data-layers-matrix] [data-look-theme="themeId"][data-screen="${monitor.id}"]`)
  await expect(slideTheme).toHaveAttribute('title', `Theme on ${monitor.name}`)
  await pickTheme(h.page, slideTheme, 'System', theme.name)
  await until(
    h.page,
    () => program().then((p) => p.outputs.find((o) => o.id === monitor.id)?.themeId ?? null),
    (id) => id === theme.id,
    'the Slide theme choice never reached the output'
  )
  await slideTheme.click()
  await menuEntry(h.page, 'As designed').click()
  await until(
    h.page,
    () => program().then((p) => p.outputs.find((o) => o.id === monitor.id)?.themeId ?? null),
    (id) => id === null,
    'As designed never cleared the slide theme'
  )

  // A screen's verses are set in a theme like any other, so its entry opens the theme editor, on that screen's.
  const own = snap.themes.find((t) => t.categoryId === 'category-scripture' && t.id !== 'layout-scripture')!
  await invoke(h.page, 'program:updateOutput', monitor.id, { scriptureLayoutId: own.id })
  await expect
    .poll(() => storeState<Output[]>(h.page, 'program.outputs').then((all) => all?.find((o) => o.id === monitor.id)?.scriptureLayoutId ?? null))
    .toBe(own.id)

  await block.click({ button: 'right', position: { x: 8, y: 8 } })
  const menu = h.page.locator('[role="menu"]').last()
  await expect(menu).toBeVisible()
  await expect(menu, 'a monitor cannot be removed, so it must not be offered').not.toContainText('Remove')
  await menu.getByText(`Edit “${monitor.name}” scripture theme…`).click()
  await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
  expect(await storeState<string | null>(h.page, 'editorThemeId'), 'the editor must open on that screen’s scripture theme').toBe(own.id)
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { closeOverlays: () => void } } }).__STORE__
      .getState()
      .closeOverlays()
  )
  await invoke(h.page, 'program:updateOutput', monitor.id, { scriptureLayoutId: null })
})

test('the output menu lists every screen by its name, monitors and placeholders alike', async () => {
  /*
   * An output is the thing: it carries the name the operator gave it, the
   * theme that decides how content is laid out on it, and the monitor it goes
   * to. So "Audience" and "Stage" belong in this list — the monitor is a
   * detail shown beside the entry, not the entry itself.
   */
  const main = await mainOutput()
  await invoke(h.page, 'program:updateOutput', main.id, { name: `${P} Audience` })
  const spare = await placeholder(`${P} Stage view`)

  await goTo(h.page, 'service')
  await invoke(h.page, 'program:show', slide(`${P} PANEL`))

  // The separate "which output" select is gone; one menu does the job.
  await expect(h.page.locator('select[title="Which output this preview is showing"]')).toHaveCount(0)

  await h.page.locator('button', { hasText: /▾/ }).last().click()
  const menu = h.page.locator('[role="menu"]').last()

  await expect(menu, 'All outputs sits at the top').toContainText('All outputs')
  await expect(menu, 'the renamed output appears by its new name').toContainText(`${P} Audience`)
  await expect(menu, 'placeholders get their own heading').toContainText('Placeholder')
  await expect(menu, 'and the placeholder is listed by name').toContainText(`${P} Stage view`)
  await expect(menu, 'no dead "No output display" entry').not.toContainText('No output display')

  // Picking one shows it, and the button says which.
  await menu.getByText(`${P} Stage view`, { exact: false }).first().click()
  await expect(h.page.locator('button', { hasText: `${P} Stage view` }).first()).toBeVisible()

  await invoke(h.page, 'program:removeOutput', spare.id)
  await invoke(h.page, 'program:updateOutput', main.id, { name: 'Main screen' })
})

test('each output paints the scripture theme it was given', async () => {
  const first = await mainOutput()
  const second = await placeholder(`${P} Alt theme`)
  await invoke(h.page, 'program:setLive', true)
  const winA = await awaitWindow(first!.id, 'output one')
  const winB = await awaitWindow(second.id, 'the alt-theme output')

  // A theme with a box for the reference, against one with none, which puts it under the verse.
  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-scripture')!
  expect(base.textSlots?.some((slot) => slot.name === 'Reference'), 'the theme that ships has a Reference box').toBe(true)
  const boxed: Theme = { ...base, id: `${P}-theme-boxed`, name: `${P} Reference boxed`, system: false }
  const under: Theme = { ...base, id: `${P}-theme-under`, name: `${P} Reference under`, system: false, textSlots: [] }
  await invoke(h.page, 'library:saveTheme', boxed)
  await invoke(h.page, 'library:saveTheme', under)

  await invoke(h.page, 'program:updateOutput', first!.id, { scriptureLayoutId: under.id })
  await invoke(h.page, 'program:updateOutput', second.id, { scriptureLayoutId: boxed.id })

  await invoke(h.page, 'program:show', {
    type: 'scripture',
    verses: [{ book: 'John', chapter: 3, verse: 16, text: `${P} For God so loved the world` }],
    ref: 'John 3:16',
    translation: 'KJV'
  })

  /** The words in each of a window's verse boxes: the verse's, and the reference's when it has one of its own. */
  const boxes = (win: Page): Promise<{ verse: string; reference: string | null }> =>
    win.evaluate(() => {
      const text = (sel: string): string | null => {
        const el = document.querySelector<HTMLElement>(`[data-program-content] ${sel}`)
        return el ? el.innerText.replace(/\s+/g, ' ').trim() : null
      }
      return { verse: text('[data-slide-layer^="scripture:text:"]') ?? '', reference: text('[data-slide-layer^="scripture:reference:"]') }
    })

  /*
   * Poll the screen whose theme TAKES AWAY the reference's box, not the one
   * that has it.
   *
   * A new theme only reaches the projection windows on `library:changed`,
   * which the library emits after its debounced write. Until then both windows
   * fall back to the default scripture theme — which has a Reference box, so
   * "winB has a reference box" would pass on the fallback alone and prove
   * nothing. winA losing it cannot happen by fallback.
   */
  const a = await until(
    winA,
    () => boxes(winA),
    (b) => b.reference === null && b.verse.includes('— John 3:16 (KJV)'),
    'the theme with no Reference box never reached output one'
  )
  expect(a.verse, 'the reference under the verse').toContain(`${P} For God so loved the world`)
  // The same verse, set in two different themes, on two screens at once.
  const b = await until(winB, () => boxes(winB), (v) => v.reference === 'John 3:16 (KJV)', 'the boxed theme never showed the reference in its box')
  expect(b.verse).toContain(`${P} For God so loved the world`)
  expect(b.verse, 'the reference has a box of its own').not.toContain('John 3:16')

  await invoke(h.page, 'program:removeOutput', second.id)
  await invoke(h.page, 'program:updateOutput', first!.id, { scriptureLayoutId: null })
  await invoke(h.page, 'library:deleteTheme', boxed.id).catch(() => undefined)
  await invoke(h.page, 'library:deleteTheme', under.id).catch(() => undefined)
})

test('a monitor whose id changed comes back as one screen, not two; an unplugged screen waits, disconnected', async () => {
  /*
   * Windows hands a monitor a new display id across a reboot, a driver update
   * or a cable swap. The app used to read the stored output as pointing at
   * nothing, leave it in the list, and create a SECOND output for the same
   * physical screen — so "Display 1" appeared twice in the output menu and in
   * Settings, one themed and one not, and the operator had no way to tell
   * which one their theme was on.
   *
   * A screen remembers its monitor by name and size, so the monitor coming
   * back under another id takes its own screen again. A screen whose monitor
   * is not plugged in at all is kept, whatever it has on it, shown as
   * disconnected: it used to be dropped at launch unless it carried a theme,
   * so a projector unplugged at home lost its setup by Sunday.
   *
   * The stored setup is edited on disk between launches because that is
   * exactly what a display-id change looks like to the app: a settings file
   * whose ids no longer match the hardware.
   */
  await invoke(h.page, 'program:setLive', false)
  const themed = await placeholder(`${P} Id churn`)
  await invoke(h.page, 'program:updateOutput', themed.id, { name: `${P} Themed screen` })

  const before = await invoke<Output[]>(h.page, 'program:outputs')
  const real = before.find((o) => !o.windowed && o.displayId !== null)
  test.skip(!real, 'this machine reports no monitors')
  expect(real!.monitor, 'a screen on a monitor remembers it').toMatchObject({ label: expect.any(String), width: expect.any(Number) })

  const profile = h.userData
  await h.app.close()

  const file = join(profile, 'settings.json')
  const saved = JSON.parse(readFileSync(file, 'utf8')) as Settings
  const stored = saved.display.outputs
  const mine = stored.find((o) => o.id === real!.id)!
  const away = (label: string): Output['monitor'] => ({ label, width: 1280, height: 720 })

  saved.display.outputs = [
    // The real monitor's screen, stored under an id the monitor no longer has.
    ...stored.map((o) => (o.id === mine.id ? { ...o, name: `${P} Renumbered`, displayId: 987650 } : o)),
    // Three whose monitors are not plugged in: themed, bare, and a stage screen.
    { ...mine, id: `${P}-ghost-themed`, name: `${P} Ghost themed`, displayId: 987654, themeId: `${P}-theme`, monitor: away(`${P} Projector`) },
    { ...mine, id: `${P}-ghost-bare`, name: `${P} Ghost bare`, displayId: 987655, themeId: null,
      scriptureLayoutId: null, notesLayoutId: null, monitor: away(`${P} Foyer TV`) },
    { ...mine, id: `${P}-ghost-stage`, name: `${P} Ghost stage`, displayId: 987656, themeId: null,
      scriptureLayoutId: null, notesLayoutId: null, role: 'stage', stageLayoutId: null, monitor: away(`${P} Stage TV`) }
  ]
  writeFileSync(file, JSON.stringify(saved, null, 2), 'utf8')

  h = await launch({ userData: profile })
  const after = await invoke<Output[]>(h.page, 'program:outputs')

  // No monitor is claimed twice: that is the bug, stated directly.
  const onMonitors = after.filter((o) => !o.windowed && o.displayId !== null && o.displayId < 900000).map((o) => o.displayId)
  expect(
    new Set(onMonitors).size,
    `two outputs claim the same monitor: ${JSON.stringify(after.map((o) => [o.name, o.displayId]))}`
  ).toBe(onMonitors.length)

  // The renumbered monitor took its own screen back, settings and all; no second screen was made for it.
  expect(after.find((o) => o.id === mine.id)).toMatchObject({ name: `${P} Renumbered`, displayId: real!.displayId })
  expect(after.filter((o) => o.displayId === real!.displayId)).toHaveLength(1)

  // The unplugged ones wait, disconnected, with what they had.
  expect(after.find((o) => o.id === `${P}-ghost-themed`)).toMatchObject({ displayId: 987654, themeId: `${P}-theme` })
  expect(after.find((o) => o.id === `${P}-ghost-bare`), 'an unplugged screen was thrown away').toMatchObject({ displayId: 987655 })
  expect(after.find((o) => o.id === `${P}-ghost-stage`), 'an unplugged stage screen was thrown away').toMatchObject({ role: 'stage' })

  // The placeholder is untouched by any of this.
  expect(after.find((o) => o.id === themed.id)?.name).toBe(`${P} Themed screen`)

  // Settings shows them as disconnected, and one whose monitor is gone for good is removed there.
  await h.page.evaluate(() => {
    const S = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
    }).__STORE__
    S.getState().setSettingsPage('display')
  })
  const tile = h.page.locator(`[data-disconnected][data-output="${P}-ghost-bare"]`)
  await expect(tile).toBeVisible()
  await expect(tile).toContainText('Disconnected')
  await expect(tile).toContainText(`${P} Foyer TV`)
  await tile.click({ button: 'right' })
  const menu = h.page.locator('[role="menu"]').last()
  await menu.getByText('Remove screen', { exact: true }).click()
  await expect.poll(async () => (await invoke<Output[]>(h.page, 'program:outputs')).some((o) => o.id === `${P}-ghost-bare`)).toBe(false)

  // A connected monitor still cannot be removed, only switched off.
  await expect(invoke(h.page, 'program:removeOutput', mine.id)).rejects.toThrow(/connected display cannot be removed/)

  await invoke(h.page, 'program:updateOutput', mine.id, { name: real!.name })
  await invoke(h.page, 'program:removeOutput', themed.id)
  await invoke(h.page, 'program:removeOutput', `${P}-ghost-themed`)
  await invoke(h.page, 'program:removeOutput', `${P}-ghost-stage`)
})

test('the screen AutoSermon itself is on starts switched off, every launch', async () => {
  /*
   * Every monitor becomes an output, so the operator's own screen does too —
   * and going live dropped a frameless always-on-top window over the app they
   * were driving it from. It must be off on a fresh profile and off again
   * after a restart, whatever they set during the last service.
   */
  const monitorList = await invoke<Array<{ id: number }>>(h.page, 'program:displays')
  test.skip(monitorList.length < 2, 'needs a second monitor to have an operator screen to spare')

  const here = await h.app.evaluate(async ({ screen, BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible())
    return main ? screen.getDisplayMatching(main.getBounds()).id : null
  })
  expect(here, 'could not tell which screen the app is on').not.toBeNull()

  const mine = (await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.displayId === here)
  expect(mine, 'the operator screen has no output at all').toBeDefined()
  expect(mine!.enabled, 'the app would cover the screen it is being driven from').toBe(false)

  // The operator turns it on deliberately, and it is off again next launch.
  await invoke(h.page, 'program:updateOutput', mine!.id, { enabled: true })
  expect((await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.id === mine!.id)!.enabled).toBe(true)

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })

  const after = (await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.id === mine!.id)
  expect(after!.enabled, 'the operator screen came back switched on after a restart').toBe(false)
})

test('Escape on one screen switches that screen off, not the whole program', async () => {
  /*
   * The output window is frameless and always on top. Escape used to take the
   * entire program off air, so an operator clearing the window that had
   * landed on their own monitor also blanked the wall the congregation was
   * reading from.
   */
  const stage = await placeholder(`${P} Esc stage`)
  const other = await placeholder(`${P} Esc other`)
  await invoke(h.page, 'program:setLive', false)
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: o.id === stage.id || o.id === other.id })
  }
  await invoke(h.page, 'program:setLive', true)

  const win = await awaitWindow(stage.id, `${P} Esc stage`)
  await awaitWindow(other.id, `${P} Esc other`)

  // The press closes the page it lands on, so the call itself may not resolve.
  await win.keyboard.press('Escape').catch(() => undefined)
  await awaitNoWindow(stage.id, `${P} Esc stage`)

  const after = await program()
  expect(after.live, 'Escape on one screen took the whole program off air').toBe(true)
  expect(after.outputs.find((o) => o.id === stage.id)!.enabled).toBe(false)
  expect(after.outputs.find((o) => o.id === other.id)!.enabled).toBe(true)
  expect(windowFor(other.id), 'the other screen went dark too').not.toBeNull()

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:removeOutput', stage.id)
  await invoke(h.page, 'program:removeOutput', other.id)
})

test('switching the last screen off takes the program off air rather than lying', async () => {
  const only = await placeholder(`${P} Last one`)
  await invoke(h.page, 'program:setLive', false)
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: o.id === only.id })
  }
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(only.id, `${P} Last one`)

  await invoke(h.page, 'program:updateOutput', only.id, { enabled: false })
  expect((await program()).live, 'on air with every screen off is a pill with nothing behind it').toBe(false)

  await invoke(h.page, 'program:removeOutput', only.id)
})

test('a configured set of screens comes back after a restart', async () => {
  // Everything so far has proved the setup reaches settings. This proves it
  // comes back through the file, which is what an operator who spent Saturday
  // on three screens is relying on when Sunday starts.
  await invoke(h.page, 'program:setLive', false)
  const stage = await placeholder(`${P} Restart stage`)
  await invoke(h.page, 'program:updateOutput', stage.id, { showTimer: true, blackout: true, enabled: false })
  await until(
    h.page,
    () => invoke<Settings>(h.page, 'settings:get').then((s) => s.display.outputs.length),
    (n) => n >= 2,
    'the setup never reached settings before the restart'
  )

  const profile = h.userData
  await h.app.close()

  // Same profile, new process.
  h = await launch({ userData: profile })
  const after = await invoke<Output[]>(h.page, 'program:outputs')
  const back = after.find((o) => o.id === stage.id)

  expect(back, 'the second screen did not survive the restart').toBeDefined()
  expect(back!.name).toBe(`${P} Restart stage`)
  expect(back!.showTimer).toBe(true)
  // Everything about the screen comes back but its blackout: that was a moment
  // of the last service, and a screen starting black left an operator looking
  // for why nothing reached it (104-desk-fixes.spec.ts).
  expect(back!.blackout).toBe(false)
  expect(back!.enabled).toBe(false)
  expect(back!.windowed, 'a placeholder is still a placeholder after a restart').toBe(true)

  await invoke(h.page, 'program:removeOutput', stage.id)
})

/* ------------------------------------------- the controls that pick a screen */

test('picking a display actually moves the output onto it', async () => {
  /*
   * Every control that chooses a monitor goes through program:setDisplay: the
   * Program panel's display menu, the Settings monitor grid, "Second display"
   * and "No output display". It used to set a mirror field and nothing else,
   * so the window was destroyed, rebuilt on the same screen, and the operator
   * watched it flash and stay put.
   */
  const displays = await invoke<Array<{ id: number; primary: boolean; bounds: { width: number } }>>(h.page, 'program:displays')
  test.skip(displays.length === 0, 'needs at least one display')

  await invoke(h.page, 'program:setDisplay', displays[0]!.id)
  const pinned = await program()
  expect(pinned.outputs[0]!.displayId, 'the primary output must follow the pick').toBe(displays[0]!.id)
  expect(pinned.displayId, 'the published mirror follows outputs[0]').toBe(displays[0]!.id)

  /*
   * Clearing the pick is "Pick automatically": a free monitor, chosen now.
   * It must not mean "give me a movable window": those two shared the value
   * null once, which is how "No output display" turned the congregation's
   * projector into a 1280x720 window on the operator's laptop. Nor may it
   * mean "the primary display" whatever else is on it — that is the
   * operator's own screen on most desks.
   */
  await invoke(h.page, 'program:setDisplay', null)
  const auto = await program()
  expect(
    displays.map((d) => d.id),
    'picking automatically puts the output on a monitor that is connected'
  ).toContain(auto.outputs[0]!.displayId)
  expect(auto.displayId, 'and the published mirror follows it').toBe(auto.outputs[0]!.displayId)
  expect(
    auto.outputs[0]!.windowed,
    'clearing the pinned display must not turn the output into a floating window'
  ).toBe(false)
  const claims = auto.outputs.filter((o) => !o.windowed && o.displayId !== null).map((o) => o.displayId)
  expect(new Set(claims).size, 'no monitor may carry two outputs').toBe(claims.length)

  // Unpinned still means a whole screen: going live resolves one and fills it.
  // Switched on explicitly: this output sits on the screen the app itself is
  // running on, which starts off so it cannot cover the operator's workspace.
  await invoke(h.page, 'program:updateOutput', auto.outputs[0]!.id, { enabled: true })
  await invoke(h.page, 'program:setLive', true)
  const win = await awaitWindow(auto.outputs[0]!.id, 'the unpinned output')
  const full = await win.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }))
  // The whole of that display, however small: not a 1280x720 floating window.
  const screenW = displays.find((d) => d.id === auto.outputs[0]!.displayId)!.bounds.width
  expect(Math.abs(full.w - screenW), 'an unpinned output still takes a whole display').toBeLessThanOrEqual(2)
})

test('going live with every output switched off refuses instead of lying', async () => {
  await invoke(h.page, 'program:setLive', false)
  const before = (await program()).outputs
  for (const o of before) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })

  await invoke(h.page, 'program:setLive', true)
  const after = await program()

  // The On air pill and the status line both read from this flag. With every
  // screen switched off there is no window, so it must not be set.
  expect(after.live, 'on air with no output open is a blank wall and no warning').toBe(false)
  for (const o of before) expect(windowFor(o.id), `${o.name} should not have opened`).toBeNull()

  for (const o of before) await invoke(h.page, 'program:updateOutput', o.id, { enabled: true })
})

test('moving one output leaves the others painting, and stays on air', async () => {
  const first = await mainOutput()
  const second = await placeholder(`${P} Untouched`)
  await invoke(h.page, 'program:setLive', true)
  const winA = await awaitWindow(first!.id, 'output one')
  await awaitWindow(second.id, 'the untouched output')

  await invoke(h.page, 'program:show', slide(`${P} STILL HERE`))
  await until(winA, () => paintedText(winA), (t) => t.includes(`${P} STILL HERE`), 'slide never painted')

  /*
   * Relocating used to close EVERY projection window and rebuild the lot, so
   * moving one screen blanked the others for as long as a window takes to
   * create and a page takes to load. Worse, destroying the last one fired the
   * closed handler while live was still true and latched the program off air —
   * the Electron windows came back painting while every LAN browser display
   * stayed dark.
   */
  const displays = await invoke<Array<{ id: number }>>(h.page, 'program:displays')
  await invoke(h.page, 'program:setDisplay', displays[0]?.id ?? null)

  const after = await until(
    h.page,
    () => program(),
    (p) => p.live && p.outputs.some((o) => o.id === second.id),
    'the program went off air while an output was moved'
  )
  expect(after.live, 'moving a screen is not going off air').toBe(true)

  // Both surfaces are still there and still showing the service.
  const back = await awaitWindow(second.id, 'the untouched output')
  await until(back, () => paintedText(back), (t) => t.includes(`${P} STILL HERE`), 'the other screen went dark')

  await invoke(h.page, 'program:removeOutput', second.id)
})

test('a theme decides where content lands, and each output can have a different one', async () => {
  /*
   * This is what an output theme is FOR. One church wants the verse as a lower
   * third over camera on the stream, full screen on the projector, and up in
   * the top third on a foyer television with a logo underneath. Same service,
   * same verse, three shapes — decided by the theme attached to each output,
   * not by the content.
   */
  const projector = await mainOutput()
  const foyer = await placeholder(`${P} Foyer`)

  const snap = await invoke<{ themes: Theme[] }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-scripture')!

  /** The same theme with its Text box moved to a third of the frame, and its reference not seen. */
  const band = (id: string, name: string, y: number, h: number): Theme => ({
    ...base,
    id,
    name,
    system: false,
    textRect: { x: 0.06 * CANVAS.width, y: (y / 100) * CANVAS.height, w: 0.88 * CANVAS.width, h: (h / 100) * CANVAS.height },
    textSlots: (base.textSlots ?? []).map((slot) => ({ ...slot, opacity: 0 }))
  })

  const lower = band(`${P}-lower`, `${P} Lower third`, 66, 30)
  const upper = band(`${P}-upper`, `${P} Upper third`, 4, 30)
  await invoke(h.page, 'library:saveTheme', lower)
  await invoke(h.page, 'library:saveTheme', upper)

  await invoke(h.page, 'program:updateOutput', projector.id, { scriptureLayoutId: lower.id })
  await invoke(h.page, 'program:updateOutput', foyer.id, { scriptureLayoutId: upper.id })

  await invoke(h.page, 'program:setLive', true)
  const winA = await awaitWindow(projector.id, 'the projector')
  const winB = await awaitWindow(foyer.id, 'the foyer')

  await invoke(h.page, 'program:show', {
    type: 'scripture',
    verses: [
      { book: 'John', chapter: 3, verse: 16, ref: 'John 3:16', bookIndex: 43, translation: 'KJV', text: `${P} For God so loved the world` }
    ],
    ref: 'John 3:16',
    translation: 'KJV'
  })

  /** Where the painted verse sits, as a fraction of the window's height. */
  const verseAt = async (win: Page): Promise<number> =>
    win.evaluate(() => {
      // The verse's words themselves are measured, not the boxes around them.
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode())) {
        if (!(node.textContent ?? '').includes('For God so loved')) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const r = range.getBoundingClientRect()
        if (!r.height) continue
        return (r.top + r.bottom) / 2 / window.innerHeight
      }
      return -1
    })

  /*
   * Wait for each band, not the first paint. A new theme reaches the screens
   * on `library:changed`, after the library's debounced write; until then a
   * screen draws the verse with the default theme, in the middle.
   */
  const low = await until(winA, () => verseAt(winA), (v) => v > 0.55, 'the projector never put the verse in its lower third')
  const high = await until(winB, () => verseAt(winB), (v) => v > 0 && v < 0.45, 'the foyer never put the verse in its upper third')

  expect(low, 'the lower-third theme puts the verse in the bottom half').toBeGreaterThan(0.55)
  expect(high, 'the upper-third theme puts it in the top half').toBeLessThan(0.45)
  expect(
    Math.abs(low - high),
    `both outputs painted the verse in the same place (${low.toFixed(2)} vs ${high.toFixed(2)}) — ` +
      'the theme attached to an output is not deciding how that output looks'
  ).toBeGreaterThan(0.2)

  await invoke(h.page, 'program:updateOutput', projector.id, { scriptureLayoutId: null })
  await invoke(h.page, 'program:removeOutput', foyer.id)
  await invoke(h.page, 'library:deleteTheme', lower.id).catch(() => undefined)
  await invoke(h.page, 'library:deleteTheme', upper.id).catch(() => undefined)
})

test('an output window carries a Content-Security-Policy, the same one the operator window has', async () => {
  // projection.html shipped with none at all, while index.html has had one since
  // the app's first release — a gap widened by html layers, which write real
  // markup into the window with innerHTML.
  const foyer = await placeholder(`${P} CSP`)
  await invoke(h.page, 'program:setLive', true)
  const win = await awaitWindow(foyer.id, 'the csp check output')

  const csp = await win.evaluate(
    () => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null
  )
  expect(csp, 'the output window has no Content-Security-Policy').not.toBeNull()
  expect(csp).toMatch(/default-src 'self'/)
  expect(csp).toMatch(/script-src 'self'/)

  await invoke(h.page, 'program:removeOutput', foyer.id)
})

test('a movable output’s window is titled by its name, so Alt-Tab can tell two of them apart', async () => {
  const studio = await placeholder(`${P} Studio`)
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(studio.id, 'the studio output')

  const title = await h.app.evaluate(async ({ BrowserWindow }, label) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle().includes(label))
    return win?.getTitle() ?? null
  }, `${P} Studio`)
  expect(title, 'every output window is titled the same, so the taskbar cannot tell them apart').toContain(`${P} Studio`)

  await invoke(h.page, 'program:removeOutput', studio.id)
})
