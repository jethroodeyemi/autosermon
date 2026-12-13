/**
 * Stage screens: a screen that faces the platform.
 *
 * An output made a stage screen in Settings › Outputs paints a stage layout —
 * the words now and next, the clock, the timer, the stage message — instead of
 * the program. The stage message reaches stage screens and nothing else; the
 * audience's blackout leaves them showing; the layout is switched from the
 * rail's Stage tab and designed in the stage layout editor. A layout of Output
 * objects is a multiview the operator arranges, on its own screen and in the
 * Program pane. Run against real output windows, placeholders, because what
 * matters is what they paint.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { defaultStageLayouts, textSlide } from '../../src/shared/defaults'
import type {
  Output,
  ProgramState,
  ServiceItem,
  Settings,
  StageLayout,
  TextLayer,
  TimerLayer
} from '../../src/shared/types'

let h: Harness
let userData = ''
let STAGE: Output
let AUDIENCE: Output
const switchedOff: string[] = []

const P = '103'

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const outputNow = async (id: string): Promise<Output | undefined> => (await program()).outputs.find((o) => o.id === id)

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

/** The words a stage object of a kind paints, or null when there is none. */
const objectText = (win: Page, kind: string): Promise<string | null> =>
  win.evaluate((k) => {
    const el = document.querySelector<HTMLElement>(`[data-stage-object="${k}"]`)
    return el ? el.innerText.replace(/\s+/g, ' ').trim() : null
  }, kind)

const stageLayoutOn = (win: Page): Promise<string | null> =>
  win.evaluate(() => document.querySelector('[data-stage-view]')?.getAttribute('data-stage-view') ?? null)

const song: ServiceItem = {
  id: `${P}-song`,
  name: `${P} Song`,
  kind: 'song',
  color: '#8b9cf5',
  themeId: null,
  arrangement: null,
  folderId: null,
  tags: [],
  slides: [
    textSlide(`${P} first line`, { id: `${P}-s1`, group: 'Verse 1', transition: { kind: 'none', duration: 0 } }),
    textSlide(`${P} second line`, { id: `${P}-s2`, group: 'Chorus', transition: { kind: 'none', duration: 0 } }),
    textSlide(`${P} third line`, { id: `${P}-s3`, transition: { kind: 'none', duration: 0 } })
  ],
  createdAt: Date.now(),
  updatedAt: Date.now()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-103-'))
  h = await launch({ userData })
  // Nothing opens over the operator's own screens: two placeholders are the screens under test.
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  STAGE = await invoke<Output>(h.page, 'program:addOutput', `${P} Stage`, null, { windowed: true })
  AUDIENCE = await invoke<Output>(h.page, 'program:addOutput', `${P} Audience`, null, { windowed: true })
  await invoke(h.page, 'library:saveItem', song)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await awaitWindow(STAGE.id)
  await awaitWindow(AUDIENCE.id)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:stageMessage', null).catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    const shipped = defaultStageLayouts().find((l) => l.id === 'stage-countdown')
    if (shipped) await invoke(h.page, 'library:saveStageLayout', shipped).catch(() => undefined)
    for (const id of [`${P}-multiview`, `${P}-keys`, `${P}-keys-b`, `${P}-order`]) {
      await invoke(h.page, 'library:deleteStageLayout', id).catch(() => undefined)
    }
  }
  await h?.close()
})

test('every screen starts as an audience screen, and one becomes a stage screen in Settings › Outputs', async () => {
  expect(STAGE.role).toBe('audience')
  expect(AUDIENCE.role).toBe('audience')

  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } })
      .__STORE__
    S.getState().setSettingsPage('display')
  })
  // The placeholder's tile and its settings both carry the id; the settings come last.
  const block = h.page.locator(`[data-output="${STAGE.id}"]`).last()
  await expect(block).toBeVisible()
  // An audience screen takes its slide theme from the look (Settings › Looks).
  const slideTheme = h.page.locator(`[data-layers-matrix] select[data-look-theme="themeId"][data-screen="${STAGE.id}"]`)
  await expect(slideTheme).toHaveCount(1)

  await block.getByRole('tab', { name: 'Stage', exact: true }).click()
  await expect.poll(async () => (await outputNow(STAGE.id))?.role).toBe('stage')
  await expect(block.getByRole('tab', { name: 'Stage', exact: true })).toHaveAttribute('aria-selected', 'true')
  // A stage screen picks a stage layout, not the audience's looks.
  await expect(block.locator('select[title="Stage layout"]')).toHaveCount(1)
  await expect(slideTheme).toHaveCount(0)
  await expect(block.locator('[title^="Timer on this screen"]')).toHaveCount(0)
  // Saved with the screens, so it is a stage screen after a restart too.
  await expect
    .poll(async () => (await invoke<Settings>(h.page, 'settings:get')).display.outputs.find((o) => o.id === STAGE.id)?.role)
    .toBe('stage')
  // Nobody else's screen was switched.
  expect((await outputNow(AUDIENCE.id))?.role).toBe('audience')

  const stage = await awaitWindow(STAGE.id)
  const audience = await awaitWindow(AUDIENCE.id)
  // No layout chosen: the first one, Current & next.
  await expect.poll(() => stageLayoutOn(stage), { timeout: 10_000 }).toBe('stage-current-next')
  expect(await stageLayoutOn(audience)).toBeNull()
})

test('the operator’s Program preview paints the stage screen’s layout', async () => {
  await goTo(h.page, 'service')
  // All outputs: the stage screen's tile is its stage layout.
  await expect(h.page.locator(`[data-right-rail] [data-multiview] [data-stage-output="${STAGE.id}"]`)).toHaveCount(1)
  await h.page.evaluate((id) => {
    const S = (window as unknown as { __STORE__: { getState: () => { setProgramWatching: (w: string) => void } } })
      .__STORE__
    S.getState().setProgramWatching(id)
  }, STAGE.id)
  await expect(h.page.locator(`[data-right-rail] [data-stage-output="${STAGE.id}"]`)).toHaveCount(1)
  await expect(h.page.locator('[data-right-rail] [data-multiview]')).toHaveCount(0)
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setProgramWatching: (w: string) => void } } })
      .__STORE__
    S.getState().setProgramWatching('all')
  })
})

