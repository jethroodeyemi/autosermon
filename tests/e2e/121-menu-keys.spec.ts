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
import { DEFAULT_HOTKEYS, SONG_GROUPS, makeId, textSlide } from '../../src/shared/defaults'
import { FIXED_CHORDS, type KeyPlatform } from '../../src/shared/keyClash'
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
/** The deck the Edit menu is tried on, put back before each try. */
const editDeck = presentation('Menu Keys Edit', [textSlide('Edit one'), textSlide('Edit two'), textSlide('Edit three')])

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

/**
 * Chooses an entry of the application menu as the operator does: in the title
 * bar's row on Windows and Linux, and in the system menu on a Mac (which a
 * page cannot click, so the entry is run as a menu click runs it).
 */
const chooseMenu = async (menu: string, entry: string): Promise<void> => {
  if (process.platform === 'darwin') {
    await h.app.evaluate(
      ({ Menu, BrowserWindow }, [top, label]) => {
        const item = Menu.getApplicationMenu()
          ?.items.find((m) => m.label.replace(/&/g, '') === top)
          ?.submenu?.items.find((m) => m.label === label)
        if (!item) throw new Error(`no menu item ${top} > ${label}`)
        const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'AutoSermon') ?? BrowserWindow.getAllWindows()[0]
        setImmediate(() => item.click(undefined, win, win.webContents))
      },
      [menu, entry] as const
    )
    return
  }
  await h.page.getByRole('menubar', { name: 'Application menu' }).getByRole('menuitem', { name: menu, exact: true }).click()
  await h.page.getByRole('menu', { name: menu, exact: true }).getByRole('menuitem', { name: new RegExp(`^${entry}`) }).click()
}

