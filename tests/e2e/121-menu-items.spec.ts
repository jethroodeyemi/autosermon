/**
 * What each entry of the application menu does, chosen as the operator
 * chooses it: the key that is its shortcut, pressed as a key (sendInputEvent),
 * or the entry picked in the title bar's menu. 121-menu-keys covers the keys
 * that clash with the page's own; this is every other entry, and the effect it
 * has, not only that the page was told. Mac-only entries run on a Mac (the
 * system menu there cannot be reached from a page) and skip elsewhere.
 */
import { expect, test } from '@playwright/test'
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceItem } from '../../src/shared/types'
import { invoke, launch, storeState, type Harness } from './helpers'
import { nativeKey, blurFocus, MOD } from './keys'

let h: Harness
const E2E_DIR = join(tmpdir(), 'autosermon-e2e-out')
/** The toast a successful command leaves on screen (components/ui/index.tsx's role="status"). */
const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })
const uid = (prefix: string): string => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`
const makeItem = (name: string): ServiceItem =>
  ({
    id: uid('item'),
    kind: 'presentation',
    name,
    color: '#8b9cf5',
    slides: [{ id: uid('slide'), kind: 'text', background: { type: 'solid', value: '#000000' }, layers: [] }],
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }) as unknown as ServiceItem

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/** The main window's zoom level (0 is actual size, each step is 20%). */
const zoomLevel = (): Promise<number> =>
  h.app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
    return w.webContents.getZoomLevel()
  })
const setZoom = (level: number): Promise<void> =>
  h.app.evaluate(({ BrowserWindow }, to) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
    w.webContents.setZoomLevel(to)
  }, level)

/** Chooses an entry as the system menu runs it: its click, from main, on the main window. */
const choose = (menu: string, label: string): Promise<void> =>
  h.app.evaluate(
    ({ Menu, BrowserWindow }, [top, entry]) => {
      const item = Menu.getApplicationMenu()
        ?.items.find((m) => m.label.replace(/&/g, '') === top)
        ?.submenu?.items.find((m) => m.label === entry && m.visible)
      if (!item) throw new Error(`no menu item ${top} > ${entry}`)
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
      item.click(undefined, w, w.webContents)
    },
    [menu, label] as const
  )

/** Chooses an entry in the title bar's menu on Windows and Linux, and from main on a Mac. */
const chooseMenu = async (menu: string, entry: string): Promise<void> => {
  if (process.platform === 'darwin') return choose(menu, entry)
  await h.page.getByRole('menubar', { name: 'Application menu' }).getByRole('menuitem', { name: menu, exact: true }).click()
  await h.page.getByRole('menu', { name: menu, exact: true }).getByRole('menuitem', { name: new RegExp(`^${entry}`) }).click()
}

test.describe('View', () => {
  test.afterEach(async () => {
    await setZoom(0)
  })

  test('Ctrl+= zooms in and Ctrl+0 is actual size', async () => {
    await setZoom(0)
    /*
     * A Mac's menu matches a key on the characters it types, which a key sent
     * from a test does not carry for "=" (Cmd+Return, sent the same way, does
     * reach it). There the entries' own keys are what a press is matched
     * against, so those are checked, and the entries run as the menu runs them.
     */
    const press = async (key: '=' | '0'): Promise<void> => {
      if (process.platform !== 'darwin') return nativeKey(h, key, [MOD])
      const label = key === '=' ? 'Zoom In' : 'Actual Size'
      const keys = await h.app.evaluate(({ Menu }, entry) =>
        (Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'View')?.submenu?.items ?? [])
          .filter((m) => m.label === entry && m.visible)
          .map((m) => String(m.accelerator)), label)
      expect(keys).toEqual([key === '=' ? 'CmdOrCtrl+=' : 'CmdOrCtrl+0'])
      await choose('View', label)
    }
    await press('=')
    await expect.poll(zoomLevel).toBe(0.5)
    await press('=')
    await expect.poll(zoomLevel).toBe(1)
    await press('0')
    await expect.poll(zoomLevel).toBe(0)
  })

  test('Zoom In, Zoom Out and Actual Size, chosen from the menu', async () => {
    await chooseMenu('View', 'Zoom In')
    await expect.poll(zoomLevel).toBe(0.5)
    await chooseMenu('View', 'Zoom Out')
    await chooseMenu('View', 'Zoom Out')
    await expect.poll(zoomLevel).toBe(-0.5)
    await chooseMenu('View', 'Actual Size')
    await expect.poll(zoomLevel).toBe(0)
  })

  test('zoom stops at both ends', async () => {
    await setZoom(4.75)
    await choose('View', 'Zoom In')
    await expect.poll(zoomLevel).toBe(5)
    await choose('View', 'Zoom In')
    await h.page.waitForTimeout(200)
    expect(await zoomLevel()).toBe(5)
    await setZoom(-2.75)
    await choose('View', 'Zoom Out')
    await expect.poll(zoomLevel).toBe(-3)
    await choose('View', 'Zoom Out')
    await h.page.waitForTimeout(200)
    expect(await zoomLevel()).toBe(-3)
  })

  test('Zoom In answers to the key a keyboard presses, and to the shifted one', async () => {
    const keys = await h.app.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'View')?.submenu?.items ?? [])
        .filter((m) => m.label === 'Zoom In' || m.label === 'Zoom Out' || m.label === 'Actual Size')
        .map((m) => `${m.label}:${m.visible ? 'shown' : 'hidden'}:${String(m.accelerator)}`)
    )
    expect(keys).toEqual([
      'Actual Size:shown:CmdOrCtrl+0',
      'Zoom In:shown:CmdOrCtrl+=',
      'Zoom In:hidden:CmdOrCtrl+Plus',
      'Zoom Out:shown:CmdOrCtrl+-'
    ])
    if (process.platform !== 'darwin') {
      // The title bar lists the entry once, with the key as it is pressed.
      await h.page.getByRole('menubar', { name: 'Application menu' }).getByRole('menuitem', { name: 'View', exact: true }).click()
      const entries = h.page.getByRole('menu', { name: 'View', exact: true }).getByRole('menuitem', { name: /^Zoom In/ })
      await expect(entries).toHaveCount(1)
      await expect(entries).toContainText('Ctrl+=')
      await h.page.keyboard.press('Escape')
    }
  })

  test("the window buttons are as tall as the title row after a zoom", async () => {
    test.skip(process.platform === 'darwin', 'A Mac draws its own window buttons.')
    // The overlay's height, as main sets it: setTitleBarOverlay has no getter.
    await h.app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
      const g = globalThis as unknown as { __OVERLAY__: number[] }
      g.__OVERLAY__ = []
      const original = w.setTitleBarOverlay.bind(w)
      w.setTitleBarOverlay = (options: Electron.TitleBarOverlayOptions): void => {
        if (options.height) g.__OVERLAY__.push(options.height)
        original(options)
      }
    })
    const heights = (): Promise<number[]> => h.app.evaluate(() => (globalThis as unknown as { __OVERLAY__: number[] }).__OVERLAY__)
    await nativeKey(h, '=', [MOD])
    await expect.poll(async () => (await heights()).at(-1)).toBe(Math.round(32 * 1.2 ** 0.5))
    await nativeKey(h, '=', [MOD])
    await expect.poll(async () => (await heights()).at(-1)).toBe(Math.round(32 * 1.2))
    await nativeKey(h, '0', [MOD])
    await expect.poll(async () => (await heights()).at(-1)).toBe(32)
    // A zoom kept from earlier, met again when the page loads.
    await setZoom(1)
    await h.page.reload()
    await expect.poll(async () => (await heights()).at(-1)).toBe(Math.round(32 * 1.2))
  })

  test('Toggle Full Screen enters and leaves full screen', async () => {
    const fullScreen = (): Promise<boolean> =>
      h.app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
        return w.isFullScreen()
      })
    expect(await fullScreen()).toBe(false)
    if (process.platform === 'darwin') {
      /*
       * On a Mac this is the system's own entry: macOS runs it, and Electron's
       * item.click() does nothing for it. So the entry's role is checked, and
       * the action the system menu sends is sent, as a click on it does.
       */
      const role = await h.app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()
          ?.items.find((m) => m.label.replace(/&/g, '') === 'View')
          ?.submenu?.items.find((m) => m.label === 'Toggle Full Screen')?.role
      )
      expect(role).toBe('togglefullscreen')
      const toggle = (): Promise<void> =>
        h.app.evaluate(({ app, BrowserWindow, Menu }) => {
          app.focus({ steal: true })
          const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed())
          w?.focus()
          Menu.sendActionToFirstResponder('toggleFullScreen:')
        })
      // A Mac ignores a second toggle while the first one is still sliding into its Space.
      const settled = (): Promise<void> =>
        h.app.evaluate(
          ({ BrowserWindow }) =>
            new Promise<void>((resolve) => {
              const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed())
              if (!w) return resolve()
              const done = (): void => resolve()
              w.once('enter-full-screen', done)
              w.once('leave-full-screen', done)
              setTimeout(done, 4000)
            })
        )
      let wait = settled()
      await toggle()
      await wait
      await expect.poll(fullScreen, { timeout: 8000 }).toBe(true)
      wait = settled()
      await toggle()
      await wait
      await expect.poll(fullScreen, { timeout: 8000 }).toBe(false)
      return
    }
    await nativeKey(h, 'F11')
    await expect.poll(fullScreen, { timeout: 8000 }).toBe(true)
    await nativeKey(h, 'F11')
    await expect.poll(fullScreen, { timeout: 8000 }).toBe(false)
  })

  test('Reload and Developer Tools are in a development build and not in a released one', async () => {
    const packaged = await h.app.evaluate(({ app }) => app.isPackaged)
    const roles = await h.app.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'View')?.submenu?.items ?? []).map((m) => m.label)
    )
    expect(roles.some((l) => /reload|developer tools/i.test(l))).toBe(!packaged)
  })
})

test.describe('the title bar overlay', () => {
  test("the window buttons' colours follow the theme", async () => {
    test.skip(process.platform === 'darwin', 'a Mac draws its own window buttons')
    await h.app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
      const g = globalThis as unknown as { __OVERLAY_COLOR__: Array<{ color: string; symbolColor: string }> }
      g.__OVERLAY_COLOR__ = []
      const original = w.setTitleBarOverlay.bind(w)
      w.setTitleBarOverlay = (options: Electron.TitleBarOverlayOptions): void => {
        g.__OVERLAY_COLOR__.push({ color: String(options.color), symbolColor: String(options.symbolColor) })
        original(options)
      }
    })
    const colours = (): Promise<Array<{ color: string; symbolColor: string }>> =>
      h.app.evaluate(() => (globalThis as unknown as { __OVERLAY_COLOR__: Array<{ color: string; symbolColor: string }> }).__OVERLAY_COLOR__)
    try {
      await invoke(h.page, 'settings:patch', { ui: { theme: 'light' } })
      await expect.poll(async () => (await colours()).at(-1)).toEqual({ color: '#ffffff', symbolColor: '#525252' })
      await invoke(h.page, 'settings:patch', { ui: { theme: 'dark' } })
      await expect.poll(async () => (await colours()).at(-1)).toEqual({ color: '#000000', symbolColor: '#a1a1a1' })
    } finally {
      await invoke(h.page, 'settings:patch', { ui: { theme: 'dark' } })
    }
  })
})

test.describe('File', () => {
  test('Export… writes the active item to disk, and says so', async () => {
    const item = await invoke<ServiceItem>(h.page, 'library:saveItem', makeItem('121 Export Me'))
    // An open playlist outranks the item (it exports the service instead), so none must be open.
    await h.page.evaluate(
      (itemId) =>
        (window as unknown as { __STORE__: { setState: (p: Record<string, unknown>) => void } }).__STORE__.setState({
          activePlaylistId: null,
          activeItemId: itemId
        }),
      item.id
    )
    const target = join(E2E_DIR, 'item.asitem')
    rmSync(target, { force: true })
    await chooseMenu('File', 'Export…')
    await expect(toast(/^Exported item\.asitem/)).toBeVisible()
    expect(existsSync(target), `${target} was not written`).toBe(true)
  })

  test('Back Up… asks whether the media files go in, then writes the whole library, and says so', async () => {
    const target = join(E2E_DIR, 'backup.asbak')
    rmSync(target, { force: true })
    await chooseMenu('File', 'Back Up…')
    const dialog = h.page.getByRole('dialog', { name: 'Back Up' })
    // On each time: the backup to keep holds everything.
    await expect(dialog.getByRole('switch', { name: 'Include media files' })).toHaveAttribute('aria-checked', 'true')
    await dialog.getByRole('button', { name: 'Back Up…' }).click()
    await expect(dialog).toBeHidden()
    await expect(toast(/^Exported backup\.asbak/)).toBeVisible()
    expect(existsSync(target), `${target} was not written`).toBe(true)
  })

  /** Hands `AUTOSERMON_E2E_OPEN_PATHS` the answer the next open-file dialog gets, as 85-powerpoint-import does. */
  const withOpenPaths = async (paths: string[], run: () => Promise<void>): Promise<void> => {
    await h.app.evaluate((_e, json) => {
      process.env.AUTOSERMON_E2E_OPEN_PATHS = json
    }, JSON.stringify(paths))
    try {
      await run()
    } finally {
      await h.app.evaluate(() => {
        delete process.env.AUTOSERMON_E2E_OPEN_PATHS
      })
    }
  }

  test('Import…, chosen from the menu, brings in the file a spec hands it', async () => {
    const source = await invoke<ServiceItem>(h.page, 'library:saveItem', makeItem('121 Import Source A'))
    const exported = await invoke<{ path: string }>(h.page, 'doc:export', 'item', [source.id])
    const before = new Set((await storeState<ServiceItem[]>(h.page, 'items')).map((i) => i.id))
    await withOpenPaths([exported.path], async () => {
      await chooseMenu('File', 'Import…')
      await expect
        .poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).some((i) => !before.has(i.id) && i.name === source.name))
        .toBe(true)
    })
  })

  test('Ctrl+O, pressed as a key, opens the same Import…', async () => {
    const source = await invoke<ServiceItem>(h.page, 'library:saveItem', makeItem('121 Import Source B'))
    const exported = await invoke<{ path: string }>(h.page, 'doc:export', 'item', [source.id])
    const before = new Set((await storeState<ServiceItem[]>(h.page, 'items')).map((i) => i.id))
    await withOpenPaths([exported.path], async () => {
      await blurFocus(h.page)
      await nativeKey(h, 'O', [MOD])
      await expect
        .poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).some((i) => !before.has(i.id) && i.name === source.name))
        .toBe(true)
    })
  })

  test('Restore from Backup…, chosen from the menu, restores what a spec points it at', async () => {
    const marker = await invoke<ServiceItem>(h.page, 'library:saveItem', makeItem('121 Restore Marker'))
    await h.page.waitForTimeout(300)
    const backup = await invoke<{ path: string }>(h.page, 'doc:backup')
    await invoke(h.page, 'library:deleteItem', marker.id)
    await invoke(h.page, 'library:purgeDeleted', marker.id)
    await expect.poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).some((i) => i.id === marker.id)).toBe(false)

    await withOpenPaths([backup.path], async () => {
      await chooseMenu('File', 'Restore from Backup…')
      await expect
        .poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).some((i) => i.id === marker.id), { timeout: 8000 })
        .toBe(true)
    })
  })
})

test.describe('Help', () => {
  test('Documentation and Report an Issue open their pages in the browser', async () => {
    await h.app.evaluate(({ shell }) => {
      const box = globalThis as unknown as { __OPENED__?: string[] }
      box.__OPENED__ = []
      shell.openExternal = async (url: string): Promise<void> => {
        box.__OPENED__!.push(url)
      }
    })
    const opened = (): Promise<string[]> => h.app.evaluate(() => (globalThis as unknown as { __OPENED__?: string[] }).__OPENED__ ?? [])
    await chooseMenu('Help', 'Documentation')
    await expect.poll(async () => (await opened())[0]).toBe('https://autosermon.app/docs')
    await chooseMenu('Help', 'Report an Issue')
    await expect.poll(async () => (await opened())[1]).toBe('https://autosermon.app/contact')
  })

  test('Open Log Folder opens the real log folder', async () => {
    await h.app.evaluate(({ shell }) => {
      const box = globalThis as unknown as { __PATHS__?: string[] }
      box.__PATHS__ = []
      shell.openPath = async (p: string): Promise<string> => {
        box.__PATHS__!.push(p)
        return ''
      }
    })
    const info = await invoke<{ paths: Record<string, string> }>(h.page, 'app:info')
    await chooseMenu('Help', 'Open Log Folder')
    const plain = (p: string): string => p.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()
    await expect
      .poll(async () => plain((await h.app.evaluate(() => (globalThis as unknown as { __PATHS__?: string[] }).__PATHS__ ?? []))[0] ?? ''))
      .toBe(plain(info.paths.logs))
  })

  test('Check for Updates… shows a development build cannot check', async () => {
    test.skip(process.platform === 'darwin', 'on a Mac this is in the app menu, tested there')
    await chooseMenu('Help', 'Check for Updates…')
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('version')
    await expect(toast('Updates are disabled in development builds.')).toBeVisible()
  })
})

test.describe('the macOS app menu, Edit extras and Window menu', () => {
  test.skip(process.platform !== 'darwin', 'these items exist only on a Mac, where the system menu cannot be reached from a page')

  /** The app menu is always the first top-level item on a Mac, whatever app.name resolves to. */
  const chooseMac = (entry: string): Promise<void> =>
    h.app.evaluate(
      ({ Menu, BrowserWindow }, label) => {
        const item = Menu.getApplicationMenu()?.items[0]?.submenu?.items.find((m) => m.label === label && m.visible)
        if (!item) throw new Error(`no app menu item "${label}"`)
        const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'AutoSermon' && !x.isDestroyed()) ?? BrowserWindow.getAllWindows()[0]
        item.click(undefined, w, w.webContents)
      },
      entry
    )

  test('Settings… and Check for Updates… open their pages', async () => {
    await chooseMac('Settings…')
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('account')
    await chooseMac('Check for Updates…')
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('version')
    await expect(toast('Updates are disabled in development builds.')).toBeVisible()
  })

  test('About, Services, Hide Others and Show All are wired with their roles', async () => {
    const items = await h.app.evaluate(({ Menu }) =>
      // Electron hands a role back in lower case, however it was written.
      (Menu.getApplicationMenu()?.items[0]?.submenu?.items ?? []).map((m) => ({ label: m.label, role: String(m.role ?? '').toLowerCase() }))
    )
    expect(items.find((i) => i.role === 'about')?.label).toBe('About AutoSermon')
    expect(items.some((i) => i.role === 'services')).toBe(true)
    expect(items.some((i) => i.role === 'hideothers')).toBe(true)
    expect(items.some((i) => i.role === 'unhide')).toBe(true)
  })

  test('Hide AutoSermon hides the window, and Show All brings it back', async () => {
    const visible = (): Promise<boolean> => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false)
    try {
      // The system's own entries: macOS runs them, so the action each one sends is sent.
      const send = (action: string): Promise<void> =>
        h.app.evaluate(({ Menu }, a) => Menu.sendActionToFirstResponder(a), action)
      await send('hide:')
      await expect.poll(visible).toBe(false)
      await send('unhideAllApplications:')
      await expect.poll(visible).toBe(true)
    } finally {
      // However the test went, the window is back for whatever runs next.
      await h.app.evaluate(({ BrowserWindow, app }) => {
        app.show()
        BrowserWindow.getAllWindows()[0]?.show()
      })
    }
  })

  test('Minimize puts the window in the Dock, and it comes back restored', async () => {
    try {
      // A system entry: macOS runs it, so the action it sends is sent (item.click() does nothing for it).
      const role = await h.app.evaluate(({ Menu }) =>
        String(Menu.getApplicationMenu()?.items.find((m) => m.label === 'Window')?.submenu?.items.find((m) => m.label === 'Minimize')?.role ?? '')
      )
      expect(role.toLowerCase()).toBe('minimize')
      await h.app.evaluate(({ Menu }) => Menu.sendActionToFirstResponder('performMiniaturize:'))
      await expect
        .poll(() => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized() ?? false))
        .toBe(true)
    } finally {
      await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore())
    }
  })

  test('the Edit menu carries Paste and Match Style, and Speech’s two roles', async () => {
    const items = await h.app.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'Edit')?.submenu?.items ?? []).map((m) => ({
        label: m.label,
        // Electron hands a role back in lower case, however it was written.
        role: String(m.role ?? '').toLowerCase(),
        submenu: m.submenu?.items.map((s) => String(s.role ?? '').toLowerCase())
      }))
    )
    expect(items.some((i) => i.role === 'pasteandmatchstyle')).toBe(true)
    const speech = items.find((i) => i.label === 'Speech')
    expect(speech?.submenu).toEqual(['startspeaking', 'stopspeaking'])
  })

  test('the Window menu carries Minimize, Zoom and Bring All to Front', async () => {
    const roles = await h.app.evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items.find((m) => String(m.role ?? '').toLowerCase() === 'window')?.submenu?.items ?? []).map((m) => String(m.role ?? '').toLowerCase())
    )
    expect(roles).toContain('minimize')
    expect(roles).toContain('zoom')
    expect(roles).toContain('front')
  })
})

test.describe('quitting', () => {
  test('File▸Exit on Windows and Linux, Quit AutoSermon on a Mac, ends the process', async () => {
    const solo = await launch()
    try {
      const exited = new Promise<number | null>((done) => solo.app.process().once('exit', (code) => done(code)))
      await solo.app.evaluate(({ Menu }) => {
        const item =
          process.platform === 'darwin'
            ? Menu.getApplicationMenu()?.items[0]?.submenu?.items.find((m) => m.label === 'Quit AutoSermon')
            : Menu.getApplicationMenu()?.items.find((m) => m.label.replace(/&/g, '') === 'File')?.submenu?.items.find((m) => m.label === 'Exit')
        item?.click()
      })
      const code = await Promise.race([exited, new Promise<'still running'>((done) => setTimeout(() => done('still running'), 15_000))])
      expect(code, 'AutoSermon was still running 15 s after Exit/Quit').not.toBe('still running')
    } finally {
      await solo.close().catch(() => {})
    }
  })
})
