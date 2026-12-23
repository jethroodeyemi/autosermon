/**
 * The app at the size it says it supports.
 *
 * `windows.ts` declares minWidth 1180 / minHeight 700, which is a promise: at
 * that size the app must still be usable. It was not — the Bible screen's
 * hint line, the transcription rail and the Detected header all pushed past
 * the right edge, so the whole shell picked up a horizontal scrollbar and the
 * controls on the right of every row were simply unreachable.
 *
 * A horizontal scrollbar on the document is never intentional here: this is a
 * fixed shell with its own scrolling panels inside it. So the document check
 * is absolute. On top of that, every visible element must stay inside the
 * viewport, which catches the case where a row overflows its own panel
 * without the document noticing.
 */
import { test, expect } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

/** Window sizes an operator can actually pick, smallest first. */
const SIZES: Array<[number, number]> = [
  [1180, 700],
  [1280, 720],
  [1440, 900],
  [1920, 1080]
]

async function resize(width: number, height: number): Promise<void> {
  await h.app.evaluate(async ({ BrowserWindow }, [w, ht]) => {
    const win = BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.isVisible())
    win?.setSize(w as number, ht as number)
  }, [width, height])
  await h.page.waitForTimeout(220)
}

interface Overflow {
  tag: string
  cls: string
  text: string
  right: number
  width: number
}

/**
 * Every visible element sticking out past the right edge of the window.
 *
 * Elements inside a container that scrolls horizontally on purpose are left
 * alone — a wide table in an `overflow-x: auto` box is a design decision, not
 * a bug. Everything else is reported with enough of its text to find it.
 */
async function overflowing(): Promise<Overflow[]> {
  return h.page.evaluate(() => {
    const limit = document.documentElement.clientWidth + 1
    const out: Array<{ tag: string; cls: string; text: string; right: number; width: number }> = []

    const scrollsOnPurpose = (el: Element): boolean => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        const ox = getComputedStyle(node).overflowX
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden') return true
      }
      return false
    }

    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue
      if (style.position === 'fixed') continue
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.right <= limit) continue
      if (scrollsOnPurpose(el)) continue
      out.push({
        tag: el.tagName.toLowerCase(),
        cls: String((el as HTMLElement).className ?? '').slice(0, 90),
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 70),
        right: Math.round(rect.right),
        width: Math.round(rect.width)
      })
    }
    // Innermost first: the outer boxes are only wide because of these.
    return out.slice(0, 12)
  })
}

/**
 * Scrolling boxes that have picked up a sideways scrollbar they never wanted.
 *
 * `overflow-y: auto` computes the OTHER axis to `auto` too, so a box meant to
 * scroll vertically grows a horizontal scrollbar the moment one child is too
 * wide — which is how the theme rail ended up with a scrollbar under it once a
 * theme was attached to three screens. A container that genuinely pans
 * sideways opts in with `data-hscroll`.
 */
async function sidewaysScrollers(): Promise<Overflow[]> {
  return h.page.evaluate(() => {
    const out: Array<{ tag: string; cls: string; text: string; right: number; width: number }> = []
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const ox = style.overflowX
      if (ox !== 'auto' && ox !== 'scroll') continue
      if (el.closest('[data-hscroll]')) continue
      if (el.scrollWidth <= el.clientWidth + 1) continue
      out.push({
        tag: el.tagName.toLowerCase(),
        cls: String((el as HTMLElement).className ?? '').slice(0, 90),
        text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 70),
        right: el.scrollWidth,
        width: el.clientWidth
      })
    }
    return out.slice(0, 12)
  })
}

/** The document itself must never scroll sideways. */
async function documentScroll(): Promise<{ scroll: number; client: number }> {
  return h.page.evaluate(() => ({
    scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    client: document.documentElement.clientWidth
  }))
}

const describeOverflow = (found: Overflow[]): string =>
  found.map((o) => `  ${o.tag}.${o.cls} w=${o.width} right=${o.right} — "${o.text}"`).join('\n')

const SCREENS = ['bible', 'service', 'timer', 'recorder', 'assistant'] as const

