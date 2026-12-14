/**
 * Quick import, New song and the AI slide builder: one dialog, driven by hand.
 *
 * Each test opens it the way an operator does (Shift+I, the "+ Add content"
 * menu, the AI slide builder button), uses a control, and reads what it did:
 * the item and its slides in the library, the playlist, the toast, the model's
 * request log. Before this spec nothing but New song's happy path was driven,
 * which let two faults through: Cancel did not cancel an import that was
 * waiting on the AI (the slides arrived in the library afterwards), and an
 * Import clicked just after a keystroke brought in the text as it was before.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_AI_KEYS, goTo, invoke, launch, storeState, type Harness } from './helpers'
import { startFakeModel, type FakeModel } from './fake-model'
import { textSlide } from '../../src/shared/defaults'
import type { Folder, Playlist, ServiceItem, Slide, TextTemplate } from '../../src/shared/types'

let h: Harness
let page: Page
let userData: string
let model: FakeModel

const stamp = Date.now()
const ACTIVE = `qi-active-${stamp}`
const FOLDER = `qi-folder-${stamp}`
const LIST = `qi-list-${stamp}`
const BROKEN = `qi-broken-${stamp}`

interface Snapshot {
  items: ServiceItem[]
  folders: Folder[]
  playlists: Playlist[]
  templates: TextTemplate[]
}

const snapshot = (): Promise<Snapshot> => invoke<Snapshot>(page, 'library:snapshot')
const itemNamed = async (name: string): Promise<ServiceItem | undefined> =>
  (await snapshot()).items.find((i) => i.name === name)
const activeItem = async (): Promise<ServiceItem> => (await snapshot()).items.find((i) => i.id === ACTIVE)!
const textOf = (slide: Slide): string =>
  slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n').trim()

/** A reply the model gives to the slide builder: one slide per line given. */
const slidesReply = (...texts: string[]): string => JSON.stringify({ slides: texts.map((text) => ({ text })) })

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-119q-'))
  model = await startFakeModel()
  h = await launch({ userData, env: { ...NO_AI_KEYS, OPENAI_API_KEY: 'spec119-qi-key' } })
  page = h.page
  await invoke(page, 'settings:patch', {
    ai: { defaultProvider: 'openai', providers: { openai: { baseUrl: `${model.url}/v1` } } }
  })

  const now = Date.now()
  await invoke(page, 'library:saveFolder', { id: FOLDER, name: 'Qi Folder', parentId: null })
  await invoke(page, 'library:saveItem', {
    id: ACTIVE,
    kind: 'presentation',
    name: 'Qi Active Item',
    color: '#4f46e5',
    folderId: FOLDER,
    tags: [],
    slides: [textSlide('Existing slide', { id: `qi-s-${stamp}` })],
    createdAt: now,
    updatedAt: now
  })
  await invoke(page, 'library:savePlaylist', {
    id: LIST,
    name: 'Qi Playlist',
    itemIds: [ACTIVE],
    separators: [],
    createdAt: now,
    updatedAt: now
  })
  const base = (await snapshot()).templates[0]
  await invoke(page, 'library:saveTemplate', {
    ...base,
    id: BROKEN,
    name: 'Qi Broken Script',
    processing: 'javascript',
    javascript: '(text) => { throw new Error("qi boom") }'
  })
  await page.reload()
  await expect(page.getByRole('banner')).toBeVisible()
  await page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { refreshProviders: () => Promise<void> } } }).__STORE__
      .getState()
      .refreshProviders()
  )
})

test.afterAll(async () => {
  await h?.close()
  await model?.close()
  rmSync(userData, { recursive: true, force: true })
})

test.beforeEach(async () => {
  model.answer = undefined
  /*
   * Each test opens the dialog as a first Quick import does. What the last
   * one chose is offered again (172-add-content-remembers covers that), and
   * the tests here choose a template or a new item one after another.
   */
  await invoke(page, 'settings:patch', { ui: { quickImport: { templates: { text: null, song: null, ai: null }, dest: null, kind: null } } })
  await expect.poll(() => storeState(page, 'settings.ui.quickImport.dest')).toBeNull()
  await page.evaluate(
    ([active]) => {
      const st = (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => void>; setState: (p: object) => void } }).__STORE__
      st.getState().closeOverlays()
      st.setState({ activePlaylistId: null, screen: 'service' })
      st.getState().setActiveItem(active)
    },
    [ACTIVE]
  )
})

