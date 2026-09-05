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

test('the output theme editor fits with long names attached to every screen', async () => {
  await resize(1180, 700)

  /*
   * The rail's subtitle lists every screen a theme drives. One theme on three
   * screens with real names is what put a scrollbar under the whole rail, so
   * that is what this sets up rather than the one short name a fresh profile
   * happens to have.
   */
  const outputs = await invoke<Array<{ id: string; windowed: boolean }>>(h.page, 'program:outputs')
  await invoke(h.page, 'program:addOutput', 'Foyer overflow screen')
  await invoke(h.page, 'program:addOutput', 'Nursery and creche screen')
  for (const o of outputs) {
    await invoke(h.page, 'program:updateOutput', o.id, { name: `${o.name ?? 'Screen'} — main auditorium` })
  }

  const all = await invoke<Array<{ id: string }>>(h.page, 'program:outputs')
  await h.page.evaluate((id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setOverlay: (o: Record<string, unknown>) => void } }
    }).__STORE__
    store.getState().setOverlay({ layoutOpen: true, layoutOutputId: id })
  }, all[0]?.id ?? null)
  await h.page.waitForTimeout(500)

  const doc = await documentScroll()
  expect(doc.scroll, 'the output theme editor makes the shell scroll sideways').toBeLessThanOrEqual(doc.client + 1)

  const found = await overflowing()
  expect(found, `the output theme editor overflows:
${describeOverflow(found)}`).toEqual([])

  const panning = await sidewaysScrollers()
  expect(
    panning,
    `the theme rail grew a sideways scrollbar with long screen names:
${describeOverflow(panning)}`
  ).toEqual([])

  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setOverlay: (o: Record<string, unknown>) => void } }
    }).__STORE__
    store.getState().setOverlay({ layoutOpen: false })
  })
  await h.page.waitForTimeout(200)

  for (const o of await invoke<Array<{ id: string; windowed: boolean }>>(h.page, 'program:outputs')) {
    if (o.windowed) await invoke(h.page, 'program:removeOutput', o.id)
  }
})