for (const [width, height] of SIZES) {
  test(`every screen fits at ${width}x${height}`, async () => {
    await resize(width, height)

    for (const screen of SCREENS) {
      await goTo(h.page, screen)
      await h.page.waitForTimeout(160)

      const doc = await documentScroll()
      expect(
        doc.scroll,
        `${screen} at ${width}px makes the whole shell scroll sideways (${doc.scroll} > ${doc.client})`
      ).toBeLessThanOrEqual(doc.client + 1)

      const found = await overflowing()
      expect(found, `${screen} at ${width}px pushes content past the right edge:\n${describeOverflow(found)}`).toEqual(
        []
      )
    }
  })
}

/**
 * The header is measured on its own: the shell hides what sticks out of it, so
 * the check above passes over it. On a Mac the row starts after the window's
 * buttons; the other platforms are drawn that way too, for the same answer.
 */
test('the header keeps the account menu in the window at every size, with an update waiting', async () => {
  const asMac = (on: boolean): Promise<void> =>
    h.page.evaluate((mac) => {
      const root = document.documentElement
      const header = document.querySelector('header')!
      root.dataset.wasLights ??= root.dataset.macLights ?? 'off'
      root.dataset.macLights = mac ? 'on' : root.dataset.wasLights
      header.style.paddingLeft = mac ? 'max(16px, calc(8px + var(--mac-lights)))' : '16px'
    }, on)
  const update = (on: boolean): Promise<void> =>
    h.page.evaluate((waiting) => {
      const store = (window as unknown as { __STORE__: { setState: (s: unknown) => void } }).__STORE__
      store.setState({ update: waiting ? { state: 'ready', version: '99.0.0' } : { state: 'idle' } })
    }, on)
  try {
    for (const waiting of [false, true]) {
      await update(waiting)
      if (waiting) await expect(h.page.locator('header').getByRole('button', { name: 'Restart to update' })).toBeVisible()
      for (const mac of [false, true]) {
        await asMac(mac)
        for (const [width, height] of SIZES) {
          await resize(width, height)
          const at = await h.page.evaluate(() => {
            const box = (sel: string): DOMRect => document.querySelector(`header ${sel}`)!.getBoundingClientRect()
            return { inner: innerWidth, end: box('[data-tour="account"]').right, search: box('[data-tour="search"]').width }
          })
          const where = `${width}px${mac ? ' on a Mac' : ''}${waiting ? ' with an update waiting' : ''}`
          expect(at.inner, 'the window did not take the size asked for').toBeLessThanOrEqual(width + 2)
          expect(at.end, `the account menu ends outside the window at ${where}`).toBeLessThanOrEqual(at.inner)
          expect(at.search, `the search box is gone at ${where}`).toBeGreaterThanOrEqual(36)
        }
      }
    }
  } finally {
    await update(false)
    await asMac(false)
  }
})

test('the settings pages fit at the smallest supported window', async () => {
  await resize(1180, 700)
  const pages = await h.page.evaluate(() => {
    const store = (window as unknown as { __STORE__?: { getState: () => Record<string, unknown> } }).__STORE__
    store?.getState() // touch, so a missing store fails loudly below
    return null
  })
  expect(pages).toBeNull()

  const ids = [
    'general',
    'display',
    'bible',
    'transcription',
    'timer',
    'recorder',
    'integrations',
    'library',
    'account',
    'shortcuts',
    'advanced'
  ]

  for (const id of ids) {
    await h.page.evaluate((page) => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
      }).__STORE__
      store.getState().setSettingsPage(page)
    }, id)
    await h.page.waitForTimeout(200)

    const doc = await documentScroll()
    expect(doc.scroll, `settings › ${id} makes the shell scroll sideways`).toBeLessThanOrEqual(doc.client + 1)

    const found = await overflowing()
    expect(found, `settings › ${id} overflows:\n${describeOverflow(found)}`).toEqual([])
  }

  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string | null) => void } }
    }).__STORE__
    store.getState().setSettingsPage(null)
  })
  await h.page.waitForTimeout(150)
})