test('the Stage tab shows the stage message on the stage screen and nowhere else', async () => {
  const stage = await awaitWindow(STAGE.id)
  const audience = await awaitWindow(AUDIENCE.id)
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Stage' }).click()

  const row = h.page.locator(`[data-stage-screen="${STAGE.id}"]`)
  await expect(row).toBeVisible()
  await expect(row.locator('[data-stage-layout-name]')).toContainText('Current & next')
  // Only stage screens are listed.
  await expect(h.page.locator(`[data-stage-screen="${AUDIENCE.id}"]`)).toHaveCount(0)

  const box = h.page.locator('[data-stage-message-box]')
  await box.getByLabel('Stage message').fill(`${P} Time up`)
  await box.getByRole('button', { name: 'Show', exact: true }).click()
  await expect.poll(async () => (await program()).stageMessage?.text).toBe(`${P} Time up`)
  await expect(box).toHaveAttribute('data-stage-message-up', 'true')
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe(`${P} Time up`)

  // Show while it is up changes the words where they stand.
  await box.getByLabel('Stage message').fill(`${P} Two minutes`)
  await box.getByRole('button', { name: 'Show', exact: true }).click()
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe(`${P} Two minutes`)

  // The congregation never sees it.
  await audience.waitForTimeout(600)
  expect(await painted(audience)).not.toContain(`${P} Two minutes`)
  expect(await painted(audience)).not.toContain(`${P} Time up`)

  /*
   * An edit not yet shown stays in the box while the slides go on. The box
   * used to follow every program change, and a slide click put the words
   * that were up back over it.
   */
  const field = box.getByLabel('Stage message')
  await field.fill(`${P} Wrap up now`)
  await field.blur()
  await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 1, slide: song.slides[1] })
  await expect
    .poll(async () => {
      const content = (await program()).content
      return content?.type === 'slide' ? content.slideIndex : null
    })
    .toBe(1)
  await h.page.waitForTimeout(300)
  await expect(field).toHaveValue(`${P} Wrap up now`)
  expect((await program()).stageMessage?.text).toBe(`${P} Two minutes`)
  // Changed from elsewhere, the box follows.
  await invoke(h.page, 'program:stageMessage', `${P} From the other desk`)
  await expect(field).toHaveValue(`${P} From the other desk`)
  await invoke(h.page, 'program:stageMessage', `${P} Two minutes`)
  await expect(field).toHaveValue(`${P} Two minutes`)
})

/*
 * What is typed in the box was empty after every restart (user, Nov 2026): it
 * is kept in Settings, and the automatic "Time up" is set beside it.
 */
test('the stage message box keeps its words for the next launch, and sets the automatic message', async () => {
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Stage' }).click()
  const box = h.page.locator('[data-stage-message-box]')
  await box.getByLabel('Stage message').fill(`${P} Kept for Sunday`)
  await expect
    .poll(async () => (await invoke<{ display: { stageMessage: { text: string } } }>(h.page, 'settings:get')).display.stageMessage.text)
    .toBe(`${P} Kept for Sunday`)

  const auto = box.locator('[data-stage-message-auto]')
  await auto.getByLabel('Show automatically').check()
  await auto.getByLabel('Words shown automatically').fill(`${P} Time up`)
  await auto.getByLabel('Minutes before the timer ends').fill('1.5')
  await auto.getByLabel('Minutes before the timer ends').blur()
  await expect
    .poll(async () => (await invoke<{ display: { stageMessage: { auto: unknown } } }>(h.page, 'settings:get')).display.stageMessage.auto)
    .toEqual({ show: true, text: `${P} Time up`, seconds: 90, hide: true })
  await auto.getByLabel('Show automatically').uncheck()
})

test('the stage screen shows the slide now and the one coming', async () => {
  const stage = await awaitWindow(STAGE.id)
  const audience = await awaitWindow(AUDIENCE.id)
  await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 0, slide: song.slides[0] })

  await expect
    .poll(async () => {
      const next = (await program()).next
      return next?.type === 'slide' ? next.slide.id : null
    })
    .toBe(`${P}-s2`)
  await expect.poll(() => objectText(stage, 'current-text'), { timeout: 10_000 }).toBe(`${P} first line`)
  await expect.poll(() => objectText(stage, 'next-text'), { timeout: 10_000 }).toBe(`${P} second line`)
  await expect.poll(() => painted(audience), { timeout: 10_000 }).toContain(`${P} first line`)
  // The audience is shown the slide, not what comes after it.
  expect(await painted(audience)).not.toContain(`${P} second line`)

  // The last slide has nothing after it.
  await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 2, slide: song.slides[2] })
  await expect.poll(() => objectText(stage, 'current-text'), { timeout: 10_000 }).toBe(`${P} third line`)
  await expect.poll(() => objectText(stage, 'next-text'), { timeout: 10_000 }).toBe('')
  expect((await program()).next).toBeNull()

  await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 0, slide: song.slides[0] })
  await expect.poll(() => objectText(stage, 'current-text'), { timeout: 10_000 }).toBe(`${P} first line`)
})