/** A menu accelerator as the Hotkeys page spells a chord ("CmdOrCtrl+Return" is "Mod+Enter"), or null when it cannot be written. */
const chordOf = (accelerator: string): string | null => {
  const mods: string[] = []
  let key = ''
  let ctrl = false
  let cmd = false
  for (const part of accelerator.split('+')) {
    if (/^(Ctrl|Control)$/i.test(part)) ctrl = true
    else if (/^(Cmd|Command)$/i.test(part)) cmd = true
    else if (/^(CmdOrCtrl|CommandOrControl)$/i.test(part)) mods.push('Mod')
    else if (/^shift$/i.test(part)) mods.push('Shift')
    else if (/^(alt|option)$/i.test(part)) mods.push('Alt')
    else key = part
  }
  // Control and Command together (Toggle Full Screen on a Mac) is a chord the recorder cannot write.
  if (ctrl && cmd) return null
  if (ctrl || cmd) mods.push('Mod')
  const named: Record<string, string> = { Return: 'Enter', Plus: '+', Esc: 'Escape', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight' }
  const spelled = named[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  return [...['Mod', 'Shift', 'Alt'].filter((m) => mods.includes(m)), spelled].join('+')
}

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
  for (const item of [song, sectioned, plain, editDeck]) await invoke(h.page, 'library:saveItem', item)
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
      await h.page.keyboard.press(`ControlOrMeta+${key}`)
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
    /*
     * A Mac's menu matches a key on the characters it types, which a key sent
     * from a test does not carry for Shift+B. There the entry's own key is what
     * a press is matched against, so that is checked, and the entry is run.
     */
    const press = async (): Promise<void> => {
      if (process.platform !== 'darwin') return nativeKey(h, 'B', [MOD, 'shift'])
      expect(await menuItem<string>(['Output', 'Blackout'], 'accelerator')).toBe('CmdOrCtrl+Shift+B')
      await chooseMenu('Output', 'Blackout')
    }
    await press()
    await expect.poll(async () => (await program()).blackout).toBe(!before)
    expect(await liveIndex(), 'the Bridge went live under Blackout').toBeNull()
    await press()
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

test.describe('Ctrl+Enter is Audience On', () => {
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

  /*
   * The key, as the menu's accelerator hands it on. On a Mac a key sent from
   * a test reaches the system menu in a fresh app and not after the menu has
   * been rebuilt (a tick that moved), so there the entry's key is checked and
   * the entry run as its accelerator runs it; what the window does with it is
   * the same either way.
   */
  const pressAudienceOn = async (): Promise<void> => {
    if (process.platform !== 'darwin') return nativeKey(h, 'Return', [MOD])
    expect(await menuItem<string>(['Output', 'Audience On'], 'accelerator')).toBe('CmdOrCtrl+Return')
    await h.app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()
        ?.items.find((m) => m.label.replace(/&/g, '') === 'Output')
        ?.submenu?.items.find((m) => m.label === 'Audience On')
      const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'AutoSermon') ?? BrowserWindow.getAllWindows()[0]
      setImmediate(() => item?.click({ triggeredByAccelerator: true } as never, win, win.webContents))
    })
  }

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
    await pressAudienceOn()
    await expect.poll(live).toBe(true)
  })

  test('does not turn them on from a text box or editable text', async () => {
    for (const kind of ['input', 'editable'] as const) {
      await focusField(kind)
      await pressAudienceOn()
      await h.page.waitForTimeout(500)
      expect(await live(), `Ctrl+Enter in ${kind === 'input' ? 'a text box' : 'editable text'} turned the output on`).toBe(false)
    }
  })

  test('does not turn them on from an open dialog', async () => {
    await store('setOverlay', { shortcutsOpen: true })
    await expect(h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    await h.page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByRole('button', { name: 'Close' }).first().focus()
    await pressAudienceOn()
    await h.page.waitForTimeout(500)
    expect(await live(), 'Ctrl+Enter in a dialog turned the output on').toBe(false)
  })

  test('the menu entry still turns them on while a text box has the focus', async () => {
    await focusField('input')
    await h.app.evaluate(({ Menu }) => {
      const output = Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'Output')
      const item = output?.submenu?.items.find((m) => m.label === 'Audience On')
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
  /** Settings… is in File on Windows and Linux, and in the app's own menu on a Mac. */
  const settingsAccelerator = (): Promise<string | undefined> =>
    h.app.evaluate(({ Menu }) => {
      const items = Menu.getApplicationMenu()?.items ?? []
      const menu = process.platform === 'darwin' ? items[0] : items.find((m) => m.label.replace(/&/g, '') === 'File')
      const item = menu?.submenu?.items.find((m) => m.label === 'Settings…')
      if (!item) throw new Error('no Settings… entry')
      return item.accelerator ?? undefined
    })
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
    await expect.poll(settingsAccelerator).toBeFalsy()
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
    await expect.poll(settingsAccelerator).toBe('CmdOrCtrl+Shift+J')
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

/**
 * Edit ▸ Undo, Cut, Copy, Paste, Delete and Select All. They were the system's
 * roles, which work on a text box and on nothing else: chosen with an editor or
 * the deck in front, every one did nothing. Now each reaches what has the focus.
 */
test.describe('the Edit menu', () => {
  const deckCards = (): Promise<number> => h.page.locator('[data-tour="slides"] [data-slide-index]').count()
  const clipboard = (): Promise<string> => h.app.evaluate(({ clipboard: c }) => c.readText())
  const dialog = (name: string) => h.page.getByRole('dialog', { name })

  test.afterEach(async () => {
    await store('closeStageEditor')
    await store('closeOverlays')
    await h.page.evaluate(() => document.getElementById('spec121-edit')?.remove())
  })

  test('the slide deck selects all, copies, pastes, cuts and deletes', async () => {
    await invoke(h.page, 'library:saveItem', editDeck)
    await openDeck(editDeck)
    await expect.poll(deckCards).toBe(3)
    // A modified click only selects: a plain one sends the slide live.
    await card(0).click({ modifiers: ['ControlOrMeta'] })

    await chooseMenu('Edit', 'Select All')
    await chooseMenu('Edit', 'Delete')
    await expect(dialog('Delete slides')).toContainText('Delete 3 slides')
    await dialog('Delete slides').getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog('Delete slides')).toBeHidden()

    await chooseMenu('Edit', 'Copy')
    await expect.poll(clipboard).toContain('Edit one')
    await chooseMenu('Edit', 'Paste')
    await expect.poll(deckCards, { message: 'Paste added no slides' }).toBe(6)

    // Cut takes the selection to the clipboard and asks before it removes it.
    // Select All is still on; each click takes one off, leaving the second.
    await card(0).click({ modifiers: ['ControlOrMeta'] })
    await card(2).click({ modifiers: ['ControlOrMeta'] })
    await h.app.evaluate(({ clipboard: c }) => c.clear())
    await chooseMenu('Edit', 'Cut')
    await expect(dialog('Delete slides')).toContainText('Delete 1 slide')
    await expect.poll(clipboard).not.toBe('')
    await dialog('Delete slides').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(deckCards, { message: 'Cut removed no slide' }).toBe(5)
    expect(await liveIndex(), 'an Edit command sent a slide live').toBeNull()
  })

  test('the slide editor undoes, redoes, selects all and deletes layers', async () => {
    await store('setOverlay', { editorOpen: true, editorItemId: plain.id })
    await expect(h.page.getByText('Slide editor').first()).toBeVisible({ timeout: 10_000 })
    const layers = async (): Promise<number> =>
      Number(/\((\d+)\)/.exec((await h.page.locator('text=/^LAYERS \\(\\d+\\)$/i').first().textContent()) ?? '')?.[1] ?? NaN)
    const add = (): Promise<void> => h.page.locator('[class*="toolGroup"] button[aria-label="Text box"]').click()
    const start = await layers()

    await add()
    await expect.poll(layers).toBe(start + 1)
    await chooseMenu('Edit', 'Undo')
    await expect.poll(layers, { message: 'Undo did nothing in the editor' }).toBe(start)
    await chooseMenu('Edit', 'Redo')
    await expect.poll(layers, { message: 'Redo did nothing in the editor' }).toBe(start + 1)

    await add()
    await expect.poll(layers).toBe(start + 2)
    await chooseMenu('Edit', 'Delete')
    await expect.poll(layers, { message: 'Delete did nothing in the editor' }).toBe(start + 1)
    await chooseMenu('Edit', 'Select All')
    await chooseMenu('Edit', 'Delete')
    await expect.poll(layers, { message: 'Select All, Delete left layers behind' }).toBeLessThan(start + 1)
    await chooseMenu('Edit', 'Undo')
    await expect.poll(layers).toBe(start + 1)
  })

  test('the stage layout editor copies, pastes, deletes and undoes', async () => {
    const id = 'spec121-edit-stage'
    const words = (n: string, x: number) => ({ id: n, kind: 'text', text: n, rect: { x, y: 100, w: 300, h: 150 }, style: {}, visible: true })
    await invoke(h.page, 'library:saveStageLayout', {
      id,
      name: 'Spec 121 Edit',
      background: '#000000',
      objects: [words('e1', 100), words('e2', 600), words('e3', 1100)],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    await expect
      .poll(() => storeState<Array<{ id: string }>>(h.page, 'stageLayouts').then((l) => l.some((x) => x.id === id)))
      .toBe(true)
    await store('openStageEditor', id)
    const editor = h.page.locator('[data-stage-editor]')
    await expect(editor.locator(`[data-stage-layout="${id}"]`)).toHaveAttribute('aria-pressed', 'true')
    const rows = (): Promise<number> => editor.locator('[data-stage-object-row-id]').count()
    const picked = (): Promise<number> => editor.locator('[data-stage-object-row-id][aria-selected="true"]').count()
    await expect.poll(rows).toBe(3)

    await editor.locator('[data-stage-object-row-id="e1"] button[title]').last().click()
    await chooseMenu('Edit', 'Copy')
    await chooseMenu('Edit', 'Paste')
    await expect.poll(rows, { message: 'Copy and Paste added no object' }).toBe(4)
    await chooseMenu('Edit', 'Undo')
    await expect.poll(rows, { message: 'Undo did nothing' }).toBe(3)
    await chooseMenu('Edit', 'Redo')
    await expect.poll(rows, { message: 'Redo did nothing' }).toBe(4)

    await chooseMenu('Edit', 'Select All')
    await expect.poll(picked, { message: 'Select All selected nothing' }).toBe(4)
    await chooseMenu('Edit', 'Delete')
    await expect.poll(rows).toBe(0)
    await chooseMenu('Edit', 'Undo')
    await expect.poll(rows).toBe(4)
  })

  test('the theme editor undoes and redoes on a scripture theme, as on any theme', async () => {
    // A scripture theme is a theme: it is edited in the theme editor, and the Edit menu reaches it there.
    await store('openThemeEditor', 'layout-scripture')
    await expect(h.page.locator('[data-screen-label="Slide editor"]')).toBeVisible({ timeout: 10_000 })
    const layers = async (): Promise<number> =>
      Number(/\((\d+)\)/.exec((await h.page.locator('text=/^LAYERS \\(\\d+\\)$/i').first().textContent()) ?? '')?.[1] ?? NaN)
    const add = (): Promise<void> => h.page.locator('[class*="toolGroup"] button[aria-label="Text box"]').click()
    const start = await layers()

    await add()
    await expect.poll(layers).toBe(start + 1)
    await chooseMenu('Edit', 'Undo')
    await expect.poll(layers, { message: 'Undo did nothing in the theme editor' }).toBe(start)
    await chooseMenu('Edit', 'Redo')
    await expect.poll(layers, { message: 'Redo did nothing in the theme editor' }).toBe(start + 1)
  })

  test('in a text box the commands are the box’s own, from the menu and from the keys', async () => {
    await goTo(h.page, 'service')
    await h.page.evaluate(() => {
      const el = document.createElement('input')
      el.id = 'spec121-edit'
      document.body.appendChild(el)
      el.focus()
    })
    const field = h.page.locator('#spec121-edit')
    // One insertion, so it is one undo step: typed letters are grouped by how fast they came.
    await h.page.keyboard.insertText('abc')
    await expect(field).toHaveValue('abc')

    await chooseMenu('Edit', 'Undo')
    await expect(field, 'Undo from the menu did nothing in a text box').toHaveValue('')
    await chooseMenu('Edit', 'Redo')
    await expect(field, 'Redo from the menu did nothing in a text box').toHaveValue('abc')
    /*
     * The keys, which the menu's accelerators do for the box. On a Mac a key
     * sent from a test does not reach the system menu once it has been
     * rebuilt, and a Mac text box edits only through that menu, so there each
     * entry's key is checked and the entry run as its accelerator runs it.
     */
    if (process.platform === 'darwin') {
      const byKey = async (label: string, accelerator: string): Promise<void> => {
        expect(await menuItem<string>(['Edit', label], 'accelerator')).toBe(accelerator)
        await h.app.evaluate(({ Menu, BrowserWindow }, entry) => {
          const item = Menu.getApplicationMenu()
            ?.items.find((m) => m.label.replace(/&/g, '') === 'Edit')
            ?.submenu?.items.find((m) => m.label === entry)
          const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'AutoSermon') ?? BrowserWindow.getAllWindows()[0]
          setImmediate(() => item?.click({ triggeredByAccelerator: true } as never, win, win.webContents))
        }, label)
      }
      await byKey('Undo', 'CmdOrCtrl+Z')
      await expect(field, 'Cmd+Z did nothing in a text box').toHaveValue('')
      await byKey('Redo', 'Cmd+Shift+Z')
      await expect(field, 'Cmd+Shift+Z did nothing in a text box').toHaveValue('abc')
      await byKey('Select All', 'Cmd+A')
    } else {
      await nativeKey(h, 'Z', [MOD])
      await expect(field, 'Ctrl+Z did nothing in a text box').toHaveValue('')
      // Redo is Ctrl+Y on Windows, and Shift with the undo key elsewhere.
      if (process.platform === 'win32') await nativeKey(h, 'Y', [MOD])
      else await nativeKey(h, 'Z', [MOD, 'shift'])
      await expect(field, 'the redo key did nothing in a text box').toHaveValue('abc')
      await nativeKey(h, 'A', [MOD])
    }
    await chooseMenu('Edit', 'Cut')
    await expect(field).toHaveValue('')
    await expect.poll(clipboard).toBe('abc')
    await chooseMenu('Edit', 'Paste')
    await expect(field).toHaveValue('abc')
    await chooseMenu('Edit', 'Select All')
    await chooseMenu('Edit', 'Delete')
    await expect(field).toHaveValue('')
  })
})

/* ---------------------------------------------------------------- Settings → Hotkeys */

test.describe('Settings → Hotkeys records a key', () => {
  type Hotkeys = Record<string, { key: string; enabled: boolean }>
  const saved = (): Promise<Hotkeys> => storeState<Hotkeys>(h.page, 'settings.hotkeys')
  const resetKeys = (): Promise<unknown> =>
    invoke(h.page, 'settings:patch', {
      hotkeys: DEFAULT_HOTKEYS,
      songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true, groups: SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== 'Off' })) }
    })
  /** A shortcut's row: the checkbox that turns it on is the one control that names it. */
  const row = (label: string) => h.page.getByLabel(`Enable ${label}`).locator('xpath=..')
  const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })

  test.beforeEach(async () => {
    await resetKeys()
    await store('closeOverlays')
    await store('setSettingsPage', 'hotkeys')
    await expect(h.page.getByLabel('Enable Blackout')).toBeVisible({ timeout: 8000 })
    await expect.poll(async () => (await saved()).blackout?.key).toBe('Shift+B')
    await blurFocus(h.page)
    // A toast stays 4 s, so the last test's would answer for this one's.
    while ((await h.page.getByTitle('Dismiss').count()) > 0) await h.page.getByTitle('Dismiss').first().click({ timeout: 2000 }).catch(() => undefined)
    await expect(h.page.getByRole('status')).toHaveCount(0)
    await actions()
  })
  test.afterAll(async () => {
    await resetKeys()
    await goTo(h.page, 'service')
  })

  test('Set takes the next chord, and a modifier on its own does not end it', async () => {
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await expect(row('Blackout').getByText('Press keys…')).toBeVisible()
    await h.page.keyboard.down('Shift')
    await h.page.keyboard.down('Alt')
    await expect(row('Blackout').getByText('Press keys…'), 'a modifier alone ended the recording').toBeVisible()
    await h.page.keyboard.press('L')
    await h.page.keyboard.up('Alt')
    await h.page.keyboard.up('Shift')
    await expect.poll(async () => (await saved()).blackout.key).toBe('Shift+Alt+L')
    await expect(row('Blackout').locator('kbd')).toHaveText(process.platform === 'darwin' ? '⌥⇧L' : 'Shift + Alt + L')
    await expect(row('Blackout').getByText('Press keys…')).toHaveCount(0)
    // Nothing else happened to the program while the key was being recorded.
    expect((await program()).blackout).toBe(false)
  })

  test('Escape and Cancel stop recording and change nothing', async () => {
    const set = row('Blackout').getByRole('button', { name: 'Set' })
    await set.click()
    await h.page.keyboard.press('Escape')
    await expect(row('Blackout').getByText('Press keys…')).toHaveCount(0)
    await set.click()
    await row('Blackout').getByRole('button', { name: 'Cancel' }).click()
    await expect(row('Blackout').getByText('Press keys…')).toHaveCount(0)
    expect((await saved()).blackout.key).toBe('Shift+B')
  })

  test('a key another shortcut has is refused, and the shortcut keeps its own', async () => {
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('F1')
    await expect(toast(/is already used by Clear output/)).toBeVisible()
    expect((await saved()).blackout.key).toBe('Shift+B')
    await expect(row('Blackout').getByText('Press keys…')).toHaveCount(0)
  })

  test('a shortcut that is off does not hold its key', async () => {
    await invoke(h.page, 'settings:patch', { hotkeys: { clearOutput: { key: 'F1', enabled: false } } })
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('F1')
    await expect.poll(async () => (await saved()).blackout.key).toBe('F1')
  })

  test('a menu command’s key is refused, and the menu does not run it', async () => {
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await nativeKey(h, 'N', [MOD])
    await expect(toast(/is already used by New Item/)).toBeVisible()
    expect((await saved()).blackout.key).toBe('Shift+B')
    expect(await actions(), 'the menu ran New Item while its key was being recorded').toEqual([])
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await nativeKey(h, 'Return', [MOD])
    await expect(toast(/is already used by Audience On/)).toBeVisible()
    expect(await actions()).toEqual([])
  })

  test('Alt and a menu’s letter is the title bar’s, and is refused too', async () => {
    test.skip(process.platform === 'darwin', 'a Mac has no title bar menus')
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('Alt+F')
    await expect(toast(/Alt \+ F is already used by the File menu/)).toBeVisible()
    await expect(h.page.getByRole('menu', { name: 'File' }), 'the File menu opened under the recorder').toHaveCount(0)
    expect((await saved()).blackout.key).toBe('Shift+B')
  })

  test('a song section’s key is refused while the section has it', async () => {
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('C')
    await expect(toast(/C is already used by Chorus/)).toBeVisible()
    expect((await saved()).blackout.key).toBe('Shift+B')
    // The section keys also answer to Shift, but a shortcut with Shift comes first, as Clear slide does.
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('Shift+J')
    await expect.poll(async () => (await saved()).blackout.key).toBe('Shift+J')
  })

  test('the slide arrows are for Next and Previous slide', async () => {
    await row('Next slide').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await saved()).nextSlide.key).toBe('ArrowRight')
    await row('Blackout').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('ArrowLeft')
    await expect(toast(/is already used by Previous slide/)).toBeVisible()
    expect((await saved()).blackout.key).toBe('Shift+B')
  })

  test('Slide search and Settings need Ctrl or Alt, or a function key: they work inside a text box', async () => {
    await row('Slide search').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('K')
    await expect(toast(/Slide search needs/)).toBeVisible()
    expect((await saved()).slideSearch.key).toBe('Mod+K')
    await row('Settings').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('Shift+J')
    await expect(toast(/Settings needs/)).toBeVisible()
    expect((await saved()).openSettings.key).toBe('Mod+,')
    await row('Settings').getByRole('button', { name: 'Set' }).click()
    await h.page.keyboard.press('F9')
    await expect.poll(async () => (await saved()).openSettings.key).toBe('F9')
  })

  test('turning a shortcut on gives its key back, and is refused when someone has it now', async () => {
    await invoke(h.page, 'settings:patch', { hotkeys: { clearOutput: { key: 'F1', enabled: false }, blackout: { key: 'F1', enabled: true } } })
    await expect.poll(async () => (await saved()).blackout.key).toBe('F1')
    // Clicked, not checked: Playwright's check() fails when the box rightly stays as it was.
    await h.page.getByLabel('Enable Clear output').click()
    // A Mac writes the key as its keyboard does.
    await expect(toast(/F1 is already used by Blackout/)).toBeVisible()
    expect((await saved()).clearOutput.enabled).toBe(false)
    await expect(h.page.getByLabel('Enable Clear output')).not.toBeChecked()

    await h.page.getByLabel('Enable Blackout').click()
    await expect.poll(async () => (await saved()).blackout.enabled).toBe(false)
    await h.page.getByLabel('Enable Clear output').click()
    await expect.poll(async () => (await saved()).clearOutput.enabled).toBe(true)
    await h.page.getByLabel('Enable Blackout').click()
    await expect(toast(/F1 is already used by Clear output/)).toBeVisible()
    expect((await saved()).blackout.enabled).toBe(false)
  })

  test('Reset to defaults asks first, and keeps the voice switch as it is', async () => {
    await invoke(h.page, 'settings:patch', { hotkeys: { blackout: { key: 'Shift+J', enabled: true }, voiceSlideControl: { key: '', enabled: true } } })
    await expect.poll(async () => (await saved()).blackout.key).toBe('Shift+J')
    await h.page.getByRole('button', { name: 'Reset to defaults' }).click()
    const dialog = h.page.getByRole('dialog').filter({ hasText: 'Reset shortcuts' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect((await saved()).blackout.key, 'Cancel reset the shortcuts').toBe('Shift+J')

    await h.page.getByRole('button', { name: 'Reset to defaults' }).click()
    await dialog.getByRole('button', { name: 'Reset', exact: true }).click()
    await expect.poll(async () => (await saved()).blackout.key).toBe('Shift+B')
    expect((await saved()).voiceSlideControl.enabled, 'Reset turned the voice commands off').toBe(true)
    await expect(toast('Shortcuts reset.')).toBeVisible()
  })

  test('the Screen commands switch turns the voice commands on and off', async () => {
    const voice = async (): Promise<boolean> => (await saved()).voiceSlideControl?.enabled ?? false
    expect(await voice()).toBe(false)
    await h.page.getByTitle(/^Screen commands/).click()
    await expect.poll(voice).toBe(true)
    await h.page.getByTitle(/^Screen commands/).click()
    await expect.poll(voice).toBe(false)
  })
})

