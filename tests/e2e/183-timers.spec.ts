/**
 * Timers of the operator's own, beside the Session timer a library starts
 * with (21 Dec), as ProPresenter's Timers panel has them.
 *
 * Made, set and run on their cards; shown by a slide, a stage layout and a
 * message, each on its own clock; doing something at their moment, a slide,
 * a stage message or any action a slide has; and still running after the app
 * is closed and opened again.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { textSlide } from '../../src/shared/defaults'
import { blankStageLayout, newStageObject } from '../../src/shared/stage'
import type { AppTimer, AppTimerState, Message, Output, ProgramState, ServiceItem, StageLayout, TimerLayer, TimerState } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const P = '183'
const ITEM = `${P}-item`
let userData = ''
let h: Harness
let STAGE: Output
let AUDIENCE: Output

const timers = async (): Promise<AppTimer[]> => (await invoke<{ timers: AppTimer[] }>(h.page, 'library:parts', ['timers'], null)).timers
const named = async (name: string): Promise<AppTimer> => {
  const found = (await timers()).find((t) => t.name === name)
  if (!found) throw new Error(`no timer ${name}`)
  return found
}
const clock = async (name: string): Promise<AppTimerState | undefined> => (await invoke<AppTimerState[]>(h.page, 'timers:states')).find((t) => t.name === name)
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const live = async (): Promise<number | null> => {
  const { content } = await program()
  return content?.type === 'slide' && content.itemId === ITEM ? content.slideIndex : null
}

const list = (): Locator => h.page.locator('[data-app-timers]')
const card = (name: string): Locator => list().locator('[data-app-timer]').filter({ has: h.page.getByRole('button', { name: `Reset ${name}`, exact: true }) })
const digits = (name: string): Locator => card(name).locator('[data-app-timer-time]')

const windowFor = async (id: string): Promise<Page> => {
  const find = (): Page | undefined => h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(`output=${encodeURIComponent(id)}`))
  await expect.poll(() => find() !== undefined, { timeout: 20_000 }).toBe(true)
  const win = find()!
  await win.waitForLoadState('domcontentloaded')
  return win
}

const timerLayer = (timerId: string | undefined): TimerLayer => {
  const base = newStageObject('timer')
  return {
    id: `${P}-timer-layer`,
    kind: 'timer',
    name: 'Timer',
    rect: { x: 60, y: 60, w: 1800, h: 960 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    style: { ...base.style, fontSize: 400, color: '#ffffff' },
    format: 's',
    pulse: true,
    showSessionName: true,
    hideWhenInactive: false,
    onEnd: 'zero',
    onOverrun: 'color',
    ...(timerId ? { timerId } : {})
  } as TimerLayer
}

const setUp = async (): Promise<void> => {
  h = await launch({ userData })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  await goTo(h.page, 'service')
  await h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab', { name: 'Timer' }).click()
  await expect(list()).toBeVisible()
}

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-183-'))
  await setUp()
  STAGE = await invoke<Output>(h.page, 'program:addOutput', `${P} Stage`, null, { windowed: true })
  AUDIENCE = await invoke<Output>(h.page, 'program:addOutput', `${P} Audience`, null, { windowed: true })
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Night`,
    color: '#8b9cf5',
    slides: ['Countdown', 'Final minute', 'Happy New Year'].map((t, i) => textSlide(t, { id: `${P}-${i}`, transition: { kind: 'none', duration: 0 } })),
    tags: [],
    createdAt: now,
    updatedAt: now
  } satisfies ServiceItem)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
})

test.afterAll(async () => {
  await h?.close()
})

test('a timer is made, named, set, started, paused and reset on its card, and the session timer stays as it was', async () => {
  const session = await invoke<TimerState>(h.page, 'timer:state')
  await h.page.locator('[data-rail-pane="timer"]').getByRole('button', { name: '+ New timer' }).click()
  await expect(card('Timer')).toBeVisible()
  // A new one opens on its settings.
  const name = card('Timer').getByLabel('Timer name')
  await name.fill('New Year')
  await name.press('Enter')
  await expect(card('New Year')).toBeVisible()
  await expect(digits('New Year')).toHaveText('5:00')

  const length = card('New Year').getByLabel('Timer length')
  await length.fill('1:05')
  await length.press('Enter')
  // Nothing has been counted, so it is on the clock at once.
  await expect(digits('New Year')).toHaveText('1:05')
  await card('New Year').getByRole('button', { name: 'Start New Year' }).click()
  await expect.poll(async () => (await clock('New Year'))?.running).toBe(true)
  await expect(digits('New Year')).not.toHaveText('1:05', { timeout: 5000 })

  // Another length waits for Reset while it runs.
  await length.fill('10')
  await length.press('Enter')
  await expect(card('New Year')).toContainText('Press Reset to use the new time')
  expect((await clock('New Year'))!.seconds).toBeLessThan(66)
  await card('New Year').getByRole('button', { name: 'Pause New Year' }).click()
  await expect.poll(async () => (await clock('New Year'))?.running).toBe(false)
  await card('New Year').getByRole('button', { name: 'Reset New Year' }).click()
  await expect(digits('New Year')).toHaveText('10:00')
  await expect(card('New Year')).not.toContainText('Press Reset to use the new time')

  // Escape leaves a length as it was.
  await length.fill('33')
  await length.press('Escape')
  await expect(length).toHaveValue('10:00')
  expect((await named('New Year')).duration).toBe(600)

  const after = await invoke<TimerState>(h.page, 'timer:state')
  expect([after.running, after.remaining, after.mode]).toEqual([session.running, session.remaining, session.mode])
})

test('to a time of day, and none of them on the Schedule screen', async () => {
  await card('New Year').getByLabel('Timer type').selectOption({ label: 'Countdown to time' })
  await expect(card('New Year')).toContainText('Countdown to')
  await invoke(h.page, 'timers:save', { ...(await named('New Year')), targetTime: '00:00' })
  const now = new Date()
  const left = (24 * 60 - now.getHours() * 60 - now.getMinutes()) * 60 - now.getSeconds()
  expect(Math.abs((await clock('New Year'))!.seconds - left)).toBeLessThanOrEqual(2)

  await goTo(h.page, 'timer')
  await expect(h.page.locator('[data-screen-label="Schedule"]')).toBeVisible()
  await expect(h.page.locator('[data-screen-label="Schedule"] [data-app-timer]')).toHaveCount(0)
  await goTo(h.page, 'service')
  await expect(card('New Year')).toBeVisible()
})

test('a slide, a stage layout and a message each show it, beside the session timer', async () => {
  const ny = await named('New Year')
  await invoke(h.page, 'timers:save', { ...ny, mode: 'countdown', duration: 3600 })
  await invoke(h.page, 'timers:reset', ny.id)
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
  await invoke(h.page, 'timer:reset')

  const slide = textSlide('', { id: `${P}-clock`, transition: { kind: 'none', duration: 0 } })
  await invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: 0, slide: { ...slide, layers: [timerLayer(ny.id)] } })
  const audience = await windowFor(AUDIENCE.id)
  await expect(audience.locator('[data-timer-digits]')).toHaveText('3600')
  await expect(audience.locator('[data-timer-label]')).toHaveText('New Year')
  await expect(audience.locator('[data-timer-pulse]')).toHaveCount(1)

  const box = (over: Partial<NonNullable<ReturnType<typeof newStageObject>['timer']>>, id: string) => {
    const object = newStageObject('timer')
    return { ...object, id, timer: { ...object.timer, ...over } }
  }
  const layout: StageLayout = {
    ...blankStageLayout(`${P} Clocks`),
    id: `${P}-layout`,
    objects: [box({}, `${P}-session`), box({ timerId: ny.id, showName: true }, `${P}-own`)]
  }
  await invoke(h.page, 'library:saveStageLayout', layout)
  await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage', stageLayoutId: layout.id })
  const stage = await windowFor(STAGE.id)
  await expect(stage.locator(`[data-stage-object-id="${P}-session"]`)).toContainText('5:00')
  await expect(stage.locator(`[data-stage-object-id="${P}-own"]`)).toContainText('1:00:00')
  await expect(stage.locator(`[data-stage-object-id="${P}-own"]`)).toContainText('New Year')

  // Started by itself: the session timer stands.
  await invoke(h.page, 'timers:start', ny.id)
  await expect(audience.locator('[data-timer-digits]')).toHaveText(/^359\d$/)
  await expect(stage.locator(`[data-stage-object-id="${P}-own"]`)).toContainText('59:5')
  await expect(stage.locator(`[data-stage-object-id="${P}-session"]`)).toContainText('5:00')

  const now = Date.now()
  await invoke(h.page, 'messages:save', { id: `${P}-message`, name: `${P} Corner`, text: '{Timer: New Year} to 2027', themeId: null, dismiss: 'manual', values: {}, createdAt: now, updatedAt: now } satisfies Message)
  await invoke(h.page, 'program:showMessage', `${P}-message`)
  await expect.poll(() => audience.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))).toMatch(/59:\d\d to 2027/)
  // Renamed, the message goes on showing it.
  await invoke(h.page, 'timers:save', { ...(await named('New Year')), name: 'Midnight' })
  await expect.poll(async () => (await invoke<{ messages: Message[] }>(h.page, 'library:parts', ['messages'], null)).messages.find((m) => m.id === `${P}-message`)?.text).toBe('{Timer: Midnight} to 2027')
  await expect.poll(() => audience.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))).toMatch(/59:\d\d to 2027/)
  await invoke(h.page, 'program:hideMessage', `${P}-message`)
  await invoke(h.page, 'timers:reset', ny.id)
})

test('Autofit holds a long clock inside its box, at one size while it counts', async () => {
  const midnight = await named('Midnight')
  const audience = await windowFor(AUDIENCE.id)
  const slide = textSlide('', { id: `${P}-narrow`, transition: { kind: 'none', duration: 0 } })
  const layer = timerLayer(midnight.id)
  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: ITEM,
    slideIndex: 0,
    slide: {
      ...slide,
      layers: [
        {
          ...layer,
          rect: { x: 660, y: 290, w: 600, h: 500 },
          pulse: false,
          showSessionName: false,
          style: { ...layer.style, fontFamily: 'Anton', fontWeight: 400, lineHeight: 1, padding: 0, align: 'center', autofit: 'shrink' }
        }
      ]
    }
  })
  /** The size the clock is drawn at, on the canvas, and how far its digits pass the sides of their box. */
  const at = async (seconds: number): Promise<{ size: number; over: number }> => {
    await invoke(h.page, 'timers:save', { ...midnight, mode: 'countdown', duration: seconds })
    await invoke(h.page, 'timers:reset', midnight.id)
    const words = audience.locator('[data-timer-digits]')
    await expect(words).toHaveText(String(seconds))
    return words.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const ink = range.getBoundingClientRect()
      const box = el.parentElement!.getBoundingClientRect()
      const scale = box.width / 600
      return { size: parseFloat(getComputedStyle(el).fontSize) / scale, over: Math.max(box.left - ink.left, ink.right - box.right) / scale }
    })
  }
  // This face's 1 is narrower than its other digits: a second later the clock is wider.
  const ones = await at(11111)
  const wide = await at(20888)
  expect(wide.over).toBeLessThanOrEqual(0.1)
  expect(Math.abs(wide.size - ones.size)).toBeLessThan(0.1)
  // Two digits have the room for the size that was set.
  expect((await at(42)).size).toBeGreaterThan(wide.size * 1.1)
  await invoke(h.page, 'timers:save', midnight)
  await invoke(h.page, 'timers:reset', midnight.id)
})