test('the audience’s blackout leaves the stage screen showing; its own blackout cuts it', async () => {
  const stage = await awaitWindow(STAGE.id)
  const audience = await awaitWindow(AUDIENCE.id)
  await invoke(h.page, 'program:blackout', true)
  await expect.poll(() => painted(audience), { timeout: 10_000 }).not.toContain(`${P} first line`)
  // Still there a moment later: not merely slow to go.
  await stage.waitForTimeout(600)
  expect(await objectText(stage, 'current-text')).toBe(`${P} first line`)
  expect(await objectText(stage, 'message')).toBe(`${P} Two minutes`)
  await invoke(h.page, 'program:blackout', false)
  await expect.poll(() => painted(audience), { timeout: 10_000 }).toContain(`${P} first line`)

  // Blackout this screen, on the stage screen itself.
  await invoke(h.page, 'program:updateOutput', STAGE.id, { blackout: true })
  await expect.poll(() => objectText(stage, 'current-text'), { timeout: 10_000 }).toBeNull()
  expect(await painted(audience)).toContain(`${P} first line`)
  await invoke(h.page, 'program:updateOutput', STAGE.id, { blackout: false })
  await expect.poll(() => objectText(stage, 'current-text'), { timeout: 10_000 }).toBe(`${P} first line`)
})

test('the layout is switched from the Stage tab', async () => {
  const stage = await awaitWindow(STAGE.id)
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Stage' }).click()
  await h.page.locator(`[data-stage-layout-picker="${STAGE.id}"]`).click()
  const menu = h.page.locator('[role="menu"]').last()
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Current & next' })).toHaveAttribute('aria-checked', 'true')
  await menu.getByRole('menuitemcheckbox', { name: 'Countdown' }).click()

  await expect.poll(async () => (await outputNow(STAGE.id))?.stageLayoutId).toBe('stage-countdown')
  await expect.poll(() => stageLayoutOn(stage), { timeout: 10_000 }).toBe('stage-countdown')
  await expect.poll(() => objectText(stage, 'timer'), { timeout: 10_000 }).toMatch(/^-?\d+:\d\d/)
  expect(await objectText(stage, 'current-text')).toBeNull()
  // The message box is in this layout too.
  expect(await objectText(stage, 'message')).toBe(`${P} Two minutes`)
  await expect(h.page.locator(`[data-stage-screen="${STAGE.id}"] [data-stage-layout-name]`)).toContainText('Countdown')
  await expect
    .poll(async () => (await invoke<Settings>(h.page, 'settings:get')).display.outputs.find((o) => o.id === STAGE.id)?.stageLayoutId)
    .toBe('stage-countdown')
})

test('Hide takes the stage message down', async () => {
  const stage = await awaitWindow(STAGE.id)
  const box = h.page.locator('[data-stage-message-box]')
  await box.getByRole('button', { name: 'Hide', exact: true }).click()
  await expect.poll(async () => (await program()).stageMessage ?? null).toBeNull()
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe('')
  await expect(box.getByRole('button', { name: 'Hide', exact: true })).toBeDisabled()
})

