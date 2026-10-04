/**
 * The Timer's three ways to bring a schedule in: From image (AI), From file…
 * and From network….
 *
 * Driven from the Load schedule menu the way an operator does it. The file
 * picker is answered by the environment, the vision model is a scripted
 * server, and the other computer is a small server on 20132 that answers like
 * AutoSermon's. Each case checks what the library and the loaded schedule hold
 * afterwards, not that a function ran.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, NO_AI_KEYS, storeState, type Harness } from './helpers'
import { startFakeModel, type FakeModel, type ScriptedReply } from './fake-model'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Schedule } from '../../src/shared/types'

let h: Harness
let page: Page
let scratch: string
let model: FakeModel
let peer: Server
/** What the other computer answers with at /api/v1/schedule: a status and a body. */
let peerAnswer: { status: number; body: unknown } = { status: 404, body: {} }

const PEER_PORT = 20132
/** A one-pixel picture: the vision model is scripted, so only the extension matters. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

const SHEET = {
  sessions: [
    { name: 'Welcome', start: '09:30', durationMinutes: 5, minister: 'Ada' },
    { name: 'Worship', start: '09:35', durationMinutes: 20 },
    { name: 'Sermon', start: '09:55', durationMinutes: 35, minister: 'Pastor Ben' }
  ]
}

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(page, 'library:snapshot')
const toast = (text: string | RegExp): Locator => page.getByRole('status').filter({ hasText: text }).first()
const dialog = (name: string): Locator => page.getByRole('dialog', { name })

/** Answers the next file picker with this path (or cancels it when none). */
async function pick(path?: string): Promise<void> {
  await h.app.evaluate((_, p) => {
    if (p) process.env.AUTOSERMON_E2E_OPEN_PATHS = JSON.stringify([p])
    else delete process.env.AUTOSERMON_E2E_OPEN_PATHS
  }, path ?? '')
}

/** Load schedule ▾ → the entry, with the submenu open the way a hover opens it. */
async function loadMenu(entry: string): Promise<void> {
  await page.getByRole('button', { name: /Load schedule/ }).first().click()
  await page.getByRole('menuitem', { name: 'Load schedule' }).hover()
  await page.getByRole('menuitem', { name: entry }).click()
}

const picture = (name: string): string => {
  const path = join(scratch, name)
  writeFileSync(path, PNG)
  return path
}

const schedulesNamed = async (name: string): Promise<Schedule[]> => (await snapshot()).schedules.filter((s) => s.name === name)
const loadedName = (): Promise<string | undefined> => storeState<string | undefined>(page, 'schedule.name')

/** Reads the screen from the model's side: what it answers next, and how long it takes. */
function modelSays(reply: ScriptedReply): void {
  model.answer = () => reply
}

test.beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'autosermon-119t-'))
  model = await startFakeModel({ models: ['gpt-4o-mini'] })
  modelSays({ content: JSON.stringify(SHEET) })

  peer = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]
    res.setHeader('content-type', 'application/json')
    if (path === '/healthz') {
      res.end(JSON.stringify({ app: 'AutoSermon', name: 'Front desk' }))
    } else if (path === '/api/v1/schedule') {
      res.statusCode = peerAnswer.status
      res.end(JSON.stringify(peerAnswer.body))
    } else {
      res.statusCode = 404
      res.end('{}')
    }
  })
  await new Promise<void>((done) => peer.listen(PEER_PORT, '127.0.0.1', done))

  h = await launch({ env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'spec-119t-not-a-key' } })
  page = h.page
  await invoke(page, 'settings:patch', {
    ai: { defaultProvider: 'openai', defaultModel: 'gpt-4o-mini', providers: { openai: { baseUrl: `${model.url}/v1` } } },
    network: { syncPeers: [`127.0.0.1:${PEER_PORT}`] }
  })
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { refreshProviders: () => Promise<void> } } }).__STORE__.getState().refreshProviders()
  )
  await goTo(page, 'timer')
})

test.afterAll(async () => {
  await h?.close()
  await model?.close()
  await new Promise<void>((done) => (peer ? peer.close(() => done()) : done()))
  rmSync(scratch, { recursive: true, force: true })
})

/* ------------------------------------------------------- From image (AI) */