/* ---------------------------------------------------------------- helpers */

const dialog = (title = 'Quick import'): Locator => page.getByRole('dialog', { name: title })

/** "+ Add content", then one of its entries. */
async function openFromMenu(entry: 'Quick import' | 'New song', title = entry): Promise<Locator> {
  await page.getByRole('button', { name: /Add content/ }).first().click()
  await page.getByRole('menuitem').filter({ hasText: new RegExp(`^${entry}`) }).first().click()
  const d = dialog(title)
  await expect(d).toBeVisible()
  return d
}

const textBox = (d: Locator): Locator => d.getByLabel('Text to import')
const importButton = (d: Locator): Locator => d.getByRole('button', { name: 'Import', exact: true })
const field = (d: Locator, label: RegExp): Locator => d.locator('label', { hasText: label }).locator('select, input')
const ready = (d: Locator): Locator => d.getByText(/\d+ slides? ready/)
const toast = (text: string | RegExp): Locator => page.locator('[role="status"]', { hasText: text }).last()

/** Chooses where the slides go; "Import into" starts on the open item. */
const importInto = (d: Locator, where: 'active' | 'new'): Promise<string[]> =>
  field(d, /^Import into/).selectOption(where)

const viewport = (): Promise<[number, number]> => page.evaluate(() => [innerWidth, innerHeight] as [number, number])

/* ------------------------------------------------------------ opening */

test('Shift+I opens Quick import with nothing to import; Esc closes it without importing', async () => {
  const before = await snapshot()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Shift+I')
  const d = dialog()
  await expect(d).toBeVisible()
  await expect(importButton(d), 'Import was enabled with no text').toBeDisabled()
  await textBox(d).fill('Typed and abandoned')
  await expect(importButton(d)).toBeEnabled()

  await page.keyboard.press('Escape')
  await expect(d).toBeHidden()
  const after = await snapshot()
  expect(after.items.length).toBe(before.items.length)
  expect((await activeItem()).slides.length).toBe(1)

  // Opened again it is a fresh dialog, not the one that was abandoned.
  await page.keyboard.press('Shift+I')
  await expect(d).toBeVisible()
  await expect(textBox(d)).toHaveValue('')
})

test('"+ Add content" opens Quick import and New song, and the AI slide builder button opens its own', async () => {
  const plain = await openFromMenu('Quick import')
  await expect(field(plain, /^Template/)).toHaveValue('')
  await expect(field(plain, /^Import into/)).toHaveValue('active')
  await page.keyboard.press('Escape')
  await expect(plain).toBeHidden()

  const song = await openFromMenu('New song')
  await expect(song.getByLabel('Item type'), 'a new song asked what type it is').toHaveCount(0)
  await expect(field(song, /^Import into/), 'a new song offered to append to the open item').toHaveCount(0)
  const songs = (await snapshot()).folders.find((f) => f.name === 'Songs')!
  await expect(song.getByLabel('Library folder')).toHaveValue(songs.id)
  await page.keyboard.press('Escape')
  await expect(song).toBeHidden()

  await page.getByRole('button', { name: /AI slide builder/ }).click()
  const builder = dialog('AI slide builder')
  await expect(builder).toBeVisible()
  const chosen = await field(builder, /^Template/).inputValue()
  const template = (await snapshot()).templates.find((t) => t.id === chosen)
  expect(template?.processing, 'the AI slide builder did not start on an AI template').toBe('ai')
  await expect(builder.getByText(`${template!.name} uses AI`)).toBeVisible()

  // Each way in starts on its own template: Quick import does not inherit the builder's.
  await page.keyboard.press('Escape')
  await expect(builder).toBeHidden()
  const again = await openFromMenu('Quick import')
  await expect(field(again, /^Template/), 'Quick import opened on the builder’s AI template').toHaveValue('')
})

/* ------------------------------------------------------------ preview */

test('typing shows the slides before anything is imported, and the count reads right for one', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('First\n\nSecond\n\nThird')
  await expect(d.getByText('3 slides ready')).toBeVisible({ timeout: 5000 })
  for (const n of ['01', '02', '03']) await expect(d.getByText(n, { exact: true })).toBeVisible()
  expect((await activeItem()).slides.length, 'a preview changed the open item').toBe(1)

  await textBox(d).fill('Only one')
  await expect(d.getByText('1 slide ready', { exact: true })).toBeVisible({ timeout: 5000 })
  await expect(d.getByText('1 slides ready')).toHaveCount(0)
})