/*
 * 22 Dec: digits that pulse start each second larger than their own element.
 * Measured like that they were outside it at every size, and the last ten
 * seconds of a countdown were on the screens one pixel high.
 */
test('digits that pulse are as large as digits that do not', async () => {
  const midnight = await named('Midnight')
  const audience = await windowFor(AUDIENCE.id)
  const slide = textSlide('', { id: `${P}-pulse`, transition: { kind: 'none', duration: 0 } })
  const layer = timerLayer(midnight.id)
  const show = (pulse: boolean): Promise<unknown> =>
    invoke(h.page, 'program:show', {
      type: 'slide',
      itemId: ITEM,
      slideIndex: 0,
      slide: {
        ...slide,
        id: `${slide.id}-${pulse}`,
        layers: [
          {
            ...layer,
            rect: { x: 260, y: 114, w: 1400, h: 966 },
            pulse,
            showSessionName: false,
            style: { ...layer.style, fontFamily: 'Anton', fontWeight: 400, fontSize: 900, lineHeight: 1, padding: 0, align: 'center', autofit: 'shrink' }
          }
        ]
      }
    })
  const onDesk = h.page.locator('[data-right-rail] [data-multiview] [data-timer-digits]').first()
  /** The size the digits are drawn at, on the canvas: on the audience screen and in the desk's Program preview. */
  const sizes = async (text: string): Promise<number[]> => {
    const all: number[] = []
    for (const words of [audience.locator('[data-timer-digits]'), onDesk]) {
      await expect(words).toHaveText(text)
      all.push(await words.evaluate((el) => parseFloat(getComputedStyle(el).fontSize) / (el.parentElement!.getBoundingClientRect().width / 1400)))
    }
    return all
  }
  const set = async (seconds: number): Promise<void> => {
    await invoke(h.page, 'timers:save', { ...midnight, mode: 'countdown', duration: seconds })
    await invoke(h.page, 'timers:reset', midnight.id)
  }

  // Standing at a time: five digits, two, and one.
  const still: Record<string, number[]> = {}
  for (const pulse of [false, true]) {
    for (const seconds of [20888, 42, 9]) {
      await set(seconds)
      await show(pulse)
      await expect(audience.locator('[data-timer-pulse]')).toHaveCount(pulse ? 1 : 0)
      const drawn = await sizes(String(seconds))
      if (!pulse) still[seconds] = drawn
      else drawn.forEach((size, i) => expect(Math.abs(size - still[seconds]![i]!), `${seconds} at ${size}, not ${still[seconds]![i]}`).toBeLessThan(0.5))
    }
  }
  expect(still[9]![0]).toBeGreaterThan(500)

  // And counting: fitted again in the middle of a pulse, as the number loses a digit.
  await set(11)
  await show(true)
  await invoke(h.page, 'timers:start', midnight.id)
  for (const seconds of [10, 9, 8]) {
    const size = audience.locator('[data-timer-digits]')
    await expect(size).toHaveText(String(seconds), { timeout: 5000 })
    const drawn = await size.evaluate((el) => parseFloat(getComputedStyle(el).fontSize) / (el.parentElement!.getBoundingClientRect().width / 1400))
    expect(drawn, `at ${seconds}`).toBeGreaterThan(still[9]![0]! * 0.7)
  }
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'timers:save', midnight)
  await invoke(h.page, 'timers:reset', midnight.id)
})