test('the editor adds a Text object, and Save keeps it', async () => {
  const stage = await awaitWindow(STAGE.id)
  await h.page.locator('[data-rail-pane] [data-stage-edit]').click()
  const editor = h.page.locator('[data-stage-editor]')
  await expect(editor).toBeVisible()
  // Opened on the layout the stage screen is showing.
  await expect(editor.locator('[data-stage-layout="stage-countdown"]')).toHaveAttribute('aria-pressed', 'true')
  const before = await editor.locator('[data-stage-object-row]').count()

  await editor.locator('[data-stage-add="text"]').click()
  await expect(editor.locator('[data-stage-object-row]')).toHaveCount(before + 1)
  await editor.locator('[data-stage-inspector] textarea[aria-label="Text"]').fill(`${P} Hello band`)
  await expect(editor.getByText('Unsaved', { exact: true })).toBeVisible()
  // Not on the screens until it is saved.
  expect(await objectText(stage, 'text')).toBeNull()

  await editor.getByRole('button', { name: 'Save layout' }).click()
  await expect(editor).toHaveCount(0)

  const saved = async (): Promise<boolean> =>
    (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts
      .find((l) => l.id === 'stage-countdown')
      ?.objects.some((o) => o.kind === 'text' && o.text === `${P} Hello band`) ?? false
  await expect.poll(saved).toBe(true)
  await expect.poll(() => objectText(stage, 'text'), { timeout: 10_000 }).toBe(`${P} Hello band`)
  // Written to the library on disk.
  await expect
    .poll(() => {
      try {
        return readFileSync(join(userData, 'library', 'stage-layouts.json'), 'utf8').includes(`${P} Hello band`)
      } catch {
        return false
      }
    })
    .toBe(true)
})

test('Cancel throws the editor’s changes away', async () => {
  await h.page.locator('[data-rail-pane] [data-stage-edit]').click()
  const editor = h.page.locator('[data-stage-editor]')
  await expect(editor).toBeVisible()
  const before = await editor.locator('[data-stage-object-row]').count()
  await editor.locator('[data-stage-add="clock"]').click()
  await expect(editor.locator('[data-stage-object-row]')).toHaveCount(before + 1)
  await editor.getByRole('button', { name: 'Cancel' }).click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click()
  await expect(editor).toHaveCount(0)
  const clocks = (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts
    .find((l) => l.id === 'stage-countdown')
    ?.objects.filter((o) => o.kind === 'clock').length
  expect(clocks).toBe(1)
})

test('a stage screen and its layout come back after a restart', async () => {
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setStageLive', false)
  await h.page.waitForTimeout(600)
  await h.app.close()
  h = await launch({ userData })
  const back = (await program()).outputs.find((o) => o.id === STAGE.id)
  expect(back).toMatchObject({ role: 'stage', stageLayoutId: 'stage-countdown' })
  expect((await program()).outputs.find((o) => o.id === AUDIENCE.id)?.role).toBe('audience')
  const layouts = (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts
  expect(layouts.find((l) => l.id === 'stage-countdown')?.objects.some((o) => o.text === `${P} Hello band`)).toBe(true)
  expect(layouts.map((l) => l.id)).toEqual(defaultStageLayouts().map((l) => l.id))
})

test('a stage layout of Output objects is a multiview of the screens it names, on its screen and in the Program pane', async () => {
  // After the restart: off air, the stage screen on Countdown with its Text object.
  const MULTI = await invoke<Output>(h.page, 'program:addOutput', `${P} Multiview`, null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', MULTI.id, { role: 'stage' })
  await invoke(h.page, 'library:saveStageLayout', {
    id: `${P}-multiview`,
    name: `${P} Multiview`,
    background: '#000000',
    objects: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  await invoke(h.page, 'program:stageLayout', MULTI.id, `${P}-multiview`)
  await expect.poll(async () => (await outputNow(MULTI.id))?.stageLayoutId).toBe(`${P}-multiview`)
  // And the window has both, the layout and the screen on it, before its menu is read: on a slow runner the news of a call made here can lag it.
  const heard = (id: string): Promise<string | null> =>
    h.page.evaluate((outputId) => {
      type Seen = { program: { outputs: Array<{ id: string; stageLayoutId?: string | null }> }; stageLayouts: Array<{ id: string }> }
      const st = (window as unknown as { __STORE__: { getState: () => Seen } }).__STORE__.getState()
      const o = st.program.outputs.find((x) => x.id === outputId)
      return o?.stageLayoutId && st.stageLayouts.some((l) => l.id === o.stageLayoutId) ? o.stageLayoutId : null
    }, id)
  await expect.poll(() => heard(MULTI.id)).toBe(`${P}-multiview`)

  // Designed in the editor, opened for the multiview screen from the Stage tab.
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Stage' }).click()
  await h.page.locator(`[data-stage-layout-picker="${MULTI.id}"]`).click()
  await h.page.locator('[role="menu"]').last().getByRole('menuitem', { name: 'Edit layout…' }).click()
  const editor = h.page.locator('[data-stage-editor]')
  await expect(editor).toBeVisible()
  await expect(editor.locator(`[data-stage-layout="${P}-multiview"]`)).toHaveAttribute('aria-pressed', 'true')

  const picker = editor.locator('[data-stage-inspector] select[title="Output"]')
  await editor.locator('[data-stage-add="output"]').click()
  await expect(picker).toBeVisible()
  // Every screen but the one the layout is being edited for.
  await expect(picker.locator(`option[value="${AUDIENCE.id}"]`)).toHaveCount(1)
  await expect(picker.locator(`option[value="${STAGE.id}"]`)).toHaveCount(1)
  await expect(picker.locator(`option[value="${MULTI.id}"]`)).toHaveCount(0)
  // Words are not styled on a picture of a screen.
  await expect(editor.locator('[data-stage-inspector] select[title="Font family"]')).toHaveCount(0)
  await picker.selectOption(AUDIENCE.id)
  await editor.locator('[data-stage-add="output"]').click()
  await expect(editor.locator('[data-stage-object-row="output"]')).toHaveCount(2)
  await picker.selectOption(STAGE.id)
  await editor.getByRole('button', { name: 'Save layout' }).click()
  await expect(editor).toHaveCount(0)
  await expect
    .poll(async () =>
      (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts
        .find((l) => l.id === `${P}-multiview`)
        ?.objects.map((o) => [o.kind, o.outputId])
    )
    .toEqual([
      ['output', AUDIENCE.id],
      ['output', STAGE.id]
    ])

  // Live, with a slide up.
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 0, slide: song.slides[0] })
  const multi = await awaitWindow(MULTI.id)
  await awaitWindow(STAGE.id)
  await awaitWindow(AUDIENCE.id)

  const shown = (root: string, id: string): string => `${root} [data-stage-output-object="${id}"]`.trim()
  const read = (win: Page, selector: string): Promise<string | null> =>
    win.evaluate((s) => {
      const el = document.querySelector<HTMLElement>(s)
      return el ? el.innerText.replace(/\s+/g, ' ').trim() : null
    }, selector)

  // Its own window: the audience screen with the live slide, and the stage screen with its own layout.
  await expect.poll(() => read(multi, shown('', AUDIENCE.id)), { timeout: 10_000 }).toContain(`${P} first line`)
  expect(await read(multi, shown('', AUDIENCE.id))).toContain(`${P} Audience`)
  await expect.poll(() => read(multi, shown('', STAGE.id)), { timeout: 10_000 }).toContain(`${P} Hello band`)
  expect(
    await multi.evaluate(
      (id) => document.querySelector(`[data-stage-output-object="${id}"] [data-stage-view]`)?.getAttribute('data-stage-view') ?? null,
      STAGE.id
    )
  ).toBe('stage-countdown')

  // The Program pane, watching it from the menu under the preview.
  const pane = '[data-tour="program"]'
  await h.page.locator(`${pane} button[title="Output to preview"]`).click()
  await h.page.locator('[role="menu"]').last().getByRole('menuitemcheckbox', { name: `${P} Multiview` }).click()
  await expect.poll(() => h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { programWatching: string } } }).__STORE__.getState().programWatching)).toBe(MULTI.id)
  const watched = `${pane} [data-stage-output="${MULTI.id}"]`
  await expect.poll(() => read(h.page, shown(watched, AUDIENCE.id)), { timeout: 10_000 }).toContain(`${P} first line`)
  await expect.poll(() => read(h.page, shown(watched, STAGE.id)), { timeout: 10_000 }).toContain(`${P} Hello band`)
  await expect(h.page.locator(`${pane} [data-multiview]`)).toHaveCount(0)

  // And as its tile among All outputs.
  await h.page.locator(`${pane} button[title="Output to preview"]`).click()
  await h.page.locator('[role="menu"]').last().getByRole('menuitemcheckbox', { name: 'All outputs' }).click()
  const tile = `${pane} [data-multiview] [data-stage-output="${MULTI.id}"]`
  await expect.poll(() => read(h.page, shown(tile, AUDIENCE.id)), { timeout: 10_000 }).toContain(`${P} first line`)
  await expect(h.page.locator(shown(tile, STAGE.id))).toHaveCount(1)
})

/* ------------------------------------------- the editor, by hand and key */

const KEYS = `${P}-keys`
const KEYS_B = `${P}-keys-b`
const ORDER = `${P}-order`

const words = (id: string, text: string, x: number): Record<string, unknown> => ({
  id,
  kind: 'text',
  text,
  rect: { x, y: 100, w: 300, h: 150 },
  style: {},
  visible: true
})
const layoutOf = (id: string, name: string, objects: unknown[]): Record<string, unknown> => ({
  id,
  name,
  background: '#000000',
  objects,
  createdAt: Date.now(),
  updatedAt: Date.now()
})
const savedLayout = async (id: string): Promise<StageLayout | undefined> =>
  (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts.find((l) => l.id === id)

const editor = (): Locator => h.page.locator('[data-stage-editor]')
/** The objects list, top to bottom: front-most first. */
const rows = (): Promise<string[]> =>
  h.page
    .locator('[data-stage-editor] [data-stage-object-row-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-stage-object-row-id') ?? ''))