test('the template decides how the text is split', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('one\ntwo\nthree')
  await expect(d.getByText('1 slide ready', { exact: true })).toBeVisible({ timeout: 5000 })
  await field(d, /^Template/).selectOption({ label: 'Prayer Points' })
  await expect(d.getByText('3 slides ready')).toBeVisible({ timeout: 5000 })
  await field(d, /^Template/).selectOption('')
  await expect(d.getByText('1 slide ready', { exact: true })).toBeVisible({ timeout: 5000 })
})

test('dropping a .md file fills the box and gives a new item the file name', async () => {
  const d = await openFromMenu('Quick import')
  await importInto(d, 'new')
  const target = textBox(d)
  const drop = (type: 'dragover' | 'drop' | 'dragleave'): Promise<void> =>
    target.evaluate(
      (el, [kind, body]) => {
        const data = new DataTransfer()
        data.items.add(new File([body], 'Sunday Notes.md', { type: 'text/markdown' }))
        el.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }))
      },
      [type, 'Dropped line one\n\nDropped line two'] as const
    )

  await drop('dragover')
  await expect(d.locator('[class*="qiDropOn"]'), 'the drop target did not light up').toHaveCount(1)
  await drop('drop')
  await expect(d.locator('[class*="qiDropOn"]')).toHaveCount(0)
  await expect(target).toHaveValue('Dropped line one\n\nDropped line two')
  await expect(d.getByLabel('New item name')).toHaveValue('Sunday Notes')
  await expect(d.getByText('2 slides ready')).toBeVisible({ timeout: 5000 })

  // A drag that leaves without dropping puts the light out.
  await drop('dragover')
  await expect(d.locator('[class*="qiDropOn"]')).toHaveCount(1)
  await target.evaluate((el) => el.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: document.body })))
  await expect(d.locator('[class*="qiDropOn"]')).toHaveCount(0)
})

/* ------------------------------------------------------- where it goes */

test('Import into the open item appends the slides and says how many', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('Appended one\n\nAppended two')
  await expect(d.getByText('2 slides ready')).toBeVisible({ timeout: 5000 })
  await importButton(d).click()
  await expect(toast('Imported 2 slides.')).toBeVisible()
  await expect(d).toBeHidden()

  const item = await activeItem()
  expect(item.slides.map(textOf)).toEqual(['Existing slide', 'Appended one', 'Appended two'])
  expect(await storeState<string>(page, 'activeItemId')).toBe(ACTIVE)
  expect(await storeState<string>(page, 'screen')).toBe('service')
})

test('Import into a new item takes its name, folder and playlist from the dialog', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('Made one\n\nMade two')
  await importInto(d, 'new')
  await expect(d.getByLabel('Item type')).toHaveValue('presentation')
  await d.getByLabel('New item name').fill('Qi Made Deck')
  await d.getByLabel('Library folder').selectOption(FOLDER)
  await d.getByLabel('Playlist').selectOption(LIST)
  await importButton(d).click()
  await expect(toast('Imported 2 slides.')).toBeVisible()

  const made = (await itemNamed('Qi Made Deck'))!
  expect(made, 'no item was made').toBeTruthy()
  expect(made.kind).toBe('presentation')
  expect(made.folderId, 'the folder that was chosen was ignored').toBe(FOLDER)
  expect(made.slides.map(textOf)).toEqual(['Made one', 'Made two'])
  const list = (await snapshot()).playlists.find((p) => p.id === LIST)!
  expect(list.itemIds, 'the playlist that was chosen was ignored').toContain(made.id)
  expect(await storeState<string>(page, 'activeItemId')).toBe(made.id)
})

test('Type Song makes a song, and "Not in a playlist" keeps it out of every playlist', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('[Verse 1]\nSong line one\n\n[Chorus]\nSong line two')
  await importInto(d, 'new')
  await d.getByLabel('Item type').selectOption('song')
  await expect(d.getByText('Song title', { exact: true })).toBeVisible()
  await d.getByLabel('New item name').fill('Qi Made Song')
  await d.getByLabel('Playlist').selectOption('')
  await importButton(d).click()
  await expect(toast('Imported 2 slides.')).toBeVisible()

  const made = (await itemNamed('Qi Made Song'))!
  expect(made.kind).toBe('song')
  expect(made.color, 'a song takes the songs colour').toBe('#e0407a')
  for (const list of (await snapshot()).playlists) expect(list.itemIds, `"${list.name}" got the song`).not.toContain(made.id)
})

