/**
 * The menu's keys, pressed as keys.
 *
 * Every other spec reaches the menu by calling a menu item's click from main,
 * or by sending a key through Playwright, which never offers the key to the
 * menu: so no accelerator had been proven, and the ones that clash with the
 * page's own keys, or with a setting, had never been seen to. These press the
 * key the way a keyboard does (webContents.sendInputEvent), so the page gets
 * it first and the menu gets what the page leaves.
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import type { ProgramState, ServiceItem, Slide } from '../../src/shared/types'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { MOD, blurFocus, nativeKey } from './keys'

let h: Harness

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

const grouped = (text: string, group: string): Slide => ({ ...textSlide(text), group })

const song: ServiceItem = {
  id: makeId(),
  kind: 'song',
  name: 'Menu Keys Song',
  color: '#e0407a',
  slides: [
    grouped('Verse words for the menu keys song', 'Verse 1'),
    grouped('Chorus words for the menu keys song', 'Chorus'),
    grouped('Bridge words for the menu keys song', 'Bridge')
  ],
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
}

const presentation = (name: string, slides: Slide[]): ServiceItem => ({ ...song, id: makeId(), kind: 'presentation', name, slides })
/** A presentation whose slides carry section names, and one that has none. */
const sectioned = presentation('Menu Keys Sectioned', [grouped('Opening words', 'Verse 1'), grouped('Closing words', 'Chorus')])
const plain = presentation('Menu Keys Plain', [textSlide('First point'), textSlide('Second point')])

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const liveIndex = async (): Promise<number | null> => {
  const c = (await program()).content
  return c?.type === 'slide' ? c.slideIndex : null
}
const card = (index: number) => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } }).__STORE__.getState()
      void s[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

/** The menu:action events the page has been sent since this was last read. */
const actions = (): Promise<string[]> =>
  h.page.evaluate(() => ((window as unknown as { __ACTIONS__: string[] }).__ACTIONS__ ?? []).splice(0))

/** The menu item with this id or label path, as the system menu holds it. */
const menuItem = <T>(path: string[], read: 'checked' | 'accelerator' | 'enabled'): Promise<T> =>
  h.app.evaluate(
    ({ Menu }, [labels, what]) => {
      let items = Menu.getApplicationMenu()?.items ?? []
      let found: Electron.MenuItem | undefined
      for (const label of labels as string[]) {
        found = items.find((m) => m.label.replace(/&/g, '') === label)
        if (!found) throw new Error(`no menu item ${labels.join(' > ')}`)
        items = found.submenu?.items ?? []
      }
      return (found as unknown as Record<string, unknown>)[what as string]
    },
    [path, read] as const
  ) as Promise<T>

const openDeck = async (item: ServiceItem = song): Promise<void> => {
  await goTo(h.page, 'service')
  await store('setActiveItem', item.id)
  await expect(card(item.slides.length - 1)).toBeVisible({ timeout: 8000 })
  await invoke(h.page, 'program:clear')
  await blurFocus(h.page)
}

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'settings:patch', { songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true } })
  for (const item of [song, sectioned, plain]) await invoke(h.page, 'library:saveItem', item)
  await h.page.evaluate(() => {
    const w = window as unknown as { __ACTIONS__: string[]; autosermon: { on: (cb: (e: { type: string; action?: string }) => void) => void } }
    w.__ACTIONS__ = []
    w.autosermon.on((e) => {
      if (e.type === 'menu:action') w.__ACTIONS__.push(e.action ?? '')
    })
  })
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test.describe('a section key is a bare letter', () => {
  test('Ctrl+C, Ctrl+V and Ctrl+1 do not send a section live', async () => {
    await openDeck()
    for (const key of ['c', 'v', '1']) {
      await h.page.keyboard.press(`Control+${key}`)
      await nativeKey(h, key.toUpperCase(), [MOD])
    }
    await h.page.waitForTimeout(500)
    expect(await liveIndex(), 'a modified letter went live as a section').toBeNull()
    // The same letter, bare, is the section.
    await h.page.keyboard.press('c')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(1)
  })

  test('Ctrl+Shift+B is Blackout, and does not send the Bridge', async () => {
    await openDeck()
    const before = (await program()).blackout
    await nativeKey(h, 'B', [MOD, 'shift'])
    await expect.poll(async () => (await program()).blackout).toBe(!before)
    expect(await liveIndex(), 'the Bridge went live under Blackout').toBeNull()
    await nativeKey(h, 'B', [MOD, 'shift'])
    await expect.poll(async () => (await program()).blackout).toBe(before)
  })

  test('Alt+B is not the Bridge either', async () => {
    await openDeck()
    await h.page.keyboard.press('Alt+b')
    await h.page.waitForTimeout(400)
    expect(await liveIndex()).toBeNull()
  })
})

test.describe('Only when a song is open', () => {
  test.afterAll(async () => {
    await invoke(h.page, 'settings:patch', { songs: { onlyWhenLyricDeck: true } })
  })

  test('on, section keys leave a presentation alone; off, they work on its section names', async () => {
    await invoke(h.page, 'settings:patch', { songs: { onlyWhenLyricDeck: true } })
    await openDeck(sectioned)
    await h.page.keyboard.press('c')
    await h.page.waitForTimeout(500)
    expect(await liveIndex(), 'a presentation took a section key while the switch was on').toBeNull()

    await invoke(h.page, 'settings:patch', { songs: { onlyWhenLyricDeck: false } })
    await h.page.waitForTimeout(250)
    await h.page.keyboard.press('c')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(1)
    // A song works either way.
    await openDeck(song)
    await h.page.keyboard.press('b')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(2)
  })

  test('E opens the editor on a plain presentation whichever way it is set', async () => {
    for (const only of [true, false]) {
      await invoke(h.page, 'settings:patch', { songs: { onlyWhenLyricDeck: only } })
      await openDeck(plain)
      await card(1).click()
      await h.page.keyboard.press('e')
      await expect.poll(() => storeState<boolean>(h.page, 'editorOpen'), { message: `E with the switch ${only ? 'on' : 'off'}` }).toBe(true)
      await store('closeOverlays')
      await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(false)
    }
  })
})