test('which timer a layer shows is picked in the slide editor', async () => {
  const item = (await invoke<{ items: ServiceItem[] }>(h.page, 'library:parts', ['items'], null)).items.find((i) => i.id === ITEM)!
  await invoke(h.page, 'library:saveItem', { ...item, slides: item.slides.map((s, i) => (i === 0 ? { ...s, layers: [timerLayer(undefined)] } : s)) })
  await h.page.evaluate(async (id) => {
    const store = (window as unknown as { __STORE__: { getState: () => { refreshLibrary: () => Promise<void>; setOverlay: (o: unknown) => void } } }).__STORE__.getState()
    await store.refreshLibrary()
    store.setOverlay({ editorOpen: true, editorItemId: id })
  }, ITEM)
  await h.page.waitForSelector('text=Slide editor')
  await h.page.locator('[data-editor-layer]').first().locator('[class*="layerMain"]').click()
  await h.page.getByRole('button', { name: 'Text', exact: true }).click()
  const pick = h.page.locator('select[aria-label="Timer"]')
  await expect(pick).toBeVisible()
  await expect(pick.locator('option')).toHaveText(['Session timer', 'Midnight'])
  await pick.selectOption({ label: 'Midnight' })
  const id = (await named('Midnight')).id
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => {
      const saved = (await invoke<{ items: ServiceItem[] }>(h.page, 'library:parts', ['items'], null)).items.find((i) => i.id === ITEM)
      return (saved?.slides[0].layers[0] as TimerLayer).timerId
    }, { timeout: 15_000 })
    .toBe(id)
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: unknown) => void } } }).__STORE__.getState().setOverlay({ editorOpen: false }))
  await expect(h.page.locator('[data-editor-layer]')).toHaveCount(0)
})