test('a new item with no name is named for its first line, and a section label is not a name', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('[Chorus]\nHow great is our God')
  await importInto(d, 'new')
  await expect(d.getByLabel('New item name')).toHaveAttribute('placeholder', 'How great is our God')
  await importButton(d).click()
  await expect(toast('Imported 1 slide.')).toBeVisible()
  expect((await itemNamed('How great is our God'))?.slides.length).toBe(1)
})

test('the playlist that is open is the one the new item is offered', async () => {
  await page.evaluate(([list]) => (window as unknown as { __STORE__: { setState: (p: object) => void } }).__STORE__.setState({ activePlaylistId: list }), [LIST])
  const d = await openFromMenu('Quick import')
  await importInto(d, 'new')
  await expect(d.getByLabel('Playlist')).toHaveValue(LIST)
})

/* ----------------------------------------------------------------- AI */

test('Preview with AI asks the model once, and Import uses that preview instead of asking again', async () => {
  model.answer = () => ({ content: slidesReply('Model slide one', 'Model slide two') })
  const before = (await activeItem()).slides.length
  const asked = model.requests.length

  const d = await openFromMenu('Quick import')
  await field(d, /^Template/).selectOption({ label: 'Sermon Notes · AI' })
  await textBox(d).fill('A sermon about faith.\n\nAnd about hope.')
  await expect(d.getByText('Preview with AI to see the slides')).toBeVisible()
  await page.waitForTimeout(700)
  expect(model.requests.length, 'typing alone asked the model').toBe(asked)

  await d.getByRole('button', { name: 'Preview with AI' }).click()
  await expect(d.getByText('2 slides ready')).toBeVisible({ timeout: 10_000 })
  expect(model.requests.length).toBe(asked + 1)

  await importButton(d).click()
  await expect(toast('Imported 2 slides.')).toBeVisible()
  expect(model.requests.length, 'Import asked the model again for what was on screen').toBe(asked + 1)
  const item = await activeItem()
  expect(item.slides.slice(before).map(textOf)).toEqual(['Model slide one', 'Model slide two'])
})

test('Import without a preview asks the model for the slides itself', async () => {
  model.answer = () => ({ content: slidesReply('Straight in') })
  const before = (await activeItem()).slides.length
  const d = await openFromMenu('Quick import')
  await field(d, /^Template/).selectOption({ label: 'Sermon Notes · AI' })
  await textBox(d).fill('No preview first')
  await importButton(d).click()
  await expect(toast('Imported 1 slide.')).toBeVisible({ timeout: 10_000 })
  expect((await activeItem()).slides.map(textOf).slice(before)).toEqual(['Straight in'])
})

/* --------------------------------------------- closing during an import */

const routes: Array<[string, (d: Locator) => Promise<void>]> = [
  ['Cancel', async (d) => void (await d.getByRole('button', { name: 'Cancel' }).click())],
  ['Esc', async () => void (await page.keyboard.press('Escape'))],
  ['the close button', async (d) => void (await d.getByTitle('Close').click())],
  [
    'a click outside the dialog',
    async () => {
      const [, height] = await viewport()
      await page.mouse.click(8, height - 8)
    }
  ]
]

for (const [name, close] of routes) {
  test(`${name} while the AI is still working imports nothing`, async () => {
    model.answer = () => ({ content: slidesReply('Too late to matter'), delayMs: 2000 })
    const before = await snapshot()
    const slidesBefore = (await activeItem()).slides.length
    const asked = model.requests.length

    const d = await openFromMenu('Quick import')
    await field(d, /^Template/).selectOption({ label: 'Sermon Notes · AI' })
    await textBox(d).fill('Cancel me')
    await importButton(d).click()
    await expect.poll(() => model.requests.length, { message: 'the import never reached the model' }).toBe(asked + 1)
    await expect(importButton(d), 'the import was not waiting').toBeDisabled()

    await close(d)
    await expect(d).toBeHidden()
    // Well past the model's answer.
    await page.waitForTimeout(3200)

    const after = await snapshot()
    expect(after.items.length, 'an item was made after the dialog was closed').toBe(before.items.length)
    expect((await activeItem()).slides.length, 'slides arrived after the dialog was closed').toBe(slidesBefore)
    await expect(toast('Imported')).toHaveCount(0)
    expect(await storeState<boolean>(page, 'quickImportOpen')).toBe(false)
  })
}

