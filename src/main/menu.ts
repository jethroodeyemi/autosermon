/**
 * The application menu.
 *
 * Anything that depends on renderer state (the current playlist, the live
 * slide, an open editor) is expressed as a `menu:action` event rather than
 * being executed here — main has no idea what the operator is looking at.
 * The menu is rebuilt whenever the display topology changes so the
 * Output ▸ Choose display submenu stays truthful.
 */
import { app, BrowserWindow, Menu, shell, type BaseWindow, type MenuItem, type MenuItemConstructorOptions } from 'electron'
import { chordToAccelerator } from '../shared/accelerator'
import type { AppMenuItem, EditCommand } from '../shared/chrome'
import type { ServiceContext } from './context'
import { requestQuit } from './closeGuard'
import { onMainEvent } from './ipc'
import { log } from './log'
import { getMainWindow, listDisplays, onDisplaysChanged, zoomWindow } from './windows'

/** A menu item's window, which the type widens past BrowserWindow, as zoomWindow wants it. */
function zoomWindowIfReal(win: BaseWindow | undefined, step: number | null): void {
  if (win instanceof BrowserWindow) zoomWindow(win, step)
}

const DOCS_URL = 'https://autosermon.app/docs'
const ISSUES_URL = 'https://autosermon.app/contact'

let unsubscribeDisplays: (() => void) | null = null
let unsubscribeSettings: (() => void) | null = null
let unsubscribeEvents: (() => void) | null = null

function openExternal(url: string): void {
  shell.openExternal(url).catch((err) => log.error(`menu: could not open ${url}`, err))
}

/** What the menu shows of the settings: a change here is a menu to rebuild. */
const looksKey = (settings: ReturnType<ServiceContext['settings']>): string =>
  JSON.stringify([
    settings.display.liveLookId,
    (settings.display.looks ?? []).map((l) => [l.id, l.name]),
    // The two entries that are also hotkeys show, and answer to, the key set in Settings → Hotkeys.
    [settings.hotkeys?.slideSearch, settings.hotkeys?.openSettings]
  ])

/** Blackout's tick, set to how the program is now: it is switched from the keys, the header and MIDI as well. */
function tickBlackout(on: boolean): void {
  const item = Menu.getApplicationMenu()?.getMenuItemById('blackout')
  if (item && item.checked !== on) item.checked = on
}

