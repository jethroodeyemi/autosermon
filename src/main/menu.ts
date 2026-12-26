/**
 * The application menu.
 *
 * Anything that depends on renderer state (the current playlist, the live
 * slide, an open editor) is expressed as a `menu:action` event rather than
 * being executed here — main has no idea what the operator is looking at.
 * The menu is rebuilt as the saved looks change, for the Output ▸ Looks submenu.
 */
import { tr } from '../shared/i18n'
import { app, BrowserWindow, Menu, shell, type BaseWindow, type MenuItem, type MenuItemConstructorOptions } from 'electron'
import { chordToAccelerator } from '../shared/accelerator'
import { menuLetter, type AppMenuItem, type EditCommand } from '../shared/chrome'
import { keyName } from '../shared/key-names'
import type { ServiceContext } from './context'
import { requestQuit } from './closeGuard'
import { log } from './log'
import { getMainWindow, zoomWindow } from './windows'

/** A menu item's window, which the type widens past BrowserWindow, as zoomWindow wants it. */
function zoomWindowIfReal(win: BaseWindow | undefined, step: number | null): void {
  if (win instanceof BrowserWindow) zoomWindow(win, step)
}

const DOCS_URL = 'https://autosermon.app/docs'
const ISSUES_URL = 'https://autosermon.app/contact'

let unsubscribeSettings: (() => void) | null = null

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