test('an action on the timer puts a slide up at its moment', async () => {
  await invoke(h.page, 'program:clear')
  const c = card('Midnight')
  if ((await c.getByLabel('Timer name').count()) === 0) await c.getByRole('button', { name: 'Show the settings of Midnight' }).click()
  for (const [index, at, slide] of [
    [0, '2', 'Final minute'],
    [1, '0', 'Happy New Year']
  ] as const) {
    await c.getByRole('button', { name: '+ Add action' }).click()
    await h.page.getByRole('menuitem', { name: 'Show slide' }).click()
    const row = c.locator('[data-timer-cue]').nth(index)
    await row.getByLabel('Presentation', { exact: true }).click()
    await h.page.keyboard.type(`${P} Night`)
    await h.page.keyboard.press('Enter')
    await row.getByLabel('Slide', { exact: true }).click()
    await h.page.keyboard.type(slide)
    await h.page.keyboard.press('Enter')
    // 0:02, as the box reads seconds.
    const when = row.getByLabel('Action time')
    await when.fill(`0:0${at}`)
    await when.press('Enter')
  }
  await expect.poll(async () => (await named('Midnight')).cues).toMatchObject([
    { at: 2, action: { kind: 'slide', itemId: ITEM, slideId: `${P}-1` } },
    { at: 0, action: { kind: 'slide', itemId: ITEM, slideId: `${P}-2` } }
  ])
  await expect(c).toContainText('2 actions')

  await invoke(h.page, 'timers:save', { ...(await named('Midnight')), duration: 4 })
  await invoke(h.page, 'timers:reset', (await named('Midnight')).id)
  await c.getByRole('button', { name: 'Start Midnight' }).click()
  expect(await live()).toBeNull()
  await expect.poll(live, { timeout: 5000, intervals: [50] }).toBe(1)
  expect((await clock('Midnight'))!.seconds).toBe(2)
  await expect.poll(live, { timeout: 5000, intervals: [50] }).toBe(2)
  await expect.poll(async () => (await clock('Midnight'))?.running).toBe(false)
})