/* ---------------------------------------------------------------- Settings → Songs & lyrics */

test.describe('Settings → Songs & lyrics', () => {
  type Group = { name: string; color: string; key: string; enabled: boolean }
  type Songs = { hotkeysEnabled: boolean; onlyWhenLyricDeck: boolean; groups: Group[] }
  const defaults: Group[] = SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== 'Off' }))
  const songs = (): Promise<Songs> => storeState<Songs>(h.page, 'settings.songs')
  const groupNow = async (name: string): Promise<Group> => (await songs()).groups.find((g) => g.name === name) as Group
  const resetSongs = (): Promise<unknown> =>
    invoke(h.page, 'settings:patch', {
      hotkeys: DEFAULT_HOTKEYS,
      songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true, groups: defaults }
    })
  /** Changes one group, leaving the rest as the defaults. */
  const change = (name: string, over: Partial<Group>): Promise<unknown> =>
    invoke(h.page, 'settings:patch', { songs: { groups: defaults.map((g) => (g.name === name ? { ...g, ...over } : g)) } })
  const row = (name: string) => h.page.getByLabel(`Enable the ${name} shortcut`).locator('xpath=..')
  const set = (name: string) => row(name).getByRole('button', { name: 'Set' })
  const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })

  test.beforeEach(async () => {
    await resetSongs()
    await store('closeOverlays')
    await store('setSettingsPage', 'songs')
    await expect(h.page.getByLabel('Enable the Chorus shortcut')).toBeVisible({ timeout: 8000 })
    await expect.poll(async () => (await groupNow('Chorus')).key).toBe('C')
    await blurFocus(h.page)
    while ((await h.page.getByTitle('Dismiss').count()) > 0) await h.page.getByTitle('Dismiss').first().click({ timeout: 2000 }).catch(() => undefined)
    await expect(h.page.getByRole('status')).toHaveCount(0)
  })
  test.afterAll(async () => {
    await resetSongs()
    await goTo(h.page, 'service')
  })

  test('Set takes the next letter, and Shift or Ctrl on their own do not end it', async () => {
    await set('Interlude').click()
    await expect(row('Interlude').getByText('Press…')).toBeVisible()
    await h.page.keyboard.down('Shift')
    await h.page.keyboard.down('ControlOrMeta')
    await expect(row('Interlude').getByText('Press…'), 'a modifier alone ended the recording').toBeVisible()
    await h.page.keyboard.up('ControlOrMeta')
    await h.page.keyboard.press('Z')
    await h.page.keyboard.up('Shift')
    await expect.poll(async () => (await groupNow('Interlude')).key).toBe('Z')
    await expect(row('Interlude').getByText('Press…')).toHaveCount(0)
    // A key picked for a section that was off stays off until it is switched on.
    expect((await groupNow('Interlude')).enabled).toBe(false)
    await row('Interlude').getByLabel('Enable the Interlude shortcut').click()
    await expect.poll(async () => (await groupNow('Interlude')).enabled).toBe(true)
  })

  test('Escape and Cancel stop recording and change nothing', async () => {
    await set('Chorus').click()
    await h.page.keyboard.press('Escape')
    await expect(row('Chorus').getByText('Press…')).toHaveCount(0)
    await set('Chorus').click()
    await row('Chorus').getByRole('button', { name: 'Cancel' }).click()
    await expect(row('Chorus').getByText('Press…')).toHaveCount(0)
    expect((await groupNow('Chorus')).key).toBe('C')
  })

  test('Backspace takes the key away and switches the section off', async () => {
    await set('Chorus').click()
    await h.page.keyboard.press('Backspace')
    await expect.poll(async () => (await groupNow('Chorus')).key).toBe('Off')
    expect((await groupNow('Chorus')).enabled).toBe(false)
    await expect(row('Chorus').getByLabel('Enable the Chorus shortcut')).toBeDisabled()
  })

  test('a key another section has is refused', async () => {
    await set('Interlude').click()
    await h.page.keyboard.press('C')
    await expect(toast(/C is already used by Chorus/)).toBeVisible()
    expect((await groupNow('Interlude')).key).toBe('Off')
    // The section itself may take its own key again.
    await set('Chorus').click()
    await h.page.keyboard.press('C')
    await expect(row('Chorus').getByText('Press…')).toHaveCount(0)
    await h.page.waitForTimeout(300)
    expect(await toast(/already used/).count(), 'Chorus was told its own key was taken').toBe(1)
    expect((await groupNow('Chorus')).key).toBe('C')
  })

  test('a key a shortcut has is refused: A, Space and ?', async () => {
    await set('Interlude').click()
    await h.page.keyboard.press('A')
    await expect(toast(/A is already used by Auto live on \/ off/)).toBeVisible()
    await set('Interlude').click()
    await h.page.keyboard.press('Space')
    await expect(toast(/Space is already used by Next slide/)).toBeVisible()
    await set('Interlude').click()
    await h.page.keyboard.press('Shift+Slash')
    await expect(toast(/\? is already used by the shortcut sheet/)).toBeVisible()
    expect(await storeState<boolean>(h.page, 'shortcutsOpen'), 'the ? opened the sheet under the recorder').toBe(false)
    expect((await groupNow('Interlude')).key).toBe('Off')
    // A shortcut that is off does not hold its key.
    await invoke(h.page, 'settings:patch', { hotkeys: { toggleAutoTrigger: { key: 'A', enabled: false } } })
    await set('Interlude').click()
    await h.page.keyboard.press('A')
    await expect.poll(async () => (await groupNow('Interlude')).key).toBe('A')
  })

  test('a key with Ctrl or Alt is not a section key, and a key that is not a character cannot be one', async () => {
    await set('Interlude').click()
    await h.page.keyboard.press('ControlOrMeta+V')
    await expect(toast(/A section key is pressed on its own/)).toBeVisible()
    await set('Interlude').click()
    await h.page.keyboard.press('ArrowLeft')
    await expect(toast(/A section key is one letter, digit or symbol/)).toBeVisible()
    expect((await groupNow('Interlude')).key).toBe('Off')
    test.skip(process.platform === 'darwin', 'a Mac has no title bar menus, and Option+F types a letter')
    await set('Interlude').click()
    await h.page.keyboard.press('Alt+F')
    await expect(h.page.getByRole('menu', { name: 'File' }), 'the File menu opened under the recorder').toHaveCount(0)
    expect((await groupNow('Interlude')).key).toBe('Off')
  })

  test('turning a section on gives its key back, and is refused when another has it now', async () => {
    await change('Interlude', { key: 'C', enabled: false })
    await expect.poll(async () => (await groupNow('Interlude')).key).toBe('C')
    await row('Interlude').getByLabel('Enable the Interlude shortcut').click()
    await expect(toast(/C is already used by Chorus/)).toBeVisible()
    expect((await groupNow('Interlude')).enabled).toBe(false)
    await expect(row('Interlude').getByLabel('Enable the Interlude shortcut')).not.toBeChecked()
    // Chorus itself switches off and back on without a word.
    await row('Chorus').getByLabel('Enable the Chorus shortcut').click()
    await expect.poll(async () => (await groupNow('Chorus')).enabled).toBe(false)
    await row('Chorus').getByLabel('Enable the Chorus shortcut').click()
    await expect.poll(async () => (await groupNow('Chorus')).enabled).toBe(true)
  })

  test('Reset groups asks first, and puts the colours and keys back', async () => {
    await change('Chorus', { key: 'Z', color: '#123456' })
    await expect.poll(async () => (await groupNow('Chorus')).key).toBe('Z')
    await h.page.getByRole('button', { name: 'Reset groups' }).click()
    const dialog = h.page.getByRole('dialog').filter({ hasText: 'Reset song groups' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect((await groupNow('Chorus')).key, 'Cancel reset the groups').toBe('Z')

    await h.page.getByRole('button', { name: 'Reset groups' }).click()
    await dialog.getByRole('button', { name: 'Reset', exact: true }).click()
    await expect.poll(async () => (await songs()).groups).toEqual(defaults)
  })

  test('the colour box keeps what is typed until it is a colour', async () => {
    const hex = h.page.getByLabel('Chorus hex colour', { exact: true })
    // Half a colour is not saved as the colour; the short form is read when the box is left.
    await hex.fill('#e0')
    await expect(hex).toHaveAttribute('aria-invalid', 'true')
    await h.page.waitForTimeout(300)
    expect((await groupNow('Chorus')).color, 'a half-typed colour was saved').toBe('#e0407a')
    await hex.fill('#e04')
    await h.page.waitForTimeout(300)
    expect((await groupNow('Chorus')).color, 'the short form was saved before it was finished').toBe('#e0407a')
    await hex.press('Enter')
    await expect.poll(async () => (await groupNow('Chorus')).color).toBe('#ee0044')
    await expect(hex).toHaveValue('#ee0044')

    // Not a colour: leaving the box puts the colour back.
    await hex.fill('nonsense')
    await hex.blur()
    await expect(hex).toHaveValue('#ee0044')
    expect((await groupNow('Chorus')).color).toBe('#ee0044')

    // A whole colour applies as it is typed, upper case or without the #.
    await hex.fill('ABCDEF')
    await expect.poll(async () => (await groupNow('Chorus')).color).toBe('#abcdef')
    await hex.fill('#123456')
    await expect.poll(async () => (await groupNow('Chorus')).color).toBe('#123456')

    // The picker beside it writes the same way.
    await h.page.getByLabel('Chorus colour', { exact: true }).fill('#ff0000')
    await expect.poll(async () => (await groupNow('Chorus')).color).toBe('#ff0000')
    await expect(hex).toHaveValue('#ff0000')
  })

  test('a colour that is not one is not kept, wherever it comes from', async () => {
    const mess = defaults.map((g) =>
      g.name === 'Verse' ? { ...g, color: 'red;' } : g.name === 'Chorus' ? { ...g, color: '#e04' } : g.name === 'Bridge' ? { ...g, key: 'Off', enabled: true } : g
    )
    await invoke(h.page, 'settings:patch', { songs: { groups: mess } })
    await expect.poll(async () => (await groupNow('Chorus')).color).toBe('#ee0044')
    expect((await groupNow('Verse')).color, 'text that is not a colour was saved').toBe('#3b82f6')
    expect((await groupNow('Bridge')).enabled, 'a section with no key was switched on').toBe(false)
    await expect(h.page.getByLabel('Verse hex colour', { exact: true })).toHaveValue('#3b82f6')
  })

  test('the Section hotkeys switch stops the keys, and Only when a song is open lets a presentation use them', async () => {
    const hotkeysSwitch = h.page.getByTitle(/^Section hotkeys/)
    const onlySwitch = h.page.getByTitle(/^Only when a song is open/)
    await hotkeysSwitch.click()
    await expect.poll(async () => (await songs()).hotkeysEnabled).toBe(false)
    // Greyed out, and a click that reaches it does nothing.
    await expect(onlySwitch).toHaveClass(/disabledBlock/)
    await onlySwitch.dispatchEvent('click')
    await h.page.waitForTimeout(300)
    expect((await songs()).onlyWhenLyricDeck, 'the greyed switch changed').toBe(true)
    await openDeck(song)
    await h.page.keyboard.press('c')
    await h.page.waitForTimeout(500)
    expect(await liveIndex(), 'a section key worked with the keys off').toBeNull()

    await store('setSettingsPage', 'songs')
    await hotkeysSwitch.click()
    await expect.poll(async () => (await songs()).hotkeysEnabled).toBe(true)
    await expect(onlySwitch).not.toHaveClass(/disabledBlock/)
    await onlySwitch.click()
    await expect.poll(async () => (await songs()).onlyWhenLyricDeck).toBe(false)
    await openDeck(sectioned)
    await h.page.keyboard.press('c')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(1)
  })
})