export function buildMenu(ctx: ServiceContext): void {
  // Built again as a look is made, renamed or chosen anywhere else, so its tick follows it.
  if (!unsubscribeSettings) {
    let looks = looksKey(ctx.settings())
    unsubscribeSettings = ctx.onSettingsChanged((next) => {
      if (looksKey(next) === looks) return
      looks = looksKey(next)
      buildMenu(ctx)
    })
  }

  const isMac = process.platform === 'darwin'
  const send =
    (action: string) =>
    (): void =>
      ctx.emit({ type: 'menu:action', action })

  const settings = ctx.settings()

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

  const fileMenu: MenuItemConstructorOptions = {
    label: tr('&File'),
    submenu: [
      { label: tr('New Playlist'), accelerator: 'CmdOrCtrl+Shift+N', click: send('playlist:new') },
      { label: tr('New Presentation'), accelerator: 'CmdOrCtrl+N', click: send('item:new') },
      { type: 'separator' },
      { label: tr('Import…'), accelerator: 'CmdOrCtrl+O', click: send('doc:import') },
      { label: tr('Export…'), accelerator: 'CmdOrCtrl+Shift+E', click: send('doc:export') },
      /*
       * A Mac's ⌥⌘B only. On Windows and Linux Ctrl+Alt is AltGr, which types
       * characters on many keyboards (AltGr+B is "{" in Hungarian), and a menu's
       * key is answered even in a text box: typing one backed the library up.
       */
      { label: tr('Back Up…'), ...(isMac ? { accelerator: 'Cmd+Alt+B' } : {}), click: send('doc:backup') },
      { type: 'separator' },
      { label: tr('Restore from Backup…'), click: send('doc:restore') },
      ...(isMac
        ? []
        : ([
            { type: 'separator' },
            { label: tr('Settings…'), ...hotkeyShortcut('openSettings'), click: send('settings:open') },
            { type: 'separator' },
            // Not the quit role: an editor's edits are saved before the app leaves (closeGuard.ts).
            { label: tr('Exit'), accelerator: process.platform === 'win32' ? undefined : 'CmdOrCtrl+Q', click: () => requestQuit(getMainWindow()) }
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
    label: tr('&Edit'),
    submenu: [
      editItem(tr('Undo'), 'undo', 'CmdOrCtrl+Z'),
      editItem(tr('Redo'), 'redo', isMac ? 'Cmd+Shift+Z' : process.platform === 'win32' ? 'Ctrl+Y' : 'Ctrl+Shift+Z'),
      { type: 'separator' },
      editItem(tr('Cut'), 'cut', 'CmdOrCtrl+X'),
      editItem(tr('Copy'), 'copy', 'CmdOrCtrl+C'),
      editItem(tr('Paste'), 'paste', 'CmdOrCtrl+V'),
      ...(isMac
        ? ([
            { role: 'pasteAndMatchStyle', label: tr('Paste and Match Style') },
            editItem(tr('Delete'), 'delete'),
            editItem(tr('Select All'), 'selectAll', 'Cmd+A'),
            { type: 'separator' },
            { label: tr('Speech'), submenu: [{ role: 'startSpeaking', label: tr('Start Speaking') }, { role: 'stopSpeaking', label: tr('Stop Speaking') }] }
          ] as MenuItemConstructorOptions[])
        : ([editItem(tr('Delete'), 'delete'), { type: 'separator' }, editItem(tr('Select All'), 'selectAll', 'Ctrl+A')] as MenuItemConstructorOptions[])),
      { type: 'separator' },
      { label: tr('Find Slide…'), ...hotkeyShortcut('slideSearch'), click: send('slide:search') }
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: tr('&View'),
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
      { label: tr('Actual Size'), accelerator: 'CmdOrCtrl+0', click: (_item, win) => zoomWindowIfReal(win, null) },
      // Ctrl+Plus needs Shift on most keyboards; Ctrl+= is the same key, unshifted, and zooms in too.
      { label: tr('Zoom In'), accelerator: 'CmdOrCtrl+=', click: (_item, win) => zoomWindowIfReal(win, 0.5) },
      { label: tr('Zoom In'), accelerator: 'CmdOrCtrl+Plus', visible: false, click: (_item, win) => zoomWindowIfReal(win, 0.5) },
      { label: tr('Zoom Out'), accelerator: 'CmdOrCtrl+-', click: (_item, win) => zoomWindowIfReal(win, -0.5) },
      { type: 'separator' },
      { role: 'togglefullscreen', label: tr('Toggle Full Screen') }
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
    { label: tr('Edit Looks…'), click: send('looks:edit') }
  ]

  const outputMenu: MenuItemConstructorOptions = {
    label: tr('&Output'),
    submenu: [
      // The header's Audience and Stage buttons: each kind of screen on or off, as ProPresenter's.
      {
        label: tr('Audience On'),
        accelerator: 'CmdOrCtrl+Return',
        // Ctrl+Enter also saves a dialog or a text box: the window decides whether this key is for it.
        click: (_item, _win, event) =>
          ctx.emit({ type: 'menu:action', action: event?.triggeredByAccelerator ? 'output:on:key' : 'output:on' })
      },
      { label: tr('Audience Off'), click: send('output:off') },
      { label: tr('Stage On'), click: send('stage:on') },
      { label: tr('Stage Off'), click: send('stage:off') },
      { type: 'separator' },
      { label: tr('Clear Output'), accelerator: 'CmdOrCtrl+Shift+X', click: send('output:clear') },
      { type: 'separator' },
      { label: tr('Looks'), submenu: lookItems },
      // Which monitor each screen is on, as ProPresenter's Configure Screens.
      { label: tr('Output Settings…'), click: send('output:settings') }
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    role: 'help',
    label: tr('&Help'),
    submenu: [
      { label: tr('Keyboard Shortcuts'), accelerator: 'CmdOrCtrl+/', click: send('help:shortcuts') },
      { label: tr('Documentation'), click: () => openExternal(DOCS_URL) },
      { label: tr('Report an Issue'), click: () => openExternal(ISSUES_URL) },
      { type: 'separator' },
      { label: tr('Open Log Folder'), click: send('help:logs') },
      ...(isMac ? [] : ([{ type: 'separator' }, { label: tr('About AutoSermon'), click: send('help:about') }] as MenuItemConstructorOptions[]))
    ]
  }

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about', label: tr('About AutoSermon') },
        { type: 'separator' },
        { label: tr('Check for Updates…'), click: send('app:checkUpdates') },
        { label: tr('Settings…'), ...hotkeyShortcut('openSettings'), click: send('settings:open') },
        { type: 'separator' },
        { role: 'services', label: tr('Services') },
        { type: 'separator' },
        // Named here: the roles' own labels use app.name, which is the package's lowercase "autosermon".
        { role: 'hide', label: tr('Hide AutoSermon') },
        { role: 'hideOthers', label: tr('Hide Others') },
        { role: 'unhide', label: tr('Show All') },
        { type: 'separator' },
        { label: tr('Quit AutoSermon'), accelerator: 'Cmd+Q', click: () => requestQuit(getMainWindow()) }
      ]
    })
  }

  template.push(fileMenu, editMenu, viewMenu, outputMenu)

  if (isMac) {
    template.push({
      role: 'window',
      label: tr('Window'),
      submenu: [
        { role: 'minimize', label: tr('Minimize') },
        { role: 'zoom', label: tr('Zoom') },
        { type: 'separator' },
        { role: 'front', label: tr('Bring All to Front') }
      ]
    })
  } else {
    // Windows and Linux keep update checks in Help, where users expect them.
    const submenu = helpMenu.submenu as MenuItemConstructorOptions[]
    submenu.splice(3, 0, { type: 'separator' }, { label: tr('Check for Updates…'), click: send('app:checkUpdates') })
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
      if (/^(CmdOrCtrl|CommandOrControl)$/i.test(key)) return process.platform === 'darwin' ? '⌘' : keyName('Ctrl')
      if (/^(Cmd|Command)$/i.test(key)) return '⌘'
      if (/^(Control|Ctrl)$/i.test(key)) return keyName('Ctrl')
      if (/^Return$/i.test(key)) return keyName('Enter')
      if (/^Esc$/i.test(key)) return keyName('Escape')
      if (/^Plus$/i.test(key)) return '+'
      return key.length === 1 ? key.toUpperCase() : keyName(key)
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
 * Read from the menu itself each time, so a tick that moved, such as the
 * live look's, is shown as it is now, and nothing is written down twice.
 */
export function appMenuModel(): AppMenuItem[] {
  const walk = (items: MenuItem[], at: number[]): AppMenuItem[] =>
    items.flatMap((item, i): AppMenuItem[] => {
      if (!item.visible) return []
      const path = [...at, i]
      if (item.type === 'separator') return [{ label: '', type: 'separator', enabled: false, path }]
      const raw = item.label ?? ''
      const mnemonic = menuLetter(raw)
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

/** Stop rebuilding the menu (used during shutdown). */
export function disposeMenu(): void {
  unsubscribeSettings?.()
  unsubscribeSettings = null
}