const picked = (): Promise<string[]> =>
  h.page
    .locator('[data-stage-editor] [data-stage-object-row-id][aria-selected="true"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-stage-object-row-id') ?? ''))
/** The order the canvas paints them in, back to front. */
const painted_ = (): Promise<string[]> =>
  h.page
    .locator('[data-stage-editor] [data-stage-canvas] [data-stage-view] [data-stage-object-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-stage-object-id') ?? ''))
const rect = (): Locator => editor().locator('[data-stage-rect]')
const row = (id: string): Locator => editor().locator(`[data-stage-object-row-id="${id}"] button[title]`).last()
const region = (name: string): Locator => editor().locator(`[data-stage-canvas] [aria-label="${name} region"]`)
/** The blank canvas, which takes the keyboard back from a field and clears the selection. */
const blank = async (): Promise<void> => {
  await editor().locator('[data-stage-canvas]').click({ position: { x: 4, y: 4 } })
}

test('Delete and Backspace remove what was clicked, on the canvas or in the list, and not while typing', async () => {
  await invoke(h.page, 'library:saveStageLayout', layoutOf(KEYS, `${P} Keys`, [words('k1', 'One', 100), words('k2', 'Two', 600), words('k3', 'Three', 1100)]))
  await invoke(h.page, 'library:saveStageLayout', layoutOf(KEYS_B, `${P} Keys B`, []))
  await invoke(h.page, 'library:saveStageLayout', layoutOf(ORDER, `${P} Order`, [words('o1', 'Back', 100), words('o2', 'Middle', 300), words('o3', 'Front', 500)]))
  await expect.poll(() => h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { stageLayouts: Array<{ id: string }> } } }).__STORE__.getState().stageLayouts.map((l) => l.id))).toContain(ORDER)
  await h.page.evaluate((id) => {
    const S = (window as unknown as { __STORE__: { getState: () => { openStageEditor: (id: string) => void } } }).__STORE__
    S.getState().openStageEditor(id)
  }, KEYS)
  await expect(editor().locator(`[data-stage-layout="${KEYS}"]`)).toHaveAttribute('aria-pressed', 'true')
  expect(await rows()).toEqual(['k3', 'k2', 'k1'])

  // As the operator does: something else had the keyboard (the name field), then a box was clicked.
  await editor().getByLabel('Layout name').click()
  await region('One').click()
  await expect.poll(picked).toEqual(['k1'])
  await h.page.keyboard.press('Delete')
  await expect.poll(rows).toEqual(['k3', 'k2'])

  // From the list, with Backspace.
  await row('k2').click()
  await h.page.keyboard.press('Backspace')
  await expect.poll(rows).toEqual(['k3'])

  // In a text field, Backspace is typing.
  await row('k3').click()
  const field = editor().locator('[data-stage-inspector] textarea[aria-label="Text"]')
  await field.click()
  await field.press('End')
  await h.page.keyboard.press('Backspace')
  await expect(field).toHaveValue('Thre')
  expect(await rows()).toEqual(['k3'])

  // Undo, from the canvas: the typing, then each delete.
  await blank()
  for (let i = 0; i < 3; i += 1) await h.page.keyboard.press('ControlOrMeta+z')
  await expect.poll(rows).toEqual(['k3', 'k2', 'k1'])
  await row('k3').click()
  await expect(field).toHaveValue('Three')
})