export function buildMenu(ctx: ServiceContext): void {
  // Rebuild on monitor changes so "Choose display" never lists a dead monitor.
  if (!unsubscribeDisplays) {
    unsubscribeDisplays = onDisplaysChanged(() => buildMenu(ctx))
  }
  // And when the choice is made anywhere else, so its tick follows it.
  if (!unsubscribeSettings) {
    let shown = ctx.settings().display.displayId
    let looks = looksKey(ctx.settings())
    unsubscribeSettings = ctx.onSettingsChanged((next) => {
      // The display chosen, and the looks with the live one ticked.
      if (next.display.displayId === shown && looksKey(next) === looks) return
      shown = next.display.displayId
      looks = looksKey(next)
      buildMenu(ctx)
    })
  }

  // And Blackout's, which is changed from many places and was only read when the menu was built.
  if (!unsubscribeEvents) {
    unsubscribeEvents = onMainEvent((event) => {
      if (event.type === 'program:state') tickBlackout(event.state.blackout)
    })
  }

  const isMac = process.platform === 'darwin'
  const send =
    (action: string) =>
    (): void =>
      ctx.emit({ type: 'menu:action', action })

  const settings = ctx.settings()
  const activeDisplayId = settings.display.displayId

  /*
   * The shortcut of an entry that is also a hotkey: the key set for it, and none
   * when it is off. The window answers to the key itself (useHotkeys), so on
   * Windows and Linux the menu only shows it; registering it as well is what
   * kept Ctrl+K opening the search after the hotkey was turned off or moved.
   */
  const hotkeyShortcut = (name: string): Pick<MenuItemConstructorOptions, 'accelerator' | 'registerAccelerator'> => {
    const binding = settings.hotkeys?.[name]
    const accelerator = binding?.enabled ? chordToAccelerator(binding.key) : null
    if (!accelerator) return {}
    return isMac ? { accelerator } : { accelerator, registerAccelerator: false }
  }
  const blackout = ctx.services.program?.state().blackout ?? false

  /*
   * These move the first output. "Pick Automatically" gives it a free monitor,
   * not the operator's own or the primary while there is another. It was
   * called "No output display", and it never meant that.
   */
  const displayItems: MenuItemConstructorOptions[] = [
    {
      label: 'Pick Automatically',
      type: 'radio',
      checked: activeDisplayId === null,
      click: send('output:display:none')
    },
    { type: 'separator' },
    ...listDisplays().map<MenuItemConstructorOptions>((display) => ({
      label: `${display.label}${display.primary ? ' (primary)' : ''} — ${display.bounds.width}×${display.bounds.height}`,
      type: 'radio',
      checked: activeDisplayId === display.id,
      click: send(`output:display:${display.id}`)
    }))
  ]

  const fileMenu: MenuItemConstructorOptions = {
    label: '&File',
    submenu: [
      { label: 'New Playlist', accelerator: 'CmdOrCtrl+Shift+N', click: send('playlist:new') },
      { label: 'New Item', accelerator: 'CmdOrCtrl+N', click: send('item:new') },
      { type: 'separator' },
      { label: 'Import…', accelerator: 'CmdOrCtrl+O', click: send('doc:import') },
      { label: 'Export…', accelerator: 'CmdOrCtrl+Shift+E', click: send('doc:export') },
      /*
       * A Mac's ⌥⌘B only. On Windows and Linux Ctrl+Alt is AltGr, which types
       * characters on many keyboards (AltGr+B is "{" in Hungarian), and a menu's
       * key is answered even in a text box: typing one backed the library up.
       */
      { label: 'Back Up…', ...(isMac ? { accelerator: 'Cmd+Alt+B' } : {}), click: send('doc:backup') },
      { type: 'separator' },
      { label: 'Restore from Backup…', click: send('doc:restore') },
      ...(isMac
        ? []
        : ([
            { type: 'separator' },
            { label: 'Settings…', ...hotkeyShortcut('openSettings'), click: send('settings:open') },
            { type: 'separator' },
            // Not the quit role: with an editor's edits unsaved, leaving asks first (closeGuard.ts).
            { label: 'Exit', accelerator: process.platform === 'win32' ? undefined : 'CmdOrCtrl+Q', click: () => requestQuit(getMainWindow()) }
          ] as MenuItemConstructorOptions[]))
    ]
  }

  /*
   * Roles do these to a text box and to nothing else, and a role cannot be told to
   * do more. So each is an entry of its own: the key, pressed in a text box, is that
   * box's own (the window's command, run here); chosen from the menu, the window
   * sends it to whatever has the focus, an editor or the deck as well (lib/edit.ts).
   */
  const editItem = (label: string, command: EditCommand, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    ...(accelerator ? { accelerator } : {}),
    click: (_item, win, event) =>
      event?.triggeredByAccelerator ? runEditCommand(command, win ?? null) : ctx.emit({ type: 'menu:action', action: `edit:${command}` })
  })
  const editMenu: MenuItemConstructorOptions = {
    label: '&Edit',
    submenu: [
      editItem('Undo', 'undo', 'CmdOrCtrl+Z'),
      editItem('Redo', 'redo', isMac ? 'Cmd+Shift+Z' : process.platform === 'win32' ? 'Ctrl+Y' : 'Ctrl+Shift+Z'),
      { type: 'separator' },
      editItem('Cut', 'cut', 'CmdOrCtrl+X'),
      editItem('Copy', 'copy', 'CmdOrCtrl+C'),
      editItem('Paste', 'paste', 'CmdOrCtrl+V'),
      ...(isMac
        ? ([
            { role: 'pasteAndMatchStyle' },
            editItem('Delete', 'delete'),
            editItem('Select All', 'selectAll', 'Cmd+A'),
            { type: 'separator' },
            { label: 'Speech', submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] }
          ] as MenuItemConstructorOptions[])
        : ([editItem('Delete', 'delete'), { type: 'separator' }, editItem('Select All', 'selectAll', 'Ctrl+A')] as MenuItemConstructorOptions[])),
      { type: 'separator' },
      { label: 'Find Slide…', ...hotkeyShortcut('slideSearch'), click: send('slide:search') }
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: '&View',
    submenu: [
      /*
       * Reload and the developer tools are for building the app. In a church
       * they are a Command-R away from reloading the desk mid-service, so a
       * released copy has neither the items nor their keys.
       */
      ...(app.isPackaged
        ? []
        : ([{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }] as MenuItemConstructorOptions[])),
      // windows.ts's own zoom, not the zoomIn/zoomOut/resetZoom roles: it keeps the level readable
      // and the window buttons the title row's height, neither of which a role can be told to do.
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: (_item, win) => zoomWindowIfReal(win, null) },
      // Ctrl+Plus needs Shift on most keyboards; Ctrl+= is the same key, unshifted, and zooms in too.
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: (_item, win) => zoomWindowIfReal(win, 0.5) },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', visible: false, click: (_item, win) => zoomWindowIfReal(win, 0.5) },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: (_item, win) => zoomWindowIfReal(win, -0.5) },
      { type: 'separator' },
      { role: 'togglefullscreen' }
    ]
  }

  /* Every audience screen into a saved look, as ProPresenter's Screens › Looks. */
  const lookItems: MenuItemConstructorOptions[] = [
    ...(settings.display.looks ?? []).map(
      (look): MenuItemConstructorOptions => ({
        label: look.name,
        type: 'radio',
        checked: look.id === settings.display.liveLookId,
        click: () => void ctx.invoke('program:applyLook', look.id).catch((err) => log.warn(`menu: could not switch looks: ${String(err)}`))
      })
    ),
    ...((settings.display.looks ?? []).length ? [{ type: 'separator' } as MenuItemConstructorOptions] : []),
    { label: 'Edit Looks…', click: send('looks:edit') }
  ]

  const outputMenu: MenuItemConstructorOptions = {
    label: '&Output',
    submenu: [
      // The header's Audience and Stage buttons: each kind of screen on or off, as ProPresenter's.
      {
        label: 'Audience On',
        accelerator: 'CmdOrCtrl+Return',
        // Ctrl+Enter also saves a dialog or a text box: the window decides whether this key is for it.
        click: (_item, _win, event) =>
          ctx.emit({ type: 'menu:action', action: event?.triggeredByAccelerator ? 'output:on:key' : 'output:on' })
      },
      { label: 'Audience Off', click: send('output:off') },
      { label: 'Stage On', click: send('stage:on') },
      { label: 'Stage Off', click: send('stage:off') },
      { type: 'separator' },
      { label: 'Clear Output', accelerator: 'CmdOrCtrl+Shift+X', click: send('output:clear') },
      {
        id: 'blackout',
        label: 'Blackout',
        accelerator: 'CmdOrCtrl+Shift+B',
        type: 'checkbox',
        checked: blackout,
        // From how the program is, not from the tick, so a tick that fell behind cannot turn it the wrong way.
        click: () => {
          const on = !(ctx.services.program?.state().blackout ?? false)
          void ctx.invoke('program:blackout', on).catch((err) => log.warn(`menu: could not switch blackout: ${String(err)}`))
        }
      },
      { type: 'separator' },
      { label: 'Choose Display', submenu: displayItems },
      { label: 'Looks', submenu: lookItems },
      { type: 'separator' },
      { label: 'Scripture Theme…', click: send('output:layouts') }
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    role: 'help',
    label: '&Help',
    submenu: [
      { label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', click: send('help:shortcuts') },
      { label: 'Documentation', click: () => openExternal(DOCS_URL) },
      { label: 'Report an Issue', click: () => openExternal(ISSUES_URL) },
      { type: 'separator' },
      { label: 'Open Log Folder', click: send('help:logs') },
      ...(isMac ? [] : ([{ type: 'separator' }, { label: 'About AutoSermon', click: send('help:about') }] as MenuItemConstructorOptions[]))
    ]
  }

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about', label: 'About AutoSermon' },
        { type: 'separator' },
        { label: 'Check for Updates…', click: send('app:checkUpdates') },
        { label: 'Settings…', ...hotkeyShortcut('openSettings'), click: send('settings:open') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        // Named here: the roles' own labels use app.name, which is the package's lowercase "autosermon".
        { role: 'hide', label: 'Hide AutoSermon' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: 'Quit AutoSermon', accelerator: 'Cmd+Q', click: () => requestQuit(getMainWindow()) }
      ]
    })
  }

  template.push(fileMenu, editMenu, viewMenu, outputMenu)

  if (isMac) {
    template.push({
      role: 'window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
    })
  } else {
    // Windows and Linux keep update checks in Help, where users expect them.
    const submenu = helpMenu.submenu as MenuItemConstructorOptions[]
    submenu.splice(3, 0, { type: 'separator' }, { label: 'Check for Updates…', click: send('app:checkUpdates') })
  }

  template.push(helpMenu)

  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  } catch (err) {
    log.error('menu: could not build the application menu', err)
  }
}