/* ---------------------------------------------------------------- the list of taken keys */

test.describe('the keys Settings refuses', () => {
  test('every shortcut the menu carries is one the Hotkeys page knows is taken', async () => {
    const found = await h.app.evaluate(({ Menu }) => {
      const out: Array<{ label: string; accelerator: string }> = []
      const walk = (items: Electron.MenuItem[]): void => {
        for (const item of items) {
          const own = typeof item.accelerator === 'string' ? item.accelerator : undefined
          const role = (item as unknown as { getDefaultRoleAccelerator?: () => string | undefined }).getDefaultRoleAccelerator?.()
          const accelerator = own ?? role
          // Reload and the developer tools are not in a released copy; Find Slide and Settings are the hotkeys.
          const skip = ['reload', 'forcereload', 'toggledevtools'].includes(String(item.role).toLowerCase())
          if (accelerator && !skip && !['Find Slide…', 'Settings…'].includes(item.label)) out.push({ label: item.label, accelerator })
          if (item.submenu) walk(item.submenu.items)
        }
      }
      walk(Menu.getApplicationMenu()?.items ?? [])
      return out
    })
    expect(found.length, 'the menu carries shortcuts').toBeGreaterThan(10)
    const here = FIXED_CHORDS.filter((f) => !f.platforms || f.platforms.includes(process.platform as KeyPlatform)).map((f) => f.chord.toLowerCase())
    const missing = found.filter((f) => {
      const chord = chordOf(f.accelerator)
      return chord !== null && !here.includes(chord.toLowerCase())
    })
    expect(missing, 'menu shortcuts missing from FIXED_CHORDS (shared/keyClash.ts)').toEqual([])
  })
})

