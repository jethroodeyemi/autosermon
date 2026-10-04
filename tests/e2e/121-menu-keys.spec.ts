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
import { chordToAccelerator } from '../../src/shared/accelerator'
import { DEFAULT_HOTKEYS, makeId, textSlide } from '../../src/shared/defaults'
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

test.describe('Ctrl+Enter is Output On', () => {
  const live = async (): Promise<boolean> => (await program()).live
  /** Puts the focus in a field of this kind, made for the purpose. */
  const focusField = (kind: 'input' | 'editable'): Promise<void> =>
    h.page.evaluate((k) => {
      document.getElementById('spec121-field')?.remove()
      const el = document.createElement(k === 'input' ? 'input' : 'div')
      el.id = 'spec121-field'
      if (k === 'editable') {
        el.setAttribute('contenteditable', 'true')
        el.textContent = 'words'
      }
      el.tabIndex = 0
      document.body.appendChild(el)
      el.focus()
    }, kind)
  const clearField = (): Promise<void> => h.page.evaluate(() => document.getElementById('spec121-field')?.remove())

  test.beforeEach(async () => {
    await invoke(h.page, 'program:setLive', false)
    await expect.poll(live).toBe(false)
    await openDeck()
  })
  test.afterEach(async () => {
    await clearField()
    await store('closeOverlays')
    await invoke(h.page, 'program:setLive', false)
  })

  test('turns every screen on from the deck', async () => {
    await nativeKey(h, 'Return', [MOD])
    await expect.poll(live).toBe(true)
  })

  test('does not turn them on from a text box or editable text', async () => {
    for (const kind of ['input', 'editable'] as const) {
      await focusField(kind)
      await nativeKey(h, 'Return', [MOD])
      await h.page.waitForTimeout(500)
      expect(await live(), `Ctrl+Enter in ${kind === 'input' ? 'a text box' : 'editable text'} turned the output on`).toBe(false)
    }
  })

  test('does not turn them on from an open dialog', async () => {
    await store('setOverlay', { shortcutsOpen: true })
    await expect(h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    await h.page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByRole('button', { name: 'Close' }).first().focus()
    await nativeKey(h, 'Return', [MOD])
    await h.page.waitForTimeout(500)
    expect(await live(), 'Ctrl+Enter in a dialog turned the output on').toBe(false)
  })

  test('the menu entry still turns them on while a text box has the focus', async () => {
    await focusField('input')
    await h.app.evaluate(({ Menu }) => {
      const output = Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'Output')
      const item = output?.submenu?.items.find((m) => m.label === 'Output On')
      setImmediate(() => item?.click())
    })
    await expect.poll(live).toBe(true)
  })
})

test.describe('the deck keys are not for a dialog', () => {
  test.beforeEach(async () => {
    await openDeck()
    await store('goLiveSlide', song.id, 0)
    await expect.poll(liveIndex).toBe(0)
  })
  test.afterEach(async () => {
    await store('closeOverlays')
    await store('setOverlay', { tourOpen: false })
  })

  test('the tour takes →, ← and Enter, and the live slide stays', async () => {
    await store('setOverlay', { tourOpen: true })
    const dialog = h.page.getByRole('dialog', { name: /^Tour:/ })
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    const title = async (): Promise<string> => (await dialog.getAttribute('aria-label')) ?? ''
    const first = await title()

    await h.page.keyboard.press('ArrowRight')
    await expect.poll(title).not.toBe(first)
    expect(await liveIndex(), '→ in the tour moved the live slide').toBe(0)
    const second = await title()
    await h.page.keyboard.press('Enter')
    await expect.poll(title).not.toBe(second)
    expect(await liveIndex(), 'Enter in the tour moved the live slide').toBe(0)
    await h.page.keyboard.press('ArrowLeft')
    await expect.poll(title).toBe(second)
    expect(await liveIndex(), '← in the tour moved the live slide').toBe(0)

    await h.page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(await liveIndex(), 'closing the tour moved the live slide').toBe(0)
  })

  test('Space on a dialog button presses it, and the live slide stays', async () => {
    await store('setOverlay', { shortcutsOpen: true })
    const dialog = h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().focus()
    await h.page.keyboard.press('Space')
    await expect(dialog).toBeHidden()
    expect(await liveIndex(), 'Space moved the live slide instead of pressing Close').toBe(0)
  })

  test('the arrows and the section letters leave the live slide alone while a dialog has the focus', async () => {
    await store('setOverlay', { shortcutsOpen: true })
    const dialog = h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Edit shortcuts…' }).focus()
    for (const key of ['ArrowRight', 'PageDown', 'c']) await h.page.keyboard.press(key)
    await h.page.waitForTimeout(400)
    expect(await liveIndex(), 'a key for the dialog moved the live slide').toBe(0)
  })

  test('with the dialog gone the same keys move it again', async () => {
    await store('closeOverlays')
    await blurFocus(h.page)
    await h.page.keyboard.press('ArrowRight')
    await expect.poll(liveIndex).toBe(1)
    await h.page.keyboard.press('Space')
    await expect.poll(liveIndex).toBe(2)
  })
})