/* ------------------------------------------------------ the title bar */

/** "CmdOrCtrl+Shift+N" as the operator presses it here: "Ctrl+Shift+N". */
const shortcutLabel = (accelerator: string): string =>
  accelerator
    .split('+')
    .map((key) => {
      if (/^(CmdOrCtrl|CommandOrControl)$/i.test(key)) return process.platform === 'darwin' ? '⌘' : 'Ctrl'
      if (/^(Cmd|Command)$/i.test(key)) return '⌘'
      if (/^Control$/i.test(key)) return 'Ctrl'
      if (/^Return$/i.test(key)) return 'Enter'
      if (/^Plus$/i.test(key)) return '+'
      return key.length === 1 ? key.toUpperCase() : key
    })
    .join('+')

/** A role's own shortcut (Undo's Ctrl+Z), which the item does not carry itself. */
const accelOf = (item: MenuItem): string | undefined => {
  const own = typeof item.accelerator === 'string' ? item.accelerator : undefined
  const role = (item as unknown as { getDefaultRoleAccelerator?: () => string | undefined }).getDefaultRoleAccelerator?.()
  const found = own ?? role
  return found ? shortcutLabel(found) : undefined
}

/**
 * The application menu as the renderer's title bar draws it (TitleBar.tsx).
 *
 * Read from the menu itself each time, so a tick that moved — Blackout, the
 * display chosen — is shown as it is now, and nothing is written down twice.
 */