test('reopening after a cancelled import gives a fresh dialog that the old import cannot touch', async () => {
  model.answer = () => ({ content: slidesReply('Ghost slide'), delayMs: 1800 })
  const asked = model.requests.length
  const slidesBefore = (await activeItem()).slides.length
  const d = await openFromMenu('Quick import')
  await field(d, /^Template/).selectOption({ label: 'Sermon Notes · AI' })
  await textBox(d).fill('Cancel then reopen')
  await importButton(d).click()
  await expect.poll(() => model.requests.length).toBe(asked + 1)
  await d.getByRole('button', { name: 'Cancel' }).click()

  const again = await openFromMenu('Quick import')
  await expect(textBox(again)).toHaveValue('')
  await page.waitForTimeout(2600)
  await expect(again, 'the old import closed the new dialog').toBeVisible()
  await expect(toast('Imported')).toHaveCount(0)
  expect((await activeItem()).slides.length).toBe(slidesBefore)
  await textBox(again).fill('x')
  await expect(importButton(again), 'the new dialog is still showing the old import as running').toBeEnabled()
})

/* ---------------------------------------------------- stale preview */

test('Import clicked just after a keystroke imports the text as it now stands', async () => {
  const before = (await activeItem()).slides.length
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('Alpha')
  await expect(d.getByText('1 slide ready', { exact: true })).toBeVisible({ timeout: 5000 })

  // Typed and clicked in one turn, far inside the half second the preview waits.
  await page.evaluate(() => {
    const box = document.querySelector('textarea[aria-label="Text to import"]') as HTMLTextAreaElement
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    set.call(box, 'Alpha\n\nBeta\n\nGamma')
    box.dispatchEvent(new Event('input', { bubbles: true }))
    const button = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent?.trim() === 'Import') as HTMLButtonElement
    button.click()
  })
  await expect(toast('Imported 3 slides.')).toBeVisible()
  expect((await activeItem()).slides.slice(before).map(textOf), 'the import brought in the text from before the last keystroke').toEqual([
    'Alpha',
    'Beta',
    'Gamma'
  ])
})

test('changing the template and importing at once uses the new template', async () => {
  const d = await openFromMenu('Quick import')
  await textBox(d).fill('red\ngreen\nblue')
  await expect(d.getByText('1 slide ready', { exact: true })).toBeVisible({ timeout: 5000 })
  await page.evaluate(() => {
    const select = [...document.querySelectorAll('[role="dialog"] label')].find((l) => l.textContent?.startsWith('Template'))!.querySelector('select') as HTMLSelectElement
    const option = [...select.options].find((o) => o.text.startsWith('Prayer Points'))!
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
    set.call(select, option.value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
    const button = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent?.trim() === 'Import') as HTMLButtonElement
    button.click()
  })
  await expect(toast('Imported 3 slides.')).toBeVisible()
})

/* ------------------------------------------------ plan, errors and notes */

test('Import is refused for an AI template the plan does not allow: nothing is made and the model is not asked', async () => {
  const asked = model.requests.length
  const before = await snapshot()
  const slidesBefore = (await activeItem()).slides.length
  // Cloud chosen and nobody signed in: the state of an app whose church has not connected a key.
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
    const d = await openFromMenu('Quick import')
    await field(d, /^Template/).selectOption({ label: 'Sermon Notes · AI' })
    await textBox(d).fill('This must not reach the model')
    await expect(d.getByRole('note')).toContainText('Sign in for AutoSermon Cloud')
    await expect(d.getByRole('button', { name: 'Preview with AI' })).toHaveCount(0)

    await importButton(d).click()
    await expect(d.locator('[class*="errorBox"]')).toContainText('Sign in for AutoSermon Cloud')
    await page.waitForTimeout(600)
    expect(model.requests.length, 'the model was asked despite the plan check').toBe(asked)
    expect((await snapshot()).items.length).toBe(before.items.length)
    expect((await activeItem()).slides.length).toBe(slidesBefore)
    await expect(d, 'the dialog closed on a refused import').toBeVisible()
  } finally {
    await page.evaluate((saved) => (window as unknown as { __STORE__: { setState: (p: object) => void } }).__STORE__.setState(saved), original)
  }
})