test('an action is a stage message, or anything a slide’s action is; Reset takes the message down again', async () => {
  const c = card('Midnight')
  const kept = (await named('Midnight')).cues
  await invoke(h.page, 'timers:save', { ...(await named('Midnight')), cues: [], duration: 3 })
  await invoke(h.page, 'timers:reset', (await named('Midnight')).id)
  const cues = c.locator('[data-timer-cue]')
  await expect(cues).toHaveCount(0)
  const add = async (...path: string[]): Promise<void> => {
    await c.getByRole('button', { name: '+ Add action' }).click()
    // An entry that opens another menu has an arrow after its name.
    for (const entry of path.slice(0, -1)) await h.page.getByRole('menuitem', { name: new RegExp(`^${entry} ?›$`) }).hover()
    await h.page.getByRole('menuitem', { name: path.at(-1), exact: true }).click()
  }
  const message = async (): Promise<string | null> => (await program()).stageMessage?.text ?? null

  await add('Stage message…')
  const ask = h.page.getByRole('dialog', { name: 'Stage message' })
  await ask.getByLabel('Message').fill(`${P} Time up`)
  await ask.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(cues).toHaveCount(1)
  // The words are changed where they were typed.
  const pick = cues.first().getByRole('button', { name: /^Action: / })
  await expect(pick).toContainText(`${P} Time up`)
  await pick.click()
  await h.page.getByRole('menuitem', { name: 'Stage message…', exact: true }).click()
  await expect(ask.getByLabel('Message')).toHaveValue(`${P} Time up`)
  await ask.getByLabel('Message').fill(`${P} Wrap up`)
  await ask.getByRole('button', { name: 'Save', exact: true }).click()
  await cues.first().getByLabel('Action time').fill('0:01')
  await cues.first().getByLabel('Action time').press('Enter')
  await add('Clear', 'Slide')
  await expect(cues).toHaveCount(2)
  await expect.poll(async () => (await named('Midnight')).cues).toMatchObject([
    { at: 1, action: { kind: 'stage-message', text: `${P} Wrap up` } },
    { at: 0, action: { kind: 'clear', target: 'slide' } }
  ])

  const run = async (): Promise<void> => {
    await invoke(h.page, 'timers:reset', (await named('Midnight')).id)
    await invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: 1, slide: textSlide('Final minute', { id: `${P}-1`, transition: { kind: 'none', duration: 0 } }) })
    await c.getByRole('button', { name: 'Start Midnight' }).click()
  }
  await run()
  expect(await message()).toBeNull()
  await expect.poll(message, { timeout: 5000, intervals: [50] }).toBe(`${P} Wrap up`)
  await expect.poll(live, { timeout: 5000, intervals: [50] }).toBeNull()
  expect(await message(), 'the message went with the slide').toBe(`${P} Wrap up`)
  await c.getByRole('button', { name: 'Reset Midnight' }).click()
  await expect.poll(message).toBeNull()

  // Words the operator put up since are theirs, and stay.
  await run()
  await expect.poll(message, { timeout: 5000, intervals: [50] }).toBe(`${P} Wrap up`)
  await invoke(h.page, 'program:stageMessage', `${P} From the desk`)
  await c.getByRole('button', { name: 'Reset Midnight' }).click()
  await expect.poll(async () => (await clock('Midnight'))?.seconds).toBe(3)
  await h.page.waitForTimeout(300)
  expect(await message()).toBe(`${P} From the desk`)
  await invoke(h.page, 'program:stageMessage', null)

  // Removed on its ×.
  await cues.nth(1).getByRole('button', { name: 'Remove the action' }).click()
  await expect(cues).toHaveCount(1)
  await invoke(h.page, 'timers:save', { ...(await named('Midnight')), cues: kept, duration: 4 })
  await expect(cues, 'the card did not follow the timer').toHaveCount(kept!.length)
})