test.describe('Find Slide and Settings follow Settings → Hotkeys', () => {
  const accelerator = (menu: string, label: string): Promise<string | undefined> =>
    menuItem<string | undefined>([menu, label], 'accelerator')
  const bind = (name: 'slideSearch' | 'openSettings', binding: { key?: string; enabled?: boolean }): Promise<unknown> =>
    invoke(h.page, 'settings:patch', { hotkeys: { [name]: binding } })
  const reset = (): Promise<unknown> =>
    invoke(h.page, 'settings:patch', {
      hotkeys: { slideSearch: DEFAULT_HOTKEYS.slideSearch, openSettings: DEFAULT_HOTKEYS.openSettings }
    })
  const searchOpen = (): Promise<boolean> => storeState<boolean>(h.page, 'searchOpen')
  const screen = (): Promise<string> => storeState<string>(h.page, 'screen')

  test.beforeEach(async () => {
    await reset()
    await expect.poll(() => accelerator('Edit', 'Find Slide…')).toBe('CmdOrCtrl+K')
    await store('closeOverlays')
    await goTo(h.page, 'service')
    await blurFocus(h.page)
    await actions()
  })
  test.afterAll(async () => {
    await reset()
    await store('closeOverlays')
  })

  test('Ctrl+K opens the slide search, and Ctrl+, opens Settings', async () => {
    await nativeKey(h, 'K', [MOD])
    await expect.poll(searchOpen).toBe(true)
    await store('closeOverlays')
    await nativeKey(h, ',', [MOD])
    await expect.poll(screen).toBe('settings')
  })

  test('with the hotkey off, its old key does nothing and the menu shows none', async () => {
    await bind('slideSearch', { enabled: false })
    await bind('openSettings', { enabled: false })
    await h.page.waitForTimeout(400)
    await nativeKey(h, 'K', [MOD])
    await nativeKey(h, ',', [MOD])
    await h.page.waitForTimeout(400)
    expect(await searchOpen(), 'Ctrl+K opened the search with Slide search off').toBe(false)
    expect(await screen(), 'Ctrl+, opened Settings with Settings off').toBe('service')
    expect(await actions(), 'the menu ran an entry whose hotkey is off').toEqual([])
    await expect.poll(() => accelerator('Edit', 'Find Slide…')).toBeFalsy()
    await expect.poll(() => accelerator('File', 'Settings…')).toBeFalsy()
  })

  test('rebound, the new key works, the old one does not, and the menu shows the new one', async () => {
    await bind('slideSearch', { key: 'Mod+Shift+F' })
    await bind('openSettings', { key: 'Mod+Shift+J' })
    await h.page.waitForTimeout(400)

    await nativeKey(h, 'K', [MOD])
    await nativeKey(h, ',', [MOD])
    await h.page.waitForTimeout(400)
    expect(await searchOpen(), 'the old Ctrl+K still opened the search').toBe(false)
    expect(await screen(), 'the old Ctrl+, still opened Settings').toBe('service')

    await nativeKey(h, 'F', [MOD, 'shift'])
    await expect.poll(searchOpen).toBe(true)
    await store('closeOverlays')
    await nativeKey(h, 'J', [MOD, 'shift'])
    await expect.poll(screen).toBe('settings')
    await expect.poll(() => accelerator('Edit', 'Find Slide…')).toBe('CmdOrCtrl+Shift+F')
    await expect.poll(() => accelerator('File', 'Settings…')).toBe('CmdOrCtrl+Shift+J')
  })

  test('a key it cannot spell leaves the entry without one, and the menu still builds', async () => {
    await bind('slideSearch', { key: 'Mod+é' })
    await expect.poll(() => accelerator('Edit', 'Find Slide…')).toBeFalsy()
    // The menu was built, with the rest of it as it was.
    expect(await accelerator('Output', 'Blackout')).toBe('CmdOrCtrl+Shift+B')
  })

  test('every key the menu is willing to show is one it can build with', async () => {
    const chords = [
      'Mod+K', 'Mod+,', 'Mod+.', 'Mod+/', 'Mod+;', "Mod+'", 'Mod+[', 'Mod+]', 'Mod+\\', 'Mod+-', 'Mod+=', 'Mod+`',
      'Mod+Enter', 'Mod+Space', 'Mod+Escape', 'Mod+Backspace', 'Mod+Delete', 'Mod+Tab', 'Mod+Home', 'Mod+End',
      'Mod+PageUp', 'Mod+PageDown', 'Mod+Insert', 'Mod+ArrowUp', 'Mod+ArrowDown', 'Mod+ArrowLeft', 'Mod+ArrowRight',
      'Mod++', 'Mod+0', 'Mod+9', 'F1', 'F12', 'F24', 'Shift+F5', 'Alt+K', 'Mod+Shift+Alt+K', 'Alt+Enter'
    ]
    const spelled = chords.map((c) => chordToAccelerator(c))
    expect(spelled.every((a) => a !== null), `unspelled: ${chords.filter((_, i) => spelled[i] === null).join(' ')}`).toBe(true)
    const refused = await h.app.evaluate(({ Menu }, accelerators) => {
      const bad: string[] = []
      for (const accelerator of accelerators as string[]) {
        try {
          Menu.buildFromTemplate([{ label: 'A', submenu: [{ label: 'B', accelerator }] }])
        } catch {
          bad.push(accelerator)
        }
      }
      return bad
    }, spelled as string[])
    expect(refused, 'the menu refused these').toEqual([])
  })
})