test('copy, paste, duplicate, undo and redo, select all, nudge and drag, by keys and the mouse; none reach the live deck', async () => {
  await row('k1').click()
  await h.page.keyboard.press('ControlOrMeta+c')
  await h.page.keyboard.press('ControlOrMeta+v')
  await expect.poll(async () => (await rows()).length).toBe(4)
  const [pasted] = await picked()
  expect(pasted).toBeTruthy()
  expect(pasted).not.toBe('k1')
  await expect(rect()).toContainText('x 140 y 140')

  await h.page.keyboard.press('ControlOrMeta+d')
  await expect.poll(async () => (await rows()).length).toBe(5)
  await expect(rect()).toContainText('x 180 y 180')

  await h.page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await rows()).length).toBe(4)
  await h.page.keyboard.press('ControlOrMeta+Shift+z')
  await expect.poll(async () => (await rows()).length).toBe(5)
  await h.page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await rows()).length).toBe(4)
  await h.page.keyboard.press('ControlOrMeta+y')
  await expect.poll(async () => (await rows()).length).toBe(5)

  // Nudge: 1 a press, 10 with Shift; one undo takes back a run of presses.
  await row('k2').click()
  await expect(rect()).toContainText('x 600 y 100')
  await h.page.keyboard.press('ArrowRight')
  await h.page.keyboard.press('ArrowRight')
  await h.page.keyboard.press('Shift+ArrowDown')
  await expect(rect()).toContainText('x 602 y 110')
  await h.page.keyboard.press('ControlOrMeta+z')
  await expect(rect()).toContainText('x 600 y 100')
  await h.page.keyboard.press('ControlOrMeta+y')
  await expect(rect()).toContainText('x 602 y 110')

  // A drag with the mouse, and its undo.
  const box = (await region('Two').boundingBox())!
  await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await h.page.mouse.down()
  await h.page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 45, { steps: 8 })
  await h.page.mouse.up()
  await expect(rect()).not.toContainText('x 602 y 110')
  await h.page.keyboard.press('ControlOrMeta+z')
  await expect(rect()).toContainText('x 602 y 110')

  // Shift-click adds to the selection, on the canvas and in the list.
  await region('Three').click({ modifiers: ['Shift'] })
  await expect.poll(async () => (await picked()).sort()).toEqual(['k2', 'k3'])
  await row('k1').click({ modifiers: ['Shift'] })
  await expect.poll(async () => (await picked()).sort()).toEqual(['k1', 'k2', 'k3'])

  // Select all, delete, and undo.
  await blank()
  await h.page.keyboard.press('ControlOrMeta+a')
  await expect.poll(async () => (await picked()).length).toBe(5)
  await h.page.keyboard.press('Delete')
  await expect.poll(rows).toEqual([])
  await h.page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => (await rows()).length).toBe(5)

  // The editor keeps the app's own keys to itself: Shift+B is not a blackout here.
  await blank()
  await h.page.keyboard.press('Shift+B')
  await h.page.waitForTimeout(300)
  expect((await program()).blackout).toBe(false)

  // Ctrl+S saves and stays; a copy pastes into another layout.
  await row('k1').click()
  await h.page.keyboard.press('ControlOrMeta+c')
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect(editor().getByText('Unsaved', { exact: true })).toHaveCount(0)
  await expect(editor()).toBeVisible()
  await expect.poll(async () => (await savedLayout(KEYS))?.objects.length).toBe(5)
  await editor().locator(`[data-stage-layout="${KEYS_B}"]`).click()
  await expect(editor().locator(`[data-stage-layout="${KEYS_B}"]`)).toHaveAttribute('aria-pressed', 'true')
  await blank()
  await h.page.keyboard.press('ControlOrMeta+v')
  await expect.poll(async () => (await rows()).length).toBe(1)
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect.poll(async () => (await savedLayout(KEYS_B))?.objects.map((o) => o.text)).toEqual(['One'])
})

test('dragging a row in Objects restacks, and the canvas paints in that order; so do the bracket keys', async () => {
  await editor().locator(`[data-stage-layout="${ORDER}"]`).click()
  await expect(editor().locator(`[data-stage-layout="${ORDER}"]`)).toHaveAttribute('aria-pressed', 'true')
  // Front-most at the top of the list.
  expect(await rows()).toEqual(['o3', 'o2', 'o1'])
  expect(await painted_()).toEqual(['o1', 'o2', 'o3'])

  // The back one dragged above the front one goes to the front.
  const target = editor().locator('[data-stage-object-row-id="o3"]')
  await editor().locator('[data-stage-object-row-id="o1"]').dragTo(target, { targetPosition: { x: 20, y: 3 } })
  await expect.poll(rows).toEqual(['o1', 'o3', 'o2'])
  await expect.poll(painted_).toEqual(['o2', 'o3', 'o1'])

  // The same with the keys: a step back, all the way back, all the way front.
  await row('o1').click()
  await h.page.keyboard.press('ControlOrMeta+BracketLeft')
  await expect.poll(painted_).toEqual(['o2', 'o1', 'o3'])
  await h.page.keyboard.press('ControlOrMeta+Shift+BracketLeft')
  await expect.poll(painted_).toEqual(['o1', 'o2', 'o3'])
  await h.page.keyboard.press('ControlOrMeta+Shift+BracketRight')
  await expect.poll(painted_).toEqual(['o2', 'o3', 'o1'])
  await h.page.keyboard.press('ControlOrMeta+BracketLeft')
  await expect.poll(painted_).toEqual(['o2', 'o1', 'o3'])
  await expect.poll(rows).toEqual(['o3', 'o1', 'o2'])
})

test('position, size and rotation are set in the Shape tab', async () => {
  await row('o2').click()
  const number = (label: string): Locator => editor().locator(`[data-stage-inspector] input[aria-label="${label}"]`)
  for (const [label, value] of [
    ['X', '120'],
    ['Y', '80'],
    ['Width', '640'],
    ['Height', '200'],
    ['Rotation', '15']
  ] as const) {
    await number(label).fill(value)
    await number(label).press('Enter')
  }
  await expect(rect()).toContainText('x 120 y 80 w 640 h 200')
  await expect
    .poll(() =>
      h.page.evaluate(
        () =>
          (document.querySelector('[data-stage-editor] [data-stage-canvas] [data-stage-object-id="o2"]') as HTMLElement | null)
            ?.style.transform ?? ''
      )
    )
    .toContain('rotate(15deg)')
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => {
      const o2 = (await savedLayout(ORDER))?.objects.find((o) => o.id === 'o2')
      return o2 ? [o2.rect, o2.rotation] : null
    })
    .toEqual([{ x: 120, y: 80, w: 640, h: 200 }, 15])

  // Esc clears the selection, then leaves (nothing is unsaved).
  await h.page.keyboard.press('Escape')
  await expect.poll(picked).toEqual([])
  await h.page.keyboard.press('Escape')
  await expect(editor()).toHaveCount(0)
})

