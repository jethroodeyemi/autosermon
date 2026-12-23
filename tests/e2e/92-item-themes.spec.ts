/**
 * An item's theme is what its slides look like.
 *
 * Reported on a walk through the app: in an item themed "Gradient Colors",
 * three "New slide" slides came out gold, grey and blue — the tile cycled
 * preset backgrounds and never looked at the theme. Items made in the app
 * recorded the default theme from setup without wearing it, the default could
 * not be changed after setup, and the Theme menu called every built-in
 * "(default)". A slide's own Theme entry restyled the whole item.
 *
 * Driven through the real controls, and asserted against the saved slides.
 */
import { expect, test } from '@playwright/test'
import { categoriesIn, goTo, invoke, launch, menuEntry, pickTheme, storeState, type Harness } from './helpers'
import { saveNow } from './saving'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, Schedule, ServiceItem, Settings, Slide, Theme } from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'

let h: Harness

const P = 'e2e92'

const logo: Layer = {
  id: `${P}-logo`,
  kind: 'icon',
  name: 'Logo',
  rect: { x: 40, y: 40, w: 120, h: 120 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  glyph: '✝',
  color: '#ffffff'
}

const theme = (key: string, color: string, over: Partial<Theme> = {}): Theme => ({
  id: `${P}-${key}`,
  name: `${P} ${key}`,
  system: false,
  active: true,
  background: { type: 'solid', value: color },
  textStyle: defaultTextStyle({ color: '#101010', fontWeight: 800 }),
  layers: [],
  sampleText: 'Sample',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...over
})

const GOLD = theme('gold', '#d4a017', { layers: [logo] })
const BLUE = theme('blue', '#1e3a8a')

/*
 * The store, reached the way the other specs reach it. Each call is its own
 * evaluate: the renderer's CSP forbids eval, so a function cannot be shipped
 * across as source and rebuilt there.
 */
interface StoreApi {
  saveTheme: (t: Theme) => Promise<void>
  createItem: (p: Partial<ServiceItem> & { playlistId?: string | null }) => Promise<ServiceItem>
  setActiveItem: (id: string | null) => void
  setOverlay: (o: Record<string, unknown>) => void
  closeOverlays: () => void
  patchSettings: (p: unknown) => Promise<void>
  setSettingsPage: (page: string) => void
}
type Win = { __STORE__: { getState: () => StoreApi } }

const saveThemes = (themes: Theme[]): Promise<void> =>
  h.page.evaluate(async (list) => {
    const s = (window as unknown as Win).__STORE__.getState()
    for (const t of list) await s.saveTheme(t)
  }, themes)

const createItem = (partial: Partial<ServiceItem> & { playlistId?: string | null }): Promise<ServiceItem> =>
  h.page.evaluate((p) => (window as unknown as Win).__STORE__.getState().createItem(p), partial)

const setActiveItem = (id: string): Promise<void> =>
  h.page.evaluate((i) => (window as unknown as Win).__STORE__.getState().setActiveItem(i), id)

const setOverlay = (overlay: Record<string, unknown>): Promise<void> =>
  h.page.evaluate((o) => (window as unknown as Win).__STORE__.getState().setOverlay(o), overlay)

const closeOverlays = (): Promise<void> =>
  h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlays())

const setDefaultTheme = (id: string | null): Promise<void> =>
  h.page.evaluate((i) => (window as unknown as Win).__STORE__.getState().patchSettings({ ui: { defaultThemeId: i } }), id)

const itemById = async (id: string): Promise<ServiceItem> =>
  (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === id)!

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

const textOf = (slide: Slide): Extract<Layer, { kind: 'text' }> =>
  slide.layers.find((l): l is Extract<Layer, { kind: 'text' }> => l.kind === 'text')!

/** A slide wears a theme: its background, its text style, and its stamped layers. */
const expectWears = (slide: Slide, t: Theme, why: string): void => {
  expect(slide.background, `${why}: background`).toMatchObject({ type: t.background.type, value: t.background.value })
  expect(textOf(slide).style.color, `${why}: text colour`).toBe(t.textStyle.color)
  expect(textOf(slide).style.fontWeight, `${why}: text weight`).toBe(t.textStyle.fontWeight)
  const stamped = slide.layers.filter((l) => l.id.startsWith('theme-layer:'))
  expect(stamped.length, `${why}: theme layers`).toBe(t.layers.length)
}

/** The "New slide" control the grid shows: the empty state's button, or the tile after the slides. */
const newSlideButton = () =>
  h.page.locator('[data-tour="slides"]').getByRole('button', { name: /New slide$/ }).first()