test('a failed preview says why and Retry builds it again', async () => {
  const fail = (on: boolean): Promise<void> =>
    h.app.evaluate(({ ipcMain }, flag) => {
      const registry = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
      const g = globalThis as unknown as { __realInvoke?: (...a: unknown[]) => unknown }
      if (flag) {
        const real = registry.get('autosermon:invoke')!
        g.__realInvoke = real
        registry.set('autosermon:invoke', (event: unknown, key: unknown, ...args: unknown[]) => {
          if (key === 'doc:importText') throw new Error('the splitter is offline')
          return real(event, key, ...args)
        })
      } else if (g.__realInvoke) {
        registry.set('autosermon:invoke', g.__realInvoke)
        g.__realInvoke = undefined
      }
    }, on)

  await fail(true)
  try {
    const d = await openFromMenu('Quick import')
    await textBox(d).fill('Retry one\n\nRetry two')
    await expect(d.locator('[class*="errorBox"]')).toContainText('the splitter is offline', { timeout: 5000 })
    await expect(d.getByText(/slides? ready/)).toHaveCount(0)
    await fail(false)
    await d.getByRole('button', { name: 'Retry' }).click()
    await expect(d.getByText('2 slides ready')).toBeVisible({ timeout: 5000 })
    await expect(d.locator('[class*="errorBox"]')).toHaveCount(0)
  } finally {
    await fail(false)
  }
})

test('a template whose script fails still gives slides, with a note saying why', async () => {
  const d = await openFromMenu('Quick import')
  await field(d, /^Template/).selectOption({ label: 'Qi Broken Script · Script' })
  await textBox(d).fill('Broken one\n\nBroken two')
  await expect(d.getByText('2 slides ready')).toBeVisible({ timeout: 5000 })
  await expect(d.locator('[class*="noteBox"]').filter({ hasText: 'qi boom' }), 'the fallback was silent').toBeVisible()

  // A template that works leaves no note behind.
  await field(d, /^Template/).selectOption('')
  await expect(d.locator('[class*="noteBox"]').filter({ hasText: 'qi boom' })).toHaveCount(0)
})

/* ---------------------------------------------------- no AI provider */

test.describe('with no AI provider connected', () => {
  let bare: Harness
  let bareData: string

  test.beforeAll(async () => {
    bareData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-119q2-'))
    bare = await launch({ userData: bareData, env: NO_AI_KEYS })
    await bare.page.waitForFunction(
      () => (window as unknown as { __STORE__: { getState: () => { aiProviders: unknown[] } } }).__STORE__.getState().aiProviders.length > 0
    )
  })
  test.afterAll(async () => {
    await bare?.close()
    rmSync(bareData, { recursive: true, force: true })
  })

  const toService = (): Promise<void> => goTo(bare.page, 'service')

  const openBuilder = async (): Promise<Locator> => {
    await toService()
    await bare.page.getByRole('button', { name: /AI slide builder/ }).click()
    const d = bare.page.getByRole('dialog', { name: 'AI slide builder' })
    await expect(d).toBeVisible()
    return d
  }

  test('the AI slide builder says it needs a provider, and "Set up AI provider" goes to Settings → AI providers', async () => {
    await toService()
    await expect(bare.page.getByRole('button', { name: /AI slide builder/ })).toHaveAttribute('title', 'Needs an AI provider')
    const d = await openBuilder()
    await expect(d.getByTestId('ai-provider-needed')).toContainText('needs an AI provider')
    await expect(d.getByRole('button', { name: 'Preview with AI' })).toHaveCount(0)

    await d.getByRole('button', { name: 'Set up AI provider' }).click()
    await expect(d, 'the dialog stayed over Settings').toBeHidden()
    expect(await storeState<string>(bare.page, 'screen')).toBe('settings')
    expect(await storeState<string>(bare.page, 'settingsPage')).toBe('ai')
  })

  test('"Sign in" goes to Settings → Account', async () => {
    const d = await openBuilder()
    await d.getByTestId('ai-provider-needed').getByRole('button', { name: 'Sign in' }).click()
    await expect(d).toBeHidden()
    expect(await storeState<string>(bare.page, 'settingsPage')).toBe('account')
  })
})