export function appMenuModel(): AppMenuItem[] {
  const walk = (items: MenuItem[], at: number[]): AppMenuItem[] =>
    items.flatMap((item, i): AppMenuItem[] => {
      if (!item.visible) return []
      const path = [...at, i]
      if (item.type === 'separator') return [{ label: '', type: 'separator', enabled: false, path }]
      const raw = item.label ?? ''
      const mnemonic = /&([^&])/.exec(raw)?.[1]?.toUpperCase()
      const label = raw.replace(/&(.)/g, '$1')
      const sub = item.submenu?.items
      if (sub) return [{ label, mnemonic, type: 'submenu', enabled: item.enabled, path, submenu: walk(sub, path) }]
      return [
        {
          label,
          mnemonic,
          accelerator: accelOf(item),
          type: item.type === 'checkbox' || item.type === 'radio' ? item.type : 'normal',
          ...(item.type === 'checkbox' || item.type === 'radio' ? { checked: item.checked } : {}),
          enabled: item.enabled,
          path
        }
      ]
    })
  return walk(Menu.getApplicationMenu()?.items ?? [], [])
}

/**
 * Runs the entry at `path` as choosing it from the system menu would: its own
 * action, or its role's — Undo, Paste, Toggle Full Screen — on the main
 * window, whose focus the title bar never takes.
 */
export function runAppMenuItem(path: readonly number[], win: BrowserWindow | null): boolean {
  let items = Menu.getApplicationMenu()?.items ?? []
  let item: MenuItem | undefined
  for (const i of path) {
    item = Number.isInteger(i) ? items[i] : undefined
    if (!item) return false
    items = item.submenu?.items ?? []
  }
  if (!item || !item.enabled || item.submenu || item.type === 'separator') return false
  try {
    item.click(undefined, win ?? undefined, win?.webContents)
    return true
  } catch (err) {
    log.error(`menu: "${item.label}" failed`, err)
    return false
  }
}

const EDIT_COMMANDS: readonly string[] = ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll']

/** An Edit command on the window's focused text box, as the system's own menu role would do it. */
export function runEditCommand(command: unknown, win: unknown): void {
  if (typeof command !== 'string' || !EDIT_COMMANDS.includes(command)) return
  const contents = (win instanceof BrowserWindow ? win : BrowserWindow.getFocusedWindow())?.webContents
  if (!contents || contents.isDestroyed()) return
  contents[command as EditCommand]()
}

/** Stop rebuilding the menu on display changes (used during shutdown). */
export function disposeMenu(): void {
  unsubscribeDisplays?.()
  unsubscribeDisplays = null
  unsubscribeSettings?.()
  unsubscribeSettings = null
  unsubscribeEvents?.()
  unsubscribeEvents = null
}