test.beforeAll(async () => {
  h = await launch()
  await saveThemes([GOLD, BLUE])
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

test('the sample service carries notes on the slides that are spoken over', async () => {
  const snap = await snapshot()
  const assets = snap.items.find((i) => i.name === 'Service Assets')!
  expect(assets.slides.length).toBeGreaterThan(0)
  for (const slide of assets.slides) expect(slide.notes?.trim(), `"${slide.title}" has no notes`).toBeTruthy()

  const sermon = snap.items.find((i) => i.name === 'Sample Sermon')
  expect(sermon, 'a new library should have a sermon to follow').toBeTruthy()
  expect(sermon!.kind).toBe('presentation')
  for (const slide of sermon!.slides) expect(slide.notes?.trim(), `"${slide.title}" has no notes`).toBeTruthy()

  // A song is followed by its lyrics, not notes.
  const grace = snap.items.find((i) => i.name === 'Amazing Grace')!
  for (const slide of grace.slides) expect(slide.notes ?? '').toBe('')

  // The sample schedule's sermon is preached from it, so running the sample shows the deck following.
  const sample = snap.schedules.find((s: Schedule) => s.id === 'schedule-default')!
  expect(sample.sessions.find((s) => s.kind === 'word')?.presentationId).toBe(sermon!.id)
})

test('"New slide" in the grid takes the item’s theme, every time', async () => {
  const made = await createItem({ name: 'E2E92 gold item', themeId: GOLD.id, playlistId: null })
  await setActiveItem(made.id)

  for (let n = 1; n <= 3; n += 1) {
    await newSlideButton().click()
    await expect.poll(async () => (await itemById(made.id)).slides.length).toBe(n)
  }

  const item = await itemById(made.id)
  item.slides.forEach((slide, i) => expectWears(slide, GOLD, `new slide ${i + 1}`))
  expect(new Set(item.slides.map((s) => s.background.value)).size, 'the new slides differ from each other').toBe(1)

  // Written to the library that way, not only drawn.
  const saved = (await snapshot()).items.find((i) => i.id === made.id)!
  saved.slides.forEach((slide, i) => expectWears(slide, GOLD, `saved slide ${i + 1}`))
})

test('the editor’s add-slide button takes the item’s theme too', async () => {
  const made = await createItem({ name: 'E2E92 editor item', themeId: BLUE.id, playlistId: null })
  await setOverlay({ editorOpen: true, editorItemId: made.id })
  await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })

  await h.page.locator('button[title="Add slide"]').click()
  await h.page.locator('button[title="Add slide"]').click()
  await saveNow(h.page)
  await expect.poll(async () => (await itemById(made.id)).slides.length, { timeout: 8000 }).toBe(2)

  const item = await itemById(made.id)
  item.slides.forEach((slide, i) => expectWears(slide, BLUE, `editor slide ${i + 1}`))
  await closeOverlays()
})

test('an item with no theme of its own adds new slides in the default theme', async () => {
  /*
   * Reported from the desk: an announcements item brought in without a theme
   * added "New slide" in a teal and then a brown gradient, with plain text,
   * while the default theme for new things was one with no background at all.
   */
  const was = (await storeState<Settings>(h.page, 'settings')).ui.defaultThemeId
  await setDefaultTheme(GOLD.id)
  const now = Date.now()
  const bare = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: 'e2e92-unthemed',
    kind: 'presentation',
    name: 'E2E92 unthemed item',
    color: '#8b9cf5',
    slides: [],
    tags: [],
    arrangement: null,
    folderId: null,
    themeId: null,
    createdAt: now,
    updatedAt: now
  })
  await expect.poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).some((i) => i.id === bare.id)).toBe(true)
  await setActiveItem(bare.id)
  await newSlideButton().click()
  await newSlideButton().click()
  await expect.poll(async () => (await itemById(bare.id)).slides.length).toBe(2)
  ;(await itemById(bare.id)).slides.forEach((slide, i) => expectWears(slide, GOLD, `grid slide ${i + 1}`))

  // And in the editor.
  await setOverlay({ editorOpen: true, editorItemId: bare.id })
  await h.page.waitForSelector('text=Slide editor', { timeout: 10_000 })
  await h.page.locator('button[title="Add slide"]').click()
  await saveNow(h.page)
  await expect.poll(async () => (await itemById(bare.id)).slides.length, { timeout: 8000 }).toBe(3)
  const item = await itemById(bare.id)
  expectWears(item.slides[2]!, GOLD, 'editor slide')
  // The item is still unthemed: its other slides are its own.
  expect(item.themeId).toBeNull()
  await closeOverlays()
  await setDefaultTheme(was)
})