test('Duplicate and Delete, on its menu', async () => {
  await card('Midnight').getByText('Midnight', { exact: true }).click({ button: 'right' })
  await h.page.locator('[role="menuitem"]').filter({ hasText: 'Duplicate' }).click()
  await expect(card('Midnight 2')).toBeVisible()
  expect((await named('Midnight 2')).cues).toHaveLength(2)
  await card('Midnight 2').getByText('Midnight 2', { exact: true }).click({ button: 'right' })
  await h.page.locator('[role="menuitem"]').filter({ hasText: 'Delete' }).click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(card('Midnight 2')).toHaveCount(0)
  expect((await timers()).map((t) => t.name)).toEqual(['Session timer', 'Midnight'])
})

test('it is still running after the app is closed and opened again', async () => {
  const midnight = await named('Midnight')
  await invoke(h.page, 'timers:save', { ...midnight, duration: 900, cues: [] })
  await invoke(h.page, 'timers:reset', midnight.id)
  await invoke(h.page, 'timers:start', midnight.id)
  const before = Date.now()
  await h.app.close()
  await setUp()
  const state = (await clock('Midnight'))!
  expect(state.running).toBe(true)
  // As long has gone on it as on the wall.
  expect(Math.abs(900 - state.seconds - (Date.now() - before) / 1000)).toBeLessThanOrEqual(2)
  await expect(digits('Midnight')).toHaveText(/^14:/)
  expect(await storeState<AppTimer[]>(h.page, 'timers')).toHaveLength(2)
})