test.describe("Blackout's tick", () => {
  const ticked = (): Promise<boolean> => menuItem<boolean>(['Output', 'Blackout'], 'checked')
  /** Clicks the item, after the evaluate returns so what it does cannot race the reply. */
  const clickBlackout = (): Promise<void> =>
    h.app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('blackout')
      setImmediate(() => item?.click())
    })

  test.beforeAll(async () => {
    await invoke(h.page, 'program:blackout', false)
    await expect.poll(ticked).toBe(false)
  })
  test.afterAll(async () => {
    await invoke(h.page, 'program:blackout', false)
  })

  test('follows the program, whoever switches it', async () => {
    await invoke(h.page, 'program:blackout', true)
    await expect.poll(ticked, { message: 'the program is blacked out and the menu is not ticked' }).toBe(true)
    // Shift+B, the key the header's button shares.
    await openDeck()
    await h.page.keyboard.press('Shift+B')
    await expect.poll(async () => (await program()).blackout).toBe(false)
    await expect.poll(ticked, { message: 'the program is back and the menu is still ticked' }).toBe(false)
  })

  test('a click after the program moved turns it the right way', async () => {
    await invoke(h.page, 'program:blackout', true)
    await expect.poll(ticked).toBe(true)
    await clickBlackout()
    await expect.poll(async () => (await program()).blackout).toBe(false)
    await expect.poll(ticked, { message: 'the tick ended up opposite the program' }).toBe(false)
    await clickBlackout()
    await expect.poll(async () => (await program()).blackout).toBe(true)
    await expect.poll(ticked).toBe(true)
  })

  test('the title bar shows the tick as it is', async () => {
    test.skip(process.platform === 'darwin', 'a Mac has no title bar row')
    await invoke(h.page, 'program:blackout', false)
    await expect.poll(ticked).toBe(false)
    await h.page.getByRole('menubar').getByRole('menuitem', { name: 'Output' }).click()
    const entry = h.page.getByRole('menuitemcheckbox', { name: /Blackout/ })
    await expect(entry).toHaveAttribute('aria-checked', 'false')
    await h.page.keyboard.press('Escape')
    await expect(entry).toBeHidden()
    await invoke(h.page, 'program:blackout', true)
    await expect.poll(ticked).toBe(true)
    await h.page.getByRole('menubar').getByRole('menuitem', { name: 'Output' }).click()
    await expect(entry).toHaveAttribute('aria-checked', 'true')
    await h.page.keyboard.press('Escape')
    await expect(entry).toBeHidden()
  })
})