test('"Stage message has text" keeps the message box off the stage screen until there is a message', async () => {
  const stage = await awaitWindow(STAGE.id)
  await invoke(h.page, 'program:stageMessage', null)
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Stage' }).click()
  await h.page.locator('[data-rail-pane] [data-stage-edit]').click()
  await expect(editor().locator('[data-stage-layout="stage-countdown"]')).toHaveAttribute('aria-pressed', 'true')
  // Shown on the screen while there is no message: an empty box.
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe('')

  await editor().locator('[data-stage-object-row="message"] button[title]').last().click()
  await editor().locator('[data-stage-inspector] select[title="Shown"]').selectOption('all')
  await editor().locator('[data-stage-condition="0"] select[title="Condition source"]').selectOption('message')
  await expect(editor().locator('[data-stage-condition="0"] select[title="Condition"]')).toHaveValue('has-text')
  await editor().getByRole('button', { name: 'Save layout' }).click()
  await expect(editor()).toHaveCount(0)

  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBeNull()
  await invoke(h.page, 'program:stageMessage', `${P} Wrap up`)
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe(`${P} Wrap up`)
  await invoke(h.page, 'program:stageMessage', null)
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBeNull()
})

test('a text style set in the Text tab reaches the stage screen', async () => {
  const stage = await awaitWindow(STAGE.id)
  await h.page.locator('[data-rail-pane] [data-stage-edit]').click()
  await expect(editor().locator('[data-stage-layout="stage-countdown"]')).toHaveAttribute('aria-pressed', 'true')
  await editor().locator('[data-stage-object-row="text"] button[title]').last().click()
  await editor().locator('[data-stage-inspector]').getByRole('tab', { name: 'Text', exact: true }).click()
  const tab = editor().locator('[data-stage-text-tab]')
  await tab.locator('button[title="Uppercase"]').click()
  await tab.getByText('Outline', { exact: true }).click()
  await editor().getByRole('button', { name: 'Save layout' }).click()
  await expect(editor()).toHaveCount(0)

  const look = (): Promise<{ transform: string; stroke: string } | null> =>
    stage.evaluate(() => {
      const el = document.querySelector('[data-stage-object="text"] > div') as HTMLElement | null
      if (!el) return null
      const css = getComputedStyle(el)
      return { transform: css.textTransform, stroke: css.getPropertyValue('-webkit-text-stroke-width') }
    })
  await expect.poll(async () => (await look())?.transform, { timeout: 10_000 }).toBe('uppercase')
  expect(parseFloat((await look())?.stroke ?? '0')).toBeGreaterThan(0)
  const saved = (await savedLayout('stage-countdown'))?.objects.find((o) => o.kind === 'text')
  expect(saved?.style.textTransform).toBe('uppercase')
  expect(saved?.style.stroke).toEqual({ width: 2, color: '#000000' })
})

test('a stage message flashes its box when it goes up, and then stops', async () => {
  const stage = await awaitWindow(STAGE.id)
  // The shipped Countdown's message box flashes; its condition shows it only with a message.
  expect((await savedLayout('stage-countdown'))?.objects.find((o) => o.kind === 'message')?.flash).toEqual({
    on: true,
    color: '#e5484d'
  })
  const flash = (): Promise<{ name: string; running: number } | null> =>
    stage.evaluate(() => {
      const el = document.querySelector('[data-stage-object="message"] > div') as HTMLElement | null
      if (!el) return null
      return { name: getComputedStyle(el).animationName, running: el.getAnimations().length }
    })
  await invoke(h.page, 'program:stageMessage', `${P} Five minutes`)
  await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe(`${P} Five minutes`)
  await expect.poll(async () => (await flash())?.name, { timeout: 5000 }).toBe('stageFlash')
  expect((await flash())?.running).toBe(1)
  // About three and a half seconds, then at rest.
  await expect.poll(async () => (await flash())?.running, { timeout: 8000, intervals: [500] }).toBe(0)
  // New words flash again.
  await invoke(h.page, 'program:stageMessage', `${P} Two minutes`)
  await expect.poll(async () => (await flash())?.running, { timeout: 5000 }).toBe(1)
  await invoke(h.page, 'program:stageMessage', null)
})

test('the flash keeps its real length under the operator’s own reduced-motion setting', async () => {
  // global.css collapses every animation to near-zero under prefers-reduced-motion,
  // which is the operator's OS accessibility setting, not the congregation's: the
  // band still needs the box to actually flash, not blink once and stop.
  // Independent of wherever an earlier test left the role and layout: the
  // Countdown's message box is the one with a flash condition on it.
  await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage', stageLayoutId: 'stage-countdown' })
  const stage = await awaitWindow(STAGE.id)
  await expect.poll(() => stageLayoutOn(stage), { timeout: 10_000 }).toBe('stage-countdown')
  await stage.emulateMedia({ reducedMotion: 'reduce' })
  /** The flash animation's own declared duration in ms, while it is still running. */
  const runningDurationMs = (): Promise<number | null> =>
    stage.evaluate(() => {
      const el = document.querySelector('[data-stage-object="message"] > div') as HTMLElement | null
      const anim = el?.getAnimations()[0]
      const timing = anim?.effect?.getTiming().duration
      return typeof timing === 'number' ? timing : null
    })
  try {
    await invoke(h.page, 'program:stageMessage', `${P} Reduced motion`)
    await expect.poll(() => objectText(stage, 'message'), { timeout: 10_000 }).toBe(`${P} Reduced motion`)
    // Caught while it is still running: a near-zero reduced-motion override
    // finishes all six flashes in well under a millisecond.
    await expect.poll(runningDurationMs, { timeout: 2000 }).not.toBeNull()
    expect((await runningDurationMs())!, 'the flash was collapsed to near-zero by reduced motion').toBeGreaterThan(100)
  } finally {
    await invoke(h.page, 'program:stageMessage', null)
    await stage.emulateMedia({ reducedMotion: null })
  }
})