test('a slide’s own Theme entry changes that slide only', async () => {
  const made = await createItem({ name: 'E2E92 one slide', themeId: GOLD.id, playlistId: null })
  await setActiveItem(made.id)
  for (let n = 1; n <= 3; n += 1) {
    await newSlideButton().click()
    await expect.poll(async () => (await itemById(made.id)).slides.length).toBe(n)
  }

  const openSlideTheme = async (index: number) => {
    await h.page.locator(`[data-slide-index="${index}"]`).first().click({ button: 'right' })
    await h.page.locator('[role="menu"] button', { hasText: /^Theme/ }).hover()
    const sub = h.page.locator('[role="menu"][aria-label="Theme"]')
    await expect(sub).toBeVisible()
    // The themes by category: the church's own are in My themes.
    await menuEntry(h.page, 'My themes', sub).hover()
    const mine = h.page.locator('[role="menu"][aria-label="My themes"]')
    await expect(mine).toBeVisible()
    return mine
  }

  // The tick is the theme the slide is wearing.
  let sub = await openSlideTheme(1)
  await expect(sub.locator('button', { hasText: GOLD.name })).toContainText('✓')
  await expect(sub.locator('button', { hasText: BLUE.name })).not.toContainText('✓')

  await sub.locator('button', { hasText: BLUE.name }).click()
  await expect.poll(async () => (await itemById(made.id)).slides[1].background.value).toBe(BLUE.background.value)

  const item = await itemById(made.id)
  expectWears(item.slides[1], BLUE, 'the slide that was changed')
  expectWears(item.slides[0], GOLD, 'the slide before it')
  expectWears(item.slides[2], GOLD, 'the slide after it')
  expect(item.themeId, 'the item keeps its own theme').toBe(GOLD.id)

  sub = await openSlideTheme(1)
  await expect(sub.locator('button', { hasText: BLUE.name })).toContainText('✓')
  await expect(sub.locator('button', { hasText: GOLD.name })).not.toContainText('✓')
  await h.page.keyboard.press('Escape')
})

test('a new presentation starts in the default theme, and looks it', async () => {
  await setDefaultTheme(GOLD.id)
  const before = await snapshot()

  await h.page.click('button:has-text("+ Add content")')
  await h.page.click('[role="menu"] >> text="New presentation"')
  await h.page.waitForSelector('text=Library folder', { timeout: 5000 })
  await h.page.selectOption('select[aria-label="Playlist"]', ' none')
  await h.page.click('button:has-text("Continue")')

  await expect.poll(async () => (await snapshot()).items.length, { timeout: 6000 }).toBe(before.items.length + 1)
  const made = (await snapshot()).items.find((i) => !before.items.some((b) => b.id === i.id))!
  expect(made.themeId).toBe(GOLD.id)
  expect(made.slides.length).toBeGreaterThan(0)
  made.slides.forEach((slide, i) => expectWears(slide, GOLD, `new presentation slide ${i + 1}`))
})