/* ---------------------------------------------------------------- the shortcut sheet */

test.describe('the shortcut sheet', () => {
  interface SheetRow {
    group: string
    label: string
    desc: string
    off: boolean
    fixed: boolean
    combos: string[][]
    songs: Array<{ name: string; key: string }>
  }
  type Hotkeys = Record<string, { key: string; enabled: boolean }>
  const mac = process.platform === 'darwin'
  const CAP: Record<string, string> = {
    Mod: mac ? '⌘' : 'Ctrl',
    Shift: mac ? '⇧' : 'Shift',
    Alt: mac ? '⌥' : 'Alt',
    Enter: mac ? '↵' : 'Enter',
    Backspace: mac ? '⌫' : 'Backspace'
  }
  /** A chord as the sheet's keycaps spell it on this computer. */
  const caps = (chord: string): string[] => chord.split('+').map((part) => CAP[part] ?? part)

  /** Every shortcut the Hotkeys page lists: its row in the sheet. A new one needs a row in both. */
  const NAMED: Record<string, [group: string, label: string]> = {
    slideSearch: ['Global', 'Slide search'],
    openAssistant: ['Global', 'Open AI assistant'],
    toggleAutoTrigger: ['Global', 'Auto live on / off'],
    toggleTranscription: ['Global', 'Start / stop transcription'],
    openSettings: ['Global', 'Open settings'],
    nextSlide: ['Slides', 'Next slide'],
    prevSlide: ['Slides', 'Previous slide'],
    clearOutput: ['Slides', 'Clear output'],
    clearSlideLayer: ['Slides', 'Clear slide layer'],
    clearMediaLayer: ['Slides', 'Clear media layer'],
    clearPropsLayer: ['Slides', 'Clear props'],
    clearMessagesLayer: ['Slides', 'Clear messages'],
    clearVideoInputLayer: ['Slides', 'Clear video input'],
    clearAudioLayer: ['Slides', 'Clear audio'],
    blackout: ['Slides', 'Blackout'],
    quickImport: ['Slides', 'Quick import'],
    toggleStageTimer: ['Timer', 'Start / pause stage timer'],
    stageGoNext: ['Timer', 'Stage go next'],
    quickTimer: ['Timer', 'Quick timer'],
    toggleRecording: ['Recorder', 'Start / stop recording']
  }

  const dialog = () => h.page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  /** What the sheet shows, row by row, as it is read: group, label, keycaps, and its Off and Fixed badges. */
  const readSheet = (): Promise<SheetRow[]> =>
    dialog().evaluate((root) => {
      const rows: SheetRow[] = []
      let group = ''
      for (const el of Array.from(root.querySelectorAll<HTMLElement>('[class*="sectionLabel"], [class*="hkRow"]'))) {
        if (el.className.includes('sectionLabel')) {
          group = el.textContent ?? ''
          continue
        }
        const [label, desc] = Array.from(el.querySelectorAll<HTMLElement>('[class*="hkLabel"] > span')).map((x) => x.textContent ?? '')
        const badges = Array.from(el.querySelectorAll<HTMLElement>('[class*="badge"]')).map((b) => b.textContent ?? '')
        const combos: string[][] = []
        let cur: string[] = []
        for (const child of Array.from(el.querySelector('[class*="hkKeys"]')?.children ?? [])) {
          if (child.tagName === 'KBD') cur.push(child.textContent ?? '')
          else if (child.textContent === '·') {
            combos.push(cur)
            cur = []
          }
        }
        if (cur.length > 0) combos.push(cur)
        const songs = Array.from(el.querySelectorAll<HTMLElement>('[class*="songKey"][title]')).map((x) => ({
          name: x.title,
          key: x.querySelector('kbd')?.textContent ?? ''
        }))
        rows.push({ group, label, desc: desc ?? '', off: badges.includes('Off'), fixed: badges.includes('Fixed'), combos, songs })
      }
      return rows
    })
  const rowOf = async (group: string, label: string): Promise<SheetRow | undefined> =>
    (await readSheet()).find((r) => r.group === group && r.label === label)
  const resetKeys = (): Promise<unknown> =>
    invoke(h.page, 'settings:patch', {
      hotkeys: DEFAULT_HOTKEYS,
      songs: { hotkeysEnabled: true, onlyWhenLyricDeck: true, groups: SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== 'Off' })) }
    })

  test.beforeEach(async () => {
    await resetKeys()
    await store('closeOverlays')
    await goTo(h.page, 'service')
    await blurFocus(h.page)
    await store('setOverlay', { shortcutsOpen: true })
    await expect(dialog()).toBeVisible()
  })
  test.afterAll(async () => {
    await resetKeys()
    await store('closeOverlays')
  })

  test('every shortcut on the Hotkeys page has a row, with the key it has now', async () => {
    expect(Object.keys(NAMED).sort(), 'a shortcut was added: it needs a row in the sheet and in this list').toEqual(
      Object.keys(DEFAULT_HOTKEYS)
        .filter((id) => id !== 'voiceSlideControl')
        .sort()
    )
    const rows = await readSheet()
    const keys = await storeState<Hotkeys>(h.page, 'settings.hotkeys')
    for (const [id, [group, label]] of Object.entries(NAMED)) {
      const row = rows.find((r) => r.group === group && r.label === label)
      expect(row, `${id}: no row "${label}" under ${group}`).toBeTruthy()
      expect(row?.combos, id).toEqual([caps(keys[id].key)])
      expect(row?.off, id).toBe(false)
      expect(row?.fixed, id).toBe(false)
    }
  })

  test('a key that was rebound shows its new key, and one switched off shows Off', async () => {
    await invoke(h.page, 'settings:patch', {
      hotkeys: { blackout: { key: 'Shift+Alt+J', enabled: true }, clearMessagesLayer: { key: 'F6', enabled: false } }
    })
    await expect.poll(async () => (await rowOf('Slides', 'Blackout'))?.combos).toEqual([caps('Shift+Alt+J')])
    expect((await rowOf('Slides', 'Blackout'))?.off).toBe(false)
    const messages = await rowOf('Slides', 'Clear messages')
    expect(messages?.off, 'a shortcut that is off is not marked').toBe(true)
    expect(messages?.combos, 'its key is still shown').toEqual([caps('F6')])
    expect((await rowOf('Slides', 'Clear props'))?.off, 'Off went on a row it does not belong to').toBe(false)
  })

  test('the keys that cannot be changed are listed as Fixed, and the menu’s match the menu', async () => {
    const rows = await readSheet()
    const fixed = rows.filter((r) => r.fixed)
    expect(fixed.length).toBeGreaterThan(20)
    for (const row of rows.filter((r) => ['Slide deck', 'Menus'].includes(r.group))) expect(row.fixed, `${row.group}: ${row.label}`).toBe(true)

    const accel = async (...path: string[]): Promise<string[]> => caps(chordOf(await menuItem<string>(path, 'accelerator')) ?? '')
    const menus: Array<[label: string, path: string[]]> = [
      ['New playlist', ['File', 'New Playlist']],
      ['New item', ['File', 'New Item']],
      ['Import…', ['File', 'Import…']],
      ['Export…', ['File', 'Export…']],
      // Ctrl+Alt is AltGr on Windows and Linux, so Back Up has a key on a Mac alone.
      ...(process.platform === 'darwin' ? ([['Back up…', ['File', 'Back Up…']]] as Array<[string, string[]]>) : []),
      ['Audience on', ['Output', 'Audience On']],
      ['Clear output', ['Output', 'Clear Output']],
      ['Blackout', ['Output', 'Blackout']]
    ]
    for (const [label, path] of menus) {
      const row = rows.find((r) => r.group === 'Menus' && r.label === label)
      expect(row?.combos, `Menus: ${label}`).toEqual([await accel(...path)])
    }
    const undoRedo = rows.find((r) => r.group === 'Menus' && r.label === 'Undo, redo')
    expect(undoRedo?.combos).toEqual([await accel('Edit', 'Undo'), await accel('Edit', 'Redo')])
    // The View menu's are the window's own: the sheet names what they are.
    const zoom = rows.find((r) => r.group === 'Menus' && r.label === 'Zoom in, out, actual size')
    expect(zoom?.combos).toEqual([caps('Mod+='), caps('Mod+-'), caps('Mod+0')])
    expect(rows.find((r) => r.group === 'Menus' && r.label === 'Full screen')?.combos).toEqual([mac ? ['⌃⌘F'] : ['F11']])
    // The Help menu's, and the ? key, are in Global.
    expect(rows.find((r) => r.group === 'Global' && r.label === 'Keyboard shortcuts')?.combos).toEqual([['?'], caps('Mod+/')])
  })

  test('the deck’s keys are listed', async () => {
    const rows = (await readSheet()).filter((r) => r.group === 'Slide deck')
    expect(rows.map((r) => [r.label, r.combos])).toEqual([
      ['Quick edit', [caps('Enter')]],
      ['Go live', [caps('Shift+Enter')]],
      ['Edit slide', [caps('Mod+E'), ['E']]],
      ['Reflow', [caps('Mod+R')]],
      ['Delete', mac ? [['Del'], ['⌘⌫']] : [['Del']]],
      ['Select all', [caps('Mod+A')]],
      ['Cut, copy, paste', [caps('Mod+X'), caps('Mod+C'), caps('Mod+V')]],
      ['Duplicate', [caps('Mod+D')]]
    ])
  })

  test('the song sections list every section that has a key, and say when the keys are off', async () => {
    const enabled = SONG_GROUPS.filter(([, , key]) => key !== 'Off')
    expect(enabled.length, 'the default sections: more than the sheet used to show').toBeGreaterThan(10)
    const row = await rowOf('Song sections', 'Jump to a song section')
    expect(row?.songs).toEqual(enabled.map(([name, , key]) => ({ name, key })))
    expect(row?.desc).toBe('While a song is open')
    expect(row?.off).toBe(false)

    await invoke(h.page, 'settings:patch', { songs: { hotkeysEnabled: false } })
    await expect.poll(async () => (await rowOf('Song sections', 'Jump to a song section'))?.desc).toBe('Turned off in Settings → Songs & lyrics')
    // A section whose switch is off is not in the list, and none left says so.
    await invoke(h.page, 'settings:patch', {
      songs: { hotkeysEnabled: true, groups: SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: false })) }
    })
    await expect(dialog().getByText('None assigned')).toBeVisible()
  })

  test('the voice commands are marked Off until Screen commands is on', async () => {
    const voice = async (): Promise<SheetRow[]> => (await readSheet()).filter((r) => r.group === 'Voice commands')
    const before = await voice()
    expect(before.length).toBeGreaterThan(3)
    // A spoken reference works without the switch; every command waits for it.
    expect(before[0].off, before[0].label).toBe(false)
    for (const row of before.slice(1)) expect(row.off, row.label).toBe(true)
    expect(before[1].desc).toBe('Turned off in Settings → Hotkeys')

    await invoke(h.page, 'settings:patch', { hotkeys: { voiceSlideControl: { key: '', enabled: true } } })
    await expect.poll(async () => (await voice()).some((r) => r.off)).toBe(false)
  })

  test('Edit shortcuts… opens Settings → Hotkeys and closes the sheet', async () => {
    await dialog().getByRole('button', { name: 'Edit shortcuts…' }).click()
    await expect(dialog()).toBeHidden()
    expect(await storeState<string>(h.page, 'screen')).toBe('settings')
    expect(await storeState<string>(h.page, 'settingsPage')).toBe('hotkeys')
    await expect(h.page.getByLabel('Enable Blackout')).toBeVisible()
    await goTo(h.page, 'service')
  })

  test('Close and Esc close the sheet; ? opens and closes it, and Ctrl+/ opens it', async () => {
    await dialog().getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect(dialog()).toBeHidden()
    await blurFocus(h.page)
    await h.page.keyboard.press('Shift+?')
    await expect(dialog()).toBeVisible()
    await h.page.keyboard.press('Shift+?')
    await expect(dialog()).toBeHidden()
    await h.page.keyboard.press('Shift+?')
    await expect(dialog()).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(dialog()).toBeHidden()
    /*
     * Ctrl+/ is the Help menu's. On a Mac a key sent from a test does not
     * reach the system menu once it has been rebuilt, so there the entry's key
     * is checked and the entry run as its accelerator runs it.
     */
    const pressShortcutsKey = async (): Promise<void> => {
      if (process.platform !== 'darwin') return nativeKey(h, '/', [MOD])
      expect(await menuItem<string>(['Help', 'Keyboard Shortcuts'], 'accelerator')).toBe('CmdOrCtrl+/')
      await h.app.evaluate(({ Menu, BrowserWindow }) => {
        const item = Menu.getApplicationMenu()
          ?.items.find((m) => m.label.replace(/&/g, '') === 'Help')
          ?.submenu?.items.find((m) => m.label === 'Keyboard Shortcuts')
        const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'AutoSermon') ?? BrowserWindow.getAllWindows()[0]
        setImmediate(() => item?.click({ triggeredByAccelerator: true } as never, win, win.webContents))
      })
    }
    await pressShortcutsKey()
    await expect(dialog()).toBeVisible()
    // The menu's key only opens it.
    await pressShortcutsKey()
    await expect(dialog()).toBeVisible()
  })
})