test('a verse sent from the Bible screen shows the next verse on the stage screen', async () => {
  const stage = await awaitWindow(STAGE.id)
  await invoke(h.page, 'program:stageLayout', STAGE.id, 'stage-current-next')
  await expect.poll(() => stageLayoutOn(stage), { timeout: 10_000 }).toBe('stage-current-next')

  await goTo(h.page, 'bible')
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setVerseTab: (t: string) => void } } }).__STORE__
      .getState()
      .setVerseTab('bible')
  )
  await h.page.getByLabel('Bible reference').fill('Genesis 1:1')
  await h.page.getByRole('button', { name: 'Load' }).click()
  await expect
    .poll(() =>
      h.page.evaluate(
        () =>
          (window as unknown as { __STORE__: { getState: () => { chapterVerses: unknown[] } } }).__STORE__.getState()
            .chapterVerses.length
      )
    )
    .toBeGreaterThan(1)
  const list = h.page.getByRole('group', { name: /arrow keys move/i })
  await list.focus()
  await list.press('Shift+Enter')

  await expect.poll(async () => (await program()).content).toMatchObject({ type: 'scripture', ref: 'Genesis 1:1' })
  await expect.poll(async () => (await program()).next, { timeout: 10_000 }).toMatchObject({
    type: 'scripture',
    verses: [{ chapter: 1, verse: 2 }]
  })
  await expect.poll(() => objectText(stage, 'current-text'), { timeout: 10_000 }).toContain('In the beginning')
  await expect.poll(() => objectText(stage, 'next-text'), { timeout: 10_000 }).toContain('without form')
  expect(await objectText(stage, 'next-text')).toContain('Genesis 1:2')
  await invoke(h.page, 'program:clear')
})

test('the Current slide picture hides a countdown the Timer screen hides from the display', async () => {
  const stage = await awaitWindow(STAGE.id)
  await invoke(h.page, 'program:stageLayout', STAGE.id, 'stage-pictures')
  await expect.poll(() => stageLayoutOn(stage), { timeout: 10_000 }).toBe('stage-pictures')

  const base = textSlide(`${P} countdown`, { id: `${P}-cd1`, transition: { kind: 'none', duration: 0 } })
  const countdown: TimerLayer = {
    id: `${P}-cd-timer`,
    kind: 'timer',
    name: 'Timer',
    rect: { x: 96, y: 640, w: 1728, h: 300 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    format: 'ms',
    showSessionName: false,
    hideWhenInactive: false,
    onEnd: 'zero',
    onOverrun: 'color',
    style: (base.layers[0] as TextLayer).style
  }
  const item: ServiceItem = {
    ...song,
    id: `${P}-countdown`,
    name: `${P} Countdown`,
    slides: [{ ...base, layers: [...base.layers, countdown] }]
  }
  await invoke(h.page, 'library:saveItem', item)
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })

  // The picture is the audience's: what the display hides is hidden in it too.
  const picture = (): Promise<string> =>
    stage.evaluate(
      () => document.querySelector<HTMLElement>('[data-stage-picture="current"]')?.innerText.replace(/\s+/g, ' ') ?? ''
    )
  await expect.poll(picture, { timeout: 10_000 }).toContain('5:00')
  expect(await picture()).toContain(`${P} countdown`)
  try {
    await invoke(h.page, 'timer:hide', true)
    await expect.poll(picture, { timeout: 10_000 }).not.toContain('5:00')
    expect(await picture()).toContain(`${P} countdown`)
  } finally {
    await invoke(h.page, 'timer:hide', false)
    await invoke(h.page, 'program:clear')
  }
})

test('the Item object follows a rename of the song up, and a song made while the screen faced the audience', async () => {
  const stage = await awaitWindow(STAGE.id)
  const words = defaultStageLayouts().find((l) => l.id === 'stage-words')!
  const itemLayout: StageLayout = {
    ...words,
    id: `${P}-item`,
    name: `${P} Item`,
    system: false,
    objects: [{ ...words.objects[0], id: `${P}-item-name`, kind: 'item' }]
  }
  const late: ServiceItem = {
    ...song,
    id: `${P}-late`,
    name: `${P} Late song`,
    slides: song.slides.map((s) => ({ ...s, id: `${P}-late-${s.id}` }))
  }
  await invoke(h.page, 'library:saveStageLayout', itemLayout)
  try {
    await invoke(h.page, 'program:stageLayout', STAGE.id, itemLayout.id)
    await expect.poll(() => stageLayoutOn(stage), { timeout: 10_000 }).toBe(itemLayout.id)
    await invoke(h.page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 0, slide: song.slides[0] })
    await expect.poll(() => objectText(stage, 'item'), { timeout: 10_000 }).toBe(song.name)

    // A save names the song, and the stage screen reads that one name again.
    await invoke(h.page, 'library:saveItem', { ...song, name: `${P} Song renamed`, updatedAt: Date.now() })
    await expect.poll(() => objectText(stage, 'item'), { timeout: 10_000 }).toBe(`${P} Song renamed`)

    // An audience screen reads no names; made a stage screen again, it has the ones it missed.
    await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'audience' })
    await expect.poll(async () => (await outputNow(STAGE.id))?.role).toBe('audience')
    await invoke(h.page, 'library:saveItem', late)
    await invoke(h.page, 'program:show', { type: 'slide', itemId: late.id, slideIndex: 0, slide: late.slides[0] })
    await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage', stageLayoutId: itemLayout.id })
    const back = await awaitWindow(STAGE.id)
    await expect.poll(() => objectText(back, 'item'), { timeout: 10_000 }).toBe(late.name)
  } finally {
    await invoke(h.page, 'program:clear')
    await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage', stageLayoutId: 'stage-current-next' })
    await invoke(h.page, 'library:saveItem', song)
    await invoke(h.page, 'library:deleteItem', late.id).catch(() => undefined)
    await invoke(h.page, 'library:deleteStageLayout', itemLayout.id).catch(() => undefined)
  }
})