test.describe('From image (AI)', () => {
  test.describe.configure({ mode: 'serial' })

  test('with Cloud chosen and nobody signed in it says so and never opens the picker', async () => {
    const asked = model.requests.length
    const before = (await snapshot()).schedules.length
    await pick(picture('gated sheet.png'))
    const original = await page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => Record<string, unknown>; setState: (p: object) => void } }).__STORE__
      const st = store.getState() as { aiProviders: unknown[]; settings: { ai: { defaultProvider: string } } }
      const saved = { aiProviders: st.aiProviders, settings: st.settings }
      store.setState({
        aiProviders: [...(st.aiProviders as Array<{ id: string }>).filter((p) => p.id !== 'cloud'), { id: 'cloud', name: 'AutoSermon Cloud', configured: true, models: [] }],
        settings: { ...st.settings, ai: { ...st.settings.ai, defaultProvider: 'cloud' } }
      })
      return saved
    })
    try {
      await loadMenu('From image (AI)')
      await expect(toast('Sign in for AutoSermon Cloud')).toBeVisible()
      await page.waitForTimeout(500)
      await expect(dialog('Schedule from image')).toHaveCount(0)
      expect(model.requests.length, 'the model was asked despite the gate').toBe(asked)
      expect((await snapshot()).schedules.length).toBe(before)
    } finally {
      await page.evaluate((saved) => (window as unknown as { __STORE__: { setState: (p: object) => void } }).__STORE__.setState(saved), original)
    }
  })

  test('a cancelled picker does nothing at all', async () => {
    const asked = model.requests.length
    const before = (await snapshot()).schedules.length
    await pick()
    await loadMenu('From image (AI)')
    await page.waitForTimeout(600)
    await expect(dialog('Schedule from image')).toHaveCount(0)
    await expect(page.getByRole('status')).toHaveCount(0)
    expect(model.requests.length).toBe(asked)
    expect((await snapshot()).schedules.length).toBe(before)
  })

  test('the rows are shown for review under the picture’s own name, and nothing is saved yet', async () => {
    const before = (await snapshot()).schedules.length
    const wasLoaded = await loadedName()
    await pick(picture('Sunday-run_sheet.png'))
    await loadMenu('From image (AI)')

    const review = dialog('Schedule from image')
    await expect(review).toBeVisible()
    await expect(review.getByLabel('Schedule name')).toHaveValue('Sunday run sheet')
    await expect(review).toContainText('3 items read from the image')
    const rows = review.locator('[data-review-session]')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toContainText('09:30')
    await expect(rows.nth(0)).toContainText('Welcome')
    await expect(rows.nth(0)).toContainText('Ada')
    await expect(rows.nth(0)).toContainText('5 min')
    await expect(rows.nth(2)).toContainText('Sermon')
    await expect(rows.nth(2)).toContainText('Pastor Ben')
    await expect(rows.nth(2)).toContainText('35 min')

    // It has only been read: the library and the loaded schedule are as they were.
    expect((await snapshot()).schedules.length).toBe(before)
    expect(await loadedName()).toBe(wasLoaded)
  })

  test('Cancel saves nothing, and the loaded schedule stays loaded', async () => {
    const before = (await snapshot()).schedules.length
    const wasLoaded = await loadedName()
    const review = dialog('Schedule from image')
    await expect(review).toBeVisible()
    await review.getByRole('button', { name: 'Cancel' }).click()
    await expect(review).toHaveCount(0)
    await page.waitForTimeout(400)
    expect((await snapshot()).schedules.length).toBe(before)
    expect(await schedulesNamed('Sunday run sheet')).toHaveLength(0)
    expect(await loadedName()).toBe(wasLoaded)
  })

  test('Escape, ✕ and a click outside also leave without saving', async () => {
    const before = (await snapshot()).schedules.length
    await pick(picture('Sunday-run_sheet.png'))
    for (const leave of ['escape', 'close', 'outside'] as const) {
      await loadMenu('From image (AI)')
      const review = dialog('Schedule from image')
      await expect(review).toBeVisible()
      if (leave === 'escape') await page.keyboard.press('Escape')
      else if (leave === 'close') await review.getByTitle('Close').click()
      else await page.mouse.click(5, 400)
      await expect(review, leave).toHaveCount(0)
    }
    expect((await snapshot()).schedules.length).toBe(before)
  })

  test('Load schedule saves it under the name given, loads it, and tells the operator', async () => {
    await pick(picture('Sunday-run_sheet.png'))
    await loadMenu('From image (AI)')
    const review = dialog('Schedule from image')
    const name = review.getByLabel('Schedule name')
    await name.fill('  Easter Sunday  ')
    await review.getByRole('button', { name: 'Load schedule' }).click()

    await expect(review).toHaveCount(0)
    await expect(toast('Loaded “Easter Sunday”.')).toBeVisible()
    await expect.poll(async () => (await schedulesNamed('Easter Sunday')).length).toBe(1)
    const saved = (await schedulesNamed('Easter Sunday'))[0]
    expect(saved.sessions.map((s) => [s.name, s.start, s.duration, s.minister ?? ''])).toEqual([
      ['Welcome', '09:30', 300, 'Ada'],
      ['Worship', '09:35', 1200, ''],
      ['Sermon', '09:55', 2100, 'Pastor Ben']
    ])
    expect(saved.sessions.every((s) => !s.triggered)).toBe(true)
    // It is the schedule open in the Timer, and the main-process timer holds it too.
    expect(await storeState<string>(page, 'schedule.id')).toBe(saved.id)
    await expect(page.getByRole('button', { name: 'Easter Sunday', exact: true })).toBeVisible()
    await expect(page.getByText('Sermon', { exact: true }).first()).toBeVisible()
  })

  test('reading the same picture again offers a free name rather than a copy of the last', async () => {
    await pick(picture('Easter Sunday.png'))
    await loadMenu('From image (AI)')
    const review = dialog('Schedule from image')
    await expect(review.getByLabel('Schedule name')).toHaveValue('Easter Sunday 2')
    await review.getByRole('button', { name: 'Cancel' }).click()
    await expect(review).toHaveCount(0)
  })

  test('Enter in the name loads, and a blank name cannot be loaded', async () => {
    await pick(picture('Midweek.png'))
    await loadMenu('From image (AI)')
    const review = dialog('Schedule from image')
    const name = review.getByLabel('Schedule name')
    const load = review.getByRole('button', { name: 'Load schedule' })
    await expect(name).toHaveValue('Midweek')

    await name.fill('   ')
    await expect(load).toBeDisabled()
    await name.press('Enter')
    await page.waitForTimeout(300)
    await expect(review).toBeVisible()
    expect(await schedulesNamed('Midweek')).toHaveLength(0)

    await name.fill('Midweek prayer')
    await expect(load).toBeEnabled()
    await name.press('Enter')
    await expect(review).toHaveCount(0)
    await expect.poll(async () => (await schedulesNamed('Midweek prayer')).length).toBe(1)
    expect(await loadedName()).toBe('Midweek prayer')
  })

  test('a model that finds no rows leaves nothing behind and says so', async () => {
    modelSays({ content: JSON.stringify({ sessions: [] }) })
    const before = (await snapshot()).schedules.length
    const wasLoaded = await loadedName()
    await pick(picture('blank.png'))
    await loadMenu('From image (AI)')
    await expect(toast('No sessions were added.')).toBeVisible()
    await expect(dialog('Schedule from image')).toHaveCount(0)
    expect((await snapshot()).schedules.length).toBe(before)
    expect(await loadedName()).toBe(wasLoaded)
  })

  test('a file that is not a picture is refused with the reason, and no review opens', async () => {
    modelSays({ content: JSON.stringify(SHEET) })
    const notPicture = join(scratch, 'notes.txt')
    writeFileSync(notPicture, 'Welcome 09:30')
    const asked = model.requests.length
    await pick(notPicture)
    await loadMenu('From image (AI)')
    await expect(toast(/not a supported image/i)).toBeVisible()
    await expect(toast('No sessions were added.')).toBeVisible()
    await expect(dialog('Schedule from image')).toHaveCount(0)
    expect(model.requests.length, 'the model was sent a text file').toBe(asked)
  })

  test('the menu entry is switched off while the picture is being read', async () => {
    modelSays({ content: JSON.stringify(SHEET), delayMs: 1500 })
    await pick(picture('slow.png'))
    await loadMenu('From image (AI)')
    await page.getByRole('button', { name: /Load schedule/ }).first().click()
    await page.getByRole('menuitem', { name: 'Load schedule' }).hover()
    await expect(page.getByRole('menuitem', { name: 'From image (AI)' })).toBeDisabled()
    await expect(page.getByRole('menuitem', { name: 'From network…' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog('Schedule from image')).toBeVisible({ timeout: 10_000 })
    await page.getByRole('button', { name: 'Cancel' }).click()
    modelSays({ content: JSON.stringify(SHEET) })
  })
})