test('a song made through Import text starts in the default theme', async () => {
  await setDefaultTheme(BLUE.id)
  const before = await snapshot()

  await setOverlay({ quickImportOpen: true })
  const dialog = h.page.getByRole('dialog', { name: 'Import text' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Import into').selectOption('new')
  await dialog
    .getByLabel('Text to import')
    .fill('[Verse 1]\nBlessed assurance, Jesus is mine\n\n[Chorus]\nThis is my story, this is my song')
  await dialog.getByLabel('Presentation name').fill('E2E92 song')
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()

  await expect.poll(async () => (await snapshot()).items.length, { timeout: 8000 }).toBe(before.items.length + 1)
  const made = (await snapshot()).items.find((i) => i.name === 'E2E92 song')!
  expect(made.themeId).toBe(BLUE.id)
  made.slides.forEach((slide, i) => expectWears(slide, BLUE, `imported song slide ${i + 1}`))
})

test('the default can be changed in Settings → Themes, and new items follow it', async () => {
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setSettingsPage('themes'))
  const field = h.page.locator('[data-default-theme="items"]')
  await expect(field).toBeVisible()

  await pickTheme(h.page, field, 'My themes', GOLD.name)
  await expect.poll(async () => (await storeState<Settings>(h.page, 'settings')).ui.defaultThemeId).toBe(GOLD.id)
  let made = await createItem({ name: 'E2E92 after settings', playlistId: null, slides: [] })
  expect(made.themeId).toBe(GOLD.id)

  // "None" is a choice too: new items are left unthemed.
  await field.click()
  await menuEntry(h.page, 'None').click()
  await expect.poll(async () => (await storeState<Settings>(h.page, 'settings')).ui.defaultThemeId).toBeNull()
  made = await createItem({ name: 'E2E92 no theme', playlistId: null })
  expect(made.themeId).toBeNull()

  await pickTheme(h.page, field, 'My themes', BLUE.name)
  await expect.poll(async () => (await storeState<Settings>(h.page, 'settings')).ui.defaultThemeId).toBe(BLUE.id)
})

test('the Theme menu tags the default, not every built-in', async () => {
  await goTo(h.page, 'service')
  const made = await createItem({ name: 'E2E92 menu item', themeId: GOLD.id, playlistId: null })
  await setActiveItem(made.id)

  await h.page.getByRole('button', { name: /^Theme ▾/ }).click()
  const menu = h.page.locator('[role="menu"]').last()
  await expect(menu).toBeVisible()
  await expect(menu).not.toContainText('(default)')

  // The themes by category; the default for new items is BLUE (set above), and the item wears GOLD, both in My themes.
  await menuEntry(h.page, 'My themes').first().hover()
  const mine = h.page.locator('[role="menu"][aria-label="My themes"]')
  await expect(mine).toBeVisible()
  await expect(mine.getByRole('menuitemcheckbox', { name: new RegExp(`^${BLUE.name}\\s*Default$`) })).toBeVisible()
  // Its name carries the ✓ as well, so matched from the start.
  await expect(mine.getByRole('menuitemcheckbox', { name: new RegExp(`^${GOLD.name}`) })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  // Only the default is tagged, in every category.
  let tagged = 0
  for (const category of await categoriesIn(h.page)) {
    await menuEntry(h.page, category).first().hover()
    const sub = h.page.locator(`[role="menu"][aria-label="${category}"]`)
    await expect(sub).toBeVisible()
    tagged += await sub.getByRole('menuitemcheckbox').filter({ hasText: 'Default' }).count()
  }
  expect(tagged, 'only the default theme is tagged').toBe(1)
  await h.page.keyboard.press('Escape')
})

test('a slide with no fill shows as see-through in the grid, and stays see-through on the program', async () => {
  /*
   * Reported on a walk through the app: slides with no fill drew over the
   * tile's own black, so they looked as if they had a black background. The
   * grid shows the checkerboard the editors use; the program keeps no fill,
   * or the media layer could not show behind them.
   */
  const CLEAR = theme('clear', 'transparent', {
    background: { type: 'none', value: '' },
    textStyle: defaultTextStyle({ color: '#ffffff' })
  })
  await saveThemes([CLEAR])
  await goTo(h.page, 'service')

  /** Whether anything in the element, or the element itself, is drawn with the checkerboard. */
  const checkered = (selector: string): Promise<boolean | null> =>
    h.page.evaluate((sel) => {
      const root = document.querySelector(sel)
      if (!root) return null
      return [root, ...Array.from(root.querySelectorAll('*'))].some((el) =>
        getComputedStyle(el).backgroundImage.includes('conic-gradient')
      )
    }, selector)
  const firstCard = '[data-tour="slides"] [data-slide-index="0"]'

  const solid = await createItem({ name: 'E2E92 solid tiles', themeId: BLUE.id, playlistId: null })
  await setActiveItem(solid.id)
  await newSlideButton().click()
  await expect.poll(async () => (await itemById(solid.id)).slides.length).toBe(1)
  await expect.poll(() => checkered(firstCard), { message: 'a filled slide was drawn over the checkerboard' }).toBe(false)

  const clear = await createItem({ name: 'E2E92 clear tiles', themeId: CLEAR.id, playlistId: null })
  await setActiveItem(clear.id)
  await newSlideButton().click()
  await expect.poll(async () => (await itemById(clear.id)).slides.length).toBe(1)
  expect((await itemById(clear.id)).slides[0]!.background.type).toBe('none')
  await expect.poll(() => checkered(firstCard), { message: 'a slide with no fill looked black in the grid' }).toBe(true)

  // A click on the card sends it live.
  await h.page.locator(firstCard).click()
  await expect.poll(async () => (await invoke<{ content: unknown }>(h.page, 'program:state')).content).not.toBeNull()
  await expect
    .poll(() => checkered('[data-program-content]'), { message: 'the program drew the checkerboard over the media layer' })
    .toBe(false)
  await invoke(h.page, 'program:clear')
})