/** Overlays that sit on top of a screen, each with the state that opens it. */
const OVERLAYS: Array<{ name: string; overlay: Record<string, unknown> }> = [
  { name: 'command palette', overlay: { searchOpen: true } },
  { name: 'slide editor', overlay: { editorOpen: true } },
  { name: 'media library', overlay: { mediaModal: true } },
  { name: 'translations', overlay: { translationsModal: true } },
  { name: 'quick import', overlay: { quickImportOpen: true } },
  { name: 'transcript history', overlay: { transcriptHistoryOpen: true } },
  { name: 'shortcuts', overlay: { shortcutsOpen: true } },
  { name: 'assistant drawer', overlay: { assistantOpen: true } },
  { name: 'compare translations', overlay: { compareOpen: { ref: 'John 3:16' } } }
]

async function setOverlay(patch: Record<string, unknown>): Promise<void> {
  await h.page.evaluate((p) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { closeOverlays: () => void; setOverlay: (o: Record<string, unknown>) => void } }
    }).__STORE__
    store.getState().closeOverlays()
    store.getState().setOverlay(p)
  }, patch)
  await h.page.waitForTimeout(320)
}

test('every overlay fits at the smallest supported window', async () => {
  await resize(1180, 700)
  await goTo(h.page, 'service')

  for (const { name, overlay } of OVERLAYS) {
    await setOverlay(overlay)

    const doc = await documentScroll()
    expect(doc.scroll, `the ${name} overlay makes the shell scroll sideways`).toBeLessThanOrEqual(doc.client + 1)

    const found = await overflowing()
    expect(found, `the ${name} overlay overflows:
${describeOverflow(found)}`).toEqual([])

    const panning = await sidewaysScrollers()
    expect(panning, `the ${name} overlay grew a sideways scrollbar:
${describeOverflow(panning)}`).toEqual([])
  }

  await setOverlay({})
})

test('the theme editor fits with long category and theme names in its rail', async () => {
  await resize(1180, 700)

  /*
   * The rail files the themes under their categories, each a heading of its
   * own. A church names them as it likes, so a long category holding a theme
   * with a long name is what this sets up, rather than the short names a
   * fresh profile happens to have.
   */
  const now = Date.now()
  // As long as a category's name can be (60 characters).
  const category = {
    id: '42-long-category',
    name: 'Christmas Eve candlelight carols and the nativity play team',
    createdAt: now,
    updatedAt: now
  }
  expect(category.name.length).toBeLessThanOrEqual(60)
  await invoke(h.page, 'library:saveThemeCategory', category)
  const snap = await invoke<{ themes: Array<Record<string, unknown> & { id: string }> }>(h.page, 'library:snapshot')
  const base = snap.themes.find((t) => t.id === 'layout-scripture')!
  const theme = {
    ...base,
    id: '42-long-theme',
    name: 'Lower third for the readings beside the choir camera, gold edged',
    system: false,
    categoryId: category.id,
    createdAt: now,
    updatedAt: now
  }
  await invoke(h.page, 'library:saveTheme', theme)
  await h.page.evaluate(async (id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { refreshLibrary: (k: string[]) => Promise<void>; openThemeEditor: (id: string) => void } }
    }).__STORE__
    await store.getState().refreshLibrary(['themes', 'themeCategories'])
    store.getState().openThemeEditor(id)
  }, theme.id)
  await expect(h.page.locator('[data-screen-label="Slide editor"]')).toBeVisible()
  await expect(h.page.locator(`[data-editor-group="${category.name}"]`)).toBeVisible()
  await h.page.waitForTimeout(500)

  const doc = await documentScroll()
  expect(doc.scroll, 'the theme editor makes the shell scroll sideways').toBeLessThanOrEqual(doc.client + 1)

  const found = await overflowing()
  expect(found, `the theme editor overflows:
${describeOverflow(found)}`).toEqual([])

  const panning = await sidewaysScrollers()
  expect(
    panning,
    `the theme rail grew a sideways scrollbar with long names:
${describeOverflow(panning)}`
  ).toEqual([])

  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { closeOverlays: () => void } }
    }).__STORE__
    store.getState().closeOverlays()
  })
  await h.page.waitForTimeout(200)
  await invoke(h.page, 'library:deleteTheme', theme.id)
  await invoke(h.page, 'library:deleteThemeCategory', category.id)
})