/* -------------------------------------------------------------- From file */

test.describe('From file…', () => {
  test.describe.configure({ mode: 'serial' })

  let exported: string

  test('a schedule saved to a file loads back as a schedule of its own', async () => {
    const made = await invoke<Schedule>(page, 'library:saveSchedule', {
      id: 's119t-file',
      name: 's119t Run Sheet',
      sessions: [
        { id: 's119t-a', name: 's119t Welcome', start: '09:30', duration: 300, triggered: false },
        { id: 's119t-b', name: 's119t Sermon', start: '09:35', duration: 1800, triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    const out = await invoke<{ canceled: boolean; path: string | null }>(page, 'doc:export', 'schedule', [made.id])
    expect(out.canceled).toBe(false)
    // The harness writes every export to one shared path: keep a private copy.
    exported = join(scratch, 's119t-run-sheet.assched')
    writeFileSync(exported, readFileSync(out.path!))

    // Another desk's file: the same schedule is not in this library any more.
    await invoke(page, 'library:deleteSchedule', made.id)
    expect((await snapshot()).schedules.some((s) => s.id === made.id)).toBe(false)

    await pick(exported)
    await loadMenu('From file…')
    await expect(toast('Loaded “s119t Run Sheet”.')).toBeVisible()
    const loaded = (await snapshot()).schedules.find((s) => s.name === 's119t Run Sheet')
    expect(loaded?.sessions.map((s) => s.name)).toEqual(['s119t Welcome', 's119t Sermon'])
    expect(await storeState<string>(page, 'schedule.id')).toBe(loaded!.id)
    await expect(page.getByRole('button', { name: 's119t Run Sheet', exact: true })).toBeVisible()
  })

  test('a cancelled picker does nothing', async () => {
    const before = (await snapshot()).schedules.length
    const wasLoaded = await loadedName()
    await pick()
    await loadMenu('From file…')
    await page.waitForTimeout(500)
    expect((await snapshot()).schedules.length).toBe(before)
    expect(await loadedName()).toBe(wasLoaded)
    await expect(toast(/Loaded/)).toHaveCount(0)
  })

  test('a file that is not an AutoSermon document says why, and loads nothing', async () => {
    const junk = join(scratch, 'junk.assched')
    writeFileSync(junk, 'this is not a schedule')
    const before = (await snapshot()).schedules.length
    const wasLoaded = await loadedName()
    await pick(junk)
    await loadMenu('From file…')
    await expect(page.getByRole('status').filter({ hasText: /./ }).first()).toBeVisible()
    await page.waitForTimeout(500)
    expect((await snapshot()).schedules.length).toBe(before)
    expect(await loadedName()).toBe(wasLoaded)
    await expect(toast(/Loaded/)).toHaveCount(0)
  })

  test('a document with no schedule in it says that', async () => {
    const song = join(scratch, 'one song.txt')
    mkdirSync(scratch, { recursive: true })
    writeFileSync(song, '[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me')
    const wasLoaded = await loadedName()
    await pick(song)
    await loadMenu('From file…')
    await expect(toast('That file contains no schedule.')).toBeVisible()
    expect(await loadedName()).toBe(wasLoaded)
  })
})

/* ----------------------------------------------------------- From network */

test.describe('From network…', () => {
  test.describe.configure({ mode: 'serial' })

  const theirs = {
    id: 's119t-theirs',
    name: 'Front desk Sunday',
    sessions: [
      { id: 's119t-n1', name: 'Doors open', start: '09:00', duration: 600, triggered: false },
      { id: 's119t-n2', name: 'Sermon', start: '09:10', duration: 1800, triggered: false }
    ],
    createdAt: 1,
    updatedAt: 1
  }

  /** Makes the next scans find nobody, whatever else is on this network. */
  const nobodyThere = (on: boolean): Promise<void> =>
    h.app.evaluate(({ ipcMain }, flag) => {
      const registry = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
      const g = globalThis as unknown as { __realInvoke?: (...a: unknown[]) => unknown }
      if (flag) {
        const real = registry.get('autosermon:invoke')!
        g.__realInvoke = real
        registry.set('autosermon:invoke', (event: unknown, key: unknown, ...args: unknown[]) => (key === 'server:scan' ? [] : real(event, key, ...args)))
      } else if (g.__realInvoke) {
        registry.set('autosermon:invoke', g.__realInvoke)
        g.__realInvoke = undefined
      }
    }, on)

  test('with nobody found it says so', async () => {
    await nobodyThere(true)
    try {
      const wasLoaded = await loadedName()
      await loadMenu('From network…')
      await expect(toast('No other AutoSermon computers found on this network.')).toBeVisible()
      await expect(dialog('Load from another computer')).toHaveCount(0)
      expect(await loadedName()).toBe(wasLoaded)
    } finally {
      await nobodyThere(false)
    }
  })

  test('the computer found is listed by name and address, and closing the list loads nothing', async () => {
    peerAnswer = { status: 200, body: { schedule: theirs } }
    const wasLoaded = await loadedName()
    await loadMenu('From network…')
    const list = dialog('Load from another computer')
    await expect(list).toBeVisible({ timeout: 60_000 })
    const row = list.getByRole('button', { name: /Front desk/ })
    await expect(row).toContainText(`127.0.0.1:${PEER_PORT}`)
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
    expect(await loadedName()).toBe(wasLoaded)
  })

  test('choosing it copies its schedule and loads it', async () => {
    peerAnswer = { status: 200, body: { schedule: theirs } }
    await loadMenu('From network…')
    const list = dialog('Load from another computer')
    await expect(list).toBeVisible({ timeout: 60_000 })
    await list.getByRole('button', { name: /Front desk/ }).click()

    await expect(toast('Loaded “Front desk Sunday” from Front desk.')).toBeVisible()
    await expect(list).toHaveCount(0)
    const copy = (await snapshot()).schedules.find((s) => s.name === 'Front desk Sunday')
    expect(copy?.sessions.map((s) => s.name)).toEqual(['Doors open', 'Sermon'])
    expect(await storeState<string>(page, 'schedule.id')).toBe(copy!.id)
  })

  test('loading it again keeps the first copy and loads a new one beside it', async () => {
    peerAnswer = { status: 200, body: { schedule: theirs } }
    const first = (await schedulesNamed('Front desk Sunday'))[0]
    await loadMenu('From network…')
    const list = dialog('Load from another computer')
    await expect(list).toBeVisible({ timeout: 60_000 })
    await list.getByRole('button', { name: /Front desk/ }).click()
    await expect(list).toHaveCount(0)
    await expect.poll(async () => (await schedulesNamed('Front desk Sunday')).length).toBe(2)
    expect(await storeState<string>(page, 'schedule.id')).not.toBe(first.id)
  })

  test('a computer with no schedule loaded says so', async () => {
    peerAnswer = { status: 200, body: { schedule: null } }
    const before = (await snapshot()).schedules.length
    await loadMenu('From network…')
    const list = dialog('Load from another computer')
    await expect(list).toBeVisible({ timeout: 60_000 })
    await list.getByRole('button', { name: /Front desk/ }).click()
    await expect(toast('Front desk has no schedule loaded.')).toBeVisible()
    expect((await snapshot()).schedules.length).toBe(before)
  })

  test('a computer that does not share its schedule explains how to allow this one', async () => {
    peerAnswer = { status: 401, body: {} }
    const before = (await snapshot()).schedules.length
    await loadMenu('From network…')
    const list = dialog('Load from another computer')
    await expect(list).toBeVisible({ timeout: 60_000 })
    await list.getByRole('button', { name: /Front desk/ }).click()
    await expect(toast(/does not share its schedule with this computer/)).toBeVisible()
    await expect(toast(/Settings → Network → Network sync → Peers/)).toBeVisible()
    expect((await snapshot()).schedules.length).toBe(before)
  })
})
