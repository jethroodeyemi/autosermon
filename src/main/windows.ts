/**
 * Windows, displays, and the `asset://` protocol.
 *
 * The renderer runs under a strict CSP with no `file:` access, so imported
 * media and recordings are served through a privileged custom scheme that is
 * jailed to two directories and supports byte ranges (video scrubbing).
 */
import { pageLanguage, tr } from '../shared/i18n'
import { app, BrowserWindow, protocol, screen, session, shell } from 'electron'
import { existsSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DisplayInfo, MainEvent, ScreenTarget, SlideCanvas } from '../shared/types'
import { TITLE_BAR_HEIGHT, titleBarColors } from '../shared/chrome'
import { guardClose } from './closeGuard'
import { displayHolding, pixelsOf } from '../shared/monitors'
import { sizeOf, targetRect } from '../shared/sizes'
import type { AppPaths } from './context'
import { log } from './log'

/**
 * The window's icon. A packaged Windows or Mac build takes it from its own
 * executable; a Linux program carries none, so its build ships the PNG beside
 * the app (electron-builder.yml). From the repository, `electron .` would
 * otherwise show Electron's.
 */
const windowIcon = (): { icon?: string } => {
  if (app.isPackaged && process.platform !== 'linux') return {}
  const icon = app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(app.getAppPath(), 'build', 'icon.png')
  return existsSync(icon) ? { icon } : {}
}

const HERE = fileURLToPath(new URL('.', import.meta.url))

const ASSET_SCHEME = 'asset'
/** Only these AppPaths roots are reachable over asset://. */
const ASSET_ROOTS = ['media', 'recordings'] as const
type AssetRoot = (typeof ASSET_ROOTS)[number]

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac'
}


let mainWindow: BrowserWindow | null = null
/**
 * Every open output window, keyed by its Output id.
 *
 * A church may drive a main projector, a stage display and a foyer screen at
 * once, so this is a map rather than the single window it used to be. The
 * window carries its own id in the page's query string, which is how the
 * renderer knows which output it is painting.
 */
const projectionWindows = new Map<string, BrowserWindow>()
/** Which display each output was opened on; null means a movable window. */
const outputDisplays = new Map<string, number | null>()
/** The part of its monitor each open output uses; null for all of it. */
const outputParts = new Map<string, ScreenTarget | null>()
let displaysWired = false

/* ------------------------------------------------------------- plumbing */

function preloadPath(): string {
  // electron-vite emits an ESM preload as .mjs when package.json is a module.
  const esm = join(HERE, '../preload/index.mjs')
  return existsSync(esm) ? esm : join(HERE, '../preload/index.js')
}

function loadPage(win: BrowserWindow, page: 'index' | 'projection' | 'stream', outputId?: string): void {
  const devServer = process.env.ELECTRON_RENDERER_URL
  // The output id rides in the query string so a projection window can tell
  // which of several surfaces it is, before any IPC has happened.
  const query = outputId ? `?output=${encodeURIComponent(outputId)}` : ''
  const promise = devServer
    ? win.loadURL(page === 'index' ? devServer : `${devServer.replace(/\/$/, '')}/${page}.html${query}`)
    : win.loadFile(join(HERE, `../renderer/${page}.html`), outputId ? { search: query.slice(1) } : undefined)
  // A window closed before its page was in (the Live page opened and left at once) has not failed. It is gone a moment after its load gives up.
  promise.catch((err) => setImmediate(() => win.isDestroyed() || log.error(`windows: failed to load ${page}`, err)))
}

function safeProtocol(url: string): string {
  try {
    return new URL(url).protocol
  } catch {
    return ''
  }
}

/** External links open in the user's browser; nothing navigates the app away. */
function hardenNavigation(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:$/.test(safeProtocol(url))) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    if (dev && url.startsWith(dev)) return
    event.preventDefault()
    if (/^https?:$/.test(safeProtocol(url))) void shell.openExternal(url)
  })
}

/* ------------------------------------------------------------ main window */

/** The title bar's last colours, kept so a zoom change can reapply them without the theme on hand. */
let titleBarTheme: 'dark' | 'light' = 'dark'

/**
 * View ▸ Zoom has no limit of its own (Chromium's is a 25%–500% page zoom
 * factor, far past what a desk still reads at), so the keys and the menu
 * would otherwise zoom the deck into something unusable with nothing to
 * bring it back but Actual Size. Kept to a readable range instead.
 */
const MIN_ZOOM_LEVEL = -3
const MAX_ZOOM_LEVEL = 5
/** webContents.getZoomLevel()'s own units: each step is this much page scale. */
const ZOOM_FACTOR_PER_LEVEL = 1.2

/**
 * The system's window buttons, drawn over the renderer's own title row, as
 * tall as that row now is. Page zoom scales the row (it is ordinary DOM) but
 * never the overlay, so without this a zoomed-in title row and unmoved
 * buttons would drift apart.
 */
function syncTitleBarOverlay(win: BrowserWindow): void {
  if (process.platform === 'darwin' || win.isDestroyed()) return
  try {
    const factor = ZOOM_FACTOR_PER_LEVEL ** win.webContents.getZoomLevel()
    win.setTitleBarOverlay({ ...titleBarColors(titleBarTheme), height: Math.round(TITLE_BAR_HEIGHT * factor) })
  } catch (err) {
    log.warn('windows: could not resize the title bar', err)
  }
}

/**
 * View ▸ Zoom In / Zoom Out / Actual Size (menu.ts), and the keys that are
 * their accelerators: `step` is +0.5, -0.5 or null to reset. Not Electron's
 * `zoomIn`/`zoomOut`/`resetZoom` roles, which carry no limit and no way to
 * hear that the level moved, so the window buttons could never be kept the
 * title row's height (see `syncTitleBarOverlay`) or the zoom kept readable.
 */
export function zoomWindow(win: BrowserWindow, step: number | null): void {
  const level = step === null ? 0 : Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, win.webContents.getZoomLevel() + step))
  win.webContents.setZoomLevel(level)
  syncTitleBarOverlay(win)
}

/**
 * The main window's title bar follows the app's theme: the system's window
 * buttons are drawn over the renderer's own title row (shared/chrome.ts), so
 * they take its colours. Nothing to do on a Mac, where they are the system's.
 */
export function setTitleBarTheme(theme: 'dark' | 'light'): void {
  titleBarTheme = theme
  if (!mainWindow || mainWindow.isDestroyed()) return
  syncTitleBarOverlay(mainWindow)
}

export function createMainWindow(theme: 'dark' | 'light' = 'dark'): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    return mainWindow
  }

  titleBarTheme = theme
  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    ...windowIcon(),
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 700,
    backgroundColor: '#000000',
    show: false,
    title: 'AutoSermon',
    /*
     * No system title bar or menu strip on Windows and Linux: the renderer
     * draws one row with the menus in it (TitleBar.tsx), and the system's
     * minimise, maximise and close are laid over its right end, in its
     * colours (shared/chrome.ts). A Mac keeps its menu at the top of the
     * screen, and its buttons sit in the header.
     */
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac
      ? // Centred on the renderer's 40-pixel header, which leaves them room (AppHeader.tsx).
        { trafficLightPosition: { x: 16, y: 14 } }
      : { titleBarOverlay: { ...titleBarColors(theme), height: TITLE_BAR_HEIGHT } }),
    webPreferences: {
      preload: preloadPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      // Slides and timers must keep ticking when the operator alt-tabs away.
      backgroundThrottling: false
    }
  })

  revealWhenReady(win, 'main window', () => win.show())
  // A crashed desk comes back on its own, with the service as the main process holds it.
  reviveOnCrash(win, 'main window')
  // Edits an editor holds are asked about before the window goes (closeGuard.ts).
  guardClose(win)
  // Chromium keeps page zoom per origin across a reload; the window buttons meet it again here.
  win.webContents.on('did-finish-load', () => zoomWindow(win, 0))
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    /*
     * The operator's window is the app. Closing it left the outputs on the
     * screens with nothing to drive them and the process running unseen (the
     * offscreen thumbnail window alone keeps 'window-all-closed' from ever
     * firing), so on Windows and Linux it quits. A Mac app stays in the Dock,
     * and its icon brings the window back (index.ts).
     */
    if (process.platform !== 'darwin') app.quit()
  })

  /*
   * The menu stays the application's, so every shortcut in it still works;
   * only its strip is hidden, the title bar drawing the menus instead.
   */
  if (!isMac) win.setMenuBarVisibility(false)

  hardenNavigation(win)
  loadPage(win, 'index')

  mainWindow = win
  return win
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/* ---------------------------------------------------------- stream window */

let streamWindow: BrowserWindow | null = null
let displayMediaWired = false

/**
 * Screen capture is the stream window's alone: it records itself. Any other
 * page asking to capture the screen is refused; nothing else in the app does.
 */
function wireDisplayMedia(): void {
  if (displayMediaWired) return
  displayMediaWired = true
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const win = streamWindow
    const own = win && !win.isDestroyed() ? win.webContents.mainFrame : null
    const asker = request.frame
    if (own && asker && asker.processId === own.processId && asker.routingId === own.routingId) callback({ video: own })
    else callback({})
  })
}

/** The stream's size, in real pixels. */
let streamSize = { width: 1920, height: 1080 }
/** The window is this much bigger each way: Windows rounds a window's size, and the page cuts its picture out of what there is. */
const STREAM_SPARE = 16

/** The page's size for a picture of that many real pixels: a screen at 150% draws a page 1280 wide with 1920. */
const streamPage = (scale: number): [number, number] => [
  Math.ceil((streamSize.width + STREAM_SPARE) / scale),
  Math.ceil((streamSize.height + STREAM_SPARE) / scale)
]

const fitStreamWindow = (): void => {
  const win = getStreamWindow()
  if (!win) return
  const [width, height] = streamPage(screen.getDisplayMatching(win.getBounds()).scaleFactor || 1)
  const [w, h] = win.getContentSize()
  if (w !== width || h !== height) win.setContentSize(width, height)
}

/**
 * The Live page's own window, never shown: it draws the switcher's program and
 * mixes its sound, records both for the stream and the recording, and watches
 * the cameras for automatic switching. It holds a picture the size of the stream.
 */
export function openStreamWindow(width: number, height: number): BrowserWindow {
  streamSize = { width, height }
  if (streamWindow && !streamWindow.isDestroyed()) {
    fitStreamWindow()
    return streamWindow
  }
  wireDisplayMedia()
  const [w, h] = streamPage(screen.getPrimaryDisplay().scaleFactor || 1)
  const win = new BrowserWindow({
    show: false,
    width: w,
    height: h,
    useContentSize: true,
    // Bigger than the screen where the stream is: Windows holds a window with a frame to the screen's size.
    enableLargerThanScreen: true,
    frame: false,
    thickFrame: false,
    paintWhenInitiallyHidden: true,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: '#000000',
    title: 'AutoSermon Stream',
    webPreferences: {
      preload: preloadPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      // It records and watches while nobody looks at it.
      backgroundThrottling: false
    }
  })
  // Heard only while its headphones are on (hearStreamWindow): what it mixes is for the stream and the recording.
  win.webContents.setAudioMuted(true)
  reviveOnCrash(win, 'stream window')
  screen.on('display-metrics-changed', fitStreamWindow)
  win.on('closed', () => {
    screen.off('display-metrics-changed', fitStreamWindow)
    if (streamWindow === win) streamWindow = null
  })
  hardenNavigation(win)
  loadPage(win, 'stream')
  streamWindow = win
  return win
}

export function getStreamWindow(): BrowserWindow | null {
  return streamWindow && !streamWindow.isDestroyed() ? streamWindow : null
}

/** Lets the stream window's headphones be heard, or keeps it silent. */
export function hearStreamWindow(on: boolean): void {
  const win = getStreamWindow()
  if (win && win.webContents.isAudioMuted() === on) win.webContents.setAudioMuted(!on)
}

export function closeStreamWindow(): void {
  const win = streamWindow
  streamWindow = null
  if (win && !win.isDestroyed()) win.destroy()
}

/* ------------------------------------------------------ projection window */

let quitting = false

/** How long after its page loads a window that has drawn nothing is shown anyway. */
const SHOW_UNDRAWN_MS = 1000

/**
 * Runs `reveal` once: when the window has drawn its first frame, or a moment
 * after its page has loaded if no frame comes. Windows does not always draw a
 * window made hidden, so 'ready-to-show' alone may never fire: on 21 Oct two
 * launches in three on a Ryzen laptop left the desk running with no window,
 * which drew at once when shown.
 */
function revealWhenReady(win: BrowserWindow, label: string, reveal: () => void): void {
  let shown = false
  const once = (): void => {
    if (shown || win.isDestroyed()) return
    shown = true
    reveal()
  }
  win.once('ready-to-show', once)
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (shown || win.isDestroyed()) return
      log.warn(`windows: ${label} drew nothing after loading; shown anyway`)
      once()
    }, SHOW_UNDRAWN_MS)
  })
}

/**
 * Brings back a screen whose page died.
 *
 * An output is the one window nobody at the desk is looking at: when its page
 * ran out of memory or was killed it stayed a blank (or sad-face) rectangle on
 * the projector until the operator turned the screen off and on. It is loaded
 * again, and paints what is on air from the program as any new window does. One
 * that dies again and again is left alone rather than flickering for the whole
 * service.
 */
function reviveOnCrash(win: BrowserWindow, label: string): void {
  const crashes: number[] = []
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`windows: ${label} gone (${details.reason})`)
    if (details.reason === 'clean-exit' || quitting || win.isDestroyed()) return
    const now = Date.now()
    while (crashes.length > 0 && now - crashes[0] > 60_000) crashes.shift()
    crashes.push(now)
    if (crashes.length > 3) {
      log.error(`windows: ${label} keeps dying; it is left as it is`)
      return
    }
    setTimeout(() => {
      if (win.isDestroyed() || quitting) return
      try {
        win.webContents.reload()
      } catch (err) {
        log.warn(`windows: ${label} could not be loaded again`, err)
      }
    }, 400)
  })
}

/** Where on a monitor an output that uses `part` of it goes, in the system's units. */
const partBounds = (display: Electron.Display, part: ScreenTarget | null): Electron.Rectangle => {
  const { x, y, width, height } = display.bounds
  if (!part) return { x, y, width, height }
  const size = pixelSize(display)
  const rect = targetRect(part, size)
  const across = width / size.width
  const down = height / size.height
  const left = Math.round(rect.x * across)
  const top = Math.round(rect.y * down)
  return {
    x: x + left,
    y: y + top,
    width: Math.max(1, Math.round((rect.x + rect.w) * across) - left),
    height: Math.max(1, Math.round((rect.y + rect.h) * down) - top)
  }
}

export function createProjectionWindow(
  outputId: string,
  displayId: number | null,
  windowed = false,
  name?: string,
  /** The part of its monitor it uses, and a placeholder's size (Output.target, Output.size). */
  { target = null, size }: { target?: ScreenTarget | null; size?: SlideCanvas } = {}
): BrowserWindow {
  /*
   * `windowed` opens a framed window the operator can drag — a rehearsal on
   * one screen, or a second monitor they have not set up yet. Otherwise the
   * output takes a whole display: the one it names, or the primary when it
   * names none.
   */
  const display =
    displayId === null
      ? screen.getPrimaryDisplay()
      : (screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay())
  if (displayId !== null && display.id !== displayId) {
    log.warn(`windows: display ${displayId} is gone; using the primary display instead`)
  }

  closeProjectionWindow(outputId)

  const isMac = process.platform === 'darwin'
  const { x, y, width, height } = display.bounds
  // A windowed output is inset and small enough to move; a display-bound one
  // takes the whole screen.
  /*
   * Cascade windowed outputs so each is visibly its own.
   *
   * Every one used to open at the same inset from the primary display, so a
   * second and third landed exactly on top of the first: the operator saw one
   * window and concluded the others had failed to open. The step wraps before
   * it can walk a window off the screen.
   */
  const step = 36
  const offset = (projectionWindows.size % 6) * step
  // Its own shape, as large as a window that leaves the desk in reach can be, and never larger than its pixels.
  const shape = sizeOf({ size })
  const fit = Math.min(1, Math.min(1280, width - 160 - offset) / shape.width, Math.min(720, height - 160 - offset) / shape.height)
  const part = windowed ? null : target
  const bounds = windowed
    ? {
        x: x + 80 + offset,
        y: y + 80 + offset,
        width: Math.max(160, Math.round(shape.width * fit)),
        height: Math.max(90, Math.round(shape.height * fit))
      }
    : partBounds(display, part)
  const win = new BrowserWindow({
    ...bounds,
    // The picture's shape is the window's inside, under its title bar.
    useContentSize: windowed,
    frame: windowed,
    show: false,
    // A movable output shows in the taskbar and Alt-Tab (skipTaskbar below); its
    // name is what tells two of them apart there. A display-bound one is hidden
    // from both, so its title is never seen, but still names the screen for
    // anything that reads window titles (automation, a screen reader).
    title: name ? `AutoSermon — ${name}` : tr('AutoSermon Output'),
    ...windowIcon(),
    backgroundColor: '#000000',
    skipTaskbar: !windowed,
    resizable: windowed,
    movable: windowed,
    minimizable: windowed,
    maximizable: windowed,
    fullscreenable: true,
    hasShadow: false,
    roundedCorners: false,
    // A Mac keeps a window below the menu bar unless it may be larger than the screen: a display-bound output covers it.
    ...(isMac && !windowed ? { enableLargerThanScreen: true } : {}),
    webPreferences: {
      preload: preloadPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  })

  // 'screen-saver' keeps a projector above full-screen apps and other
  // overlays. A windowed output is the operator's to arrange, so it is left
  // alone — pinning it above everything would make their own machine unusable.
  if (!windowed) {
    win.setAlwaysOnTop(true, 'screen-saver')
    // skipTransformProcessType: otherwise a Mac hides the Dock icon and every window for a moment each time.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  }
  win.setMenuBarVisibility(false)
  // It was sized with a menu bar it does not have, and that height went to the picture: a 16:9 one had bars above and below.
  if (windowed) win.setContentSize(bounds.width, bounds.height)

  // projection.html's own <title> would otherwise overwrite the output's name
  // the moment the page finishes loading, the way a browser tab's title follows
  // the page it shows.
  win.on('page-title-updated', (e) => e.preventDefault())

  revealWhenReady(win, `output ${outputId}`, () => {
    if (!windowed) {
      win.setBounds(partBounds(display, part))
      /*
       * Native full screen on macOS moves the window into its own Space, which
       * breaks always-on-top. Simple full screen stayed put, but it sets the
       * whole app's presentation options: while AutoSermon was in front the
       * Dock and the menu bar hid on every screen, as if set to hide
       * themselves, on a Mac where they were not (12 Oct). The window is
       * already the display's size, above everything and on every Space,
       * which is all full screen was for there. One on a part of a monitor
       * is that part's size, above everything, and leaves the rest alone.
       */
      if (!isMac && !part) win.setFullScreen(true)
    }
    win.showInactive()
  })
  win.on('closed', () => {
    if (projectionWindows.get(outputId) === win) {
      projectionWindows.delete(outputId)
      outputDisplays.delete(outputId)
      outputParts.delete(outputId)
    }
  })
  reviveOnCrash(win, `output ${outputId}`)

  hardenNavigation(win)
  loadPage(win, 'projection', outputId)

  projectionWindows.set(outputId, win)
  // A movable window belongs to no monitor, whatever monitor it was opened on:
  // unplugging that one must not close it, nor drag it back when it is moved.
  outputDisplays.set(outputId, windowed ? null : displayId)
  outputParts.set(outputId, part)
  return win
}

export function getProjectionWindow(outputId?: string): BrowserWindow | null {
  // Without an id, answer with any live output — the LAN pages and the
  // snapshot capture only need "a screen the audience is looking at".
  const win = outputId ? projectionWindows.get(outputId) : [...projectionWindows.values()][0]
  return win && !win.isDestroyed() ? win : null
}

/** Every live output window, for broadcasting state to all of them. */
export function projectionWindowList(): BrowserWindow[] {
  return [...projectionWindows.values()].filter((w) => !w.isDestroyed())
}

export function projectionOutputIds(): string[] {
  return [...projectionWindows.keys()]
}

/** Closes one output, or every one of them when given no id. */
export function closeProjectionWindow(outputId?: string): void {
  const entries = outputId
    ? ([[outputId, projectionWindows.get(outputId)]] as Array<[string, BrowserWindow | undefined]>)
    : [...projectionWindows.entries()]

  for (const [id, win] of entries) {
    projectionWindows.delete(id)
    outputDisplays.delete(id)
    outputParts.delete(id)
    if (!win || win.isDestroyed()) continue
    try {
      win.setAlwaysOnTop(false)
      if (process.platform === 'darwin' && win.isSimpleFullScreen()) win.setSimpleFullScreen(false)
      win.destroy()
    } catch (err) {
      log.warn(`windows: output ${id} did not close cleanly`, err)
    }
  }
}

/* ---------------------------------------------------------------- displays */

/** A monitor's picture, in pixels. */
const pixelSize = (d: Electron.Display): SlideCanvas => ({
  width: pixelsOf(d.bounds.width, d.scaleFactor),
  height: pixelsOf(d.bounds.height, d.scaleFactor)
})

export function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id
  const main = getMainWindow()
  let operatorId: number | null = null
  try {
    if (main && !main.isDestroyed()) operatorId = screen.getDisplayMatching(main.getBounds()).id
  } catch {
    // No window yet, or one being torn down: nothing is marked.
  }
  return screen.getAllDisplays().map((d, index) => ({
    id: d.id,
    label: d.label && d.label.trim() ? d.label.trim() : tr('Display {number}', { number: index + 1 }),
    bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
    size: pixelSize(d),
    primary: d.id === primaryId,
    scaleFactor: d.scaleFactor,
    operator: d.id === operatorId
  }))
}

/* ----------------------------------------------------------------- identify */

/** What Identify shows on one monitor. */
export interface IdentifyCard {
  displayId: number
  number: number
  color: string
  /** The screen it is: its output's name, or that nothing uses it. */
  title: string
  /** Display 2 · 1920×1080. */
  sub: string
}

let identifyWindows: BrowserWindow[] = []
let identifyTimer: ReturnType<typeof setTimeout> | null = null

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The page Identify puts on a monitor: the mark, its number in its colour, and its name. */
const identifyPage = (card: IdentifyCard): string => `<!doctype html><html lang="${pageLanguage()}"><head><meta charset="utf-8"><title>${escapeHtml(tr('Identify'))}</title>
<style>
html,body{margin:0;height:100%;background:#0b0b0d;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2.5vh;box-sizing:border-box;border:1.2vh solid ${card.color}}
.mark{width:12vh;height:12vh;color:#fff;opacity:.9}
.num{font-size:34vh;font-weight:800;line-height:1;color:${card.color}}
.title{font-size:6vh;font-weight:600;max-width:90vw;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sub{font-size:3vh;color:#a1a1aa}
.name{position:absolute;top:3vh;left:3.5vh;display:flex;align-items:center;gap:1.5vh;font-size:3vh;font-weight:600;letter-spacing:.02em}
.name svg{width:4vh;height:4vh}
</style></head><body>
<div class="name">${MARK}AutoSermon</div>
<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="8" d="M10 56 32 9l22 47"/><path stroke-width="4" d="M18 42h4l3-6 4 10 4-14 4 12 3-4h6"/></g></svg>
<div class="num">${card.number}</div>
<div class="title">${escapeHtml(card.title)}</div>
<div class="sub">${escapeHtml(card.sub)}</div>
</body></html>`

const MARK =
  '<svg viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="8" d="M10 56 32 9l22 47"/><path stroke-width="4" d="M18 42h4l3-6 4 10 4-14 4 12 3-4h6"/></g></svg>'

/** Closes whatever Identify has up. */
export function closeIdentify(): void {
  if (identifyTimer) clearTimeout(identifyTimer)
  identifyTimer = null
  for (const win of identifyWindows) if (!win.isDestroyed()) win.destroy()
  identifyWindows = []
}

/**
 * Puts each monitor's number, colour and name on the monitor itself for a few
 * seconds, as ProPresenter's Identify does, so a church can tell which
 * connection is which wall (12 Oct). Over everything, outputs included; it
 * takes nothing down and goes by itself.
 */
export function identifyDisplays(cards: IdentifyCard[], ms = 5000): number {
  closeIdentify()
  const isMac = process.platform === 'darwin'
  const all = screen.getAllDisplays()
  for (const card of cards) {
    const display = all.find((d) => d.id === card.displayId)
    if (!display) continue
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      show: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      backgroundColor: '#0b0b0d',
      title: tr('Identify {number}', { number: card.number }),
      ...(isMac ? { enableLargerThanScreen: true } : {}),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, spellcheck: false }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    revealWhenReady(win, `identify ${card.number}`, () => {
      win.setBounds(display.bounds)
      win.showInactive()
    })
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(identifyPage(card))}`).catch((err) => log.warn('windows: identify page did not load', err))
    identifyWindows.push(win)
  }
  identifyTimer = setTimeout(closeIdentify, ms)
  return identifyWindows.length
}

/* ------------------------------------------------------------------ asset:// */

/**
 * Must run before `app.whenReady()`. Marks `asset://` as a standard, secure,
 * fetchable, streamable scheme so `<img>`, `<video>` and `fetch` all work.
 */
export function registerAssetSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ASSET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
        bypassCSP: false
      }
    }
  ])
}

/** Build an asset:// URL for a path relative to one of the allowed roots. */
export function assetUrl(root: AssetRoot, relativePath: string): string {
  const parts = relativePath
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(encodeURIComponent)
  return `${ASSET_SCHEME}://${root}/${parts.join('/')}`
}

function isAssetRoot(value: string): value is AssetRoot {
  return (ASSET_ROOTS as ReadonlyArray<string>).includes(value)
}

/**
 * Resolve an asset URL to an absolute path, or null when it escapes its root.
 * Accepts both `asset://media/x.jpg` and `asset:///media/x.jpg`.
 */
function resolveAssetPath(rawUrl: string, roots: Record<AssetRoot, string>): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }

  const segments = [parsed.hostname, ...parsed.pathname.split('/')]
    .map((segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })
    .filter((segment) => segment.length > 0)

  const rootKey = segments.shift()
  if (!rootKey || !isAssetRoot(rootKey) || segments.length === 0) return null
  // Reject traversal up front, then verify containment after resolve() too.
  if (segments.some((segment) => segment === '.' || segment === '..')) return null

  const rootDir = resolve(roots[rootKey])
  const full = resolve(rootDir, ...segments)
  if (full !== rootDir && !full.startsWith(rootDir + sep)) return null
  return full
}

interface ByteRange {
  start: number
  end: number
}

/** `null` = whole file, `'invalid'` = respond 416. */
function parseRange(header: string | null, size: number): ByteRange | null | 'invalid' {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'invalid'
  const rawStart = match[1]
  const rawEnd = match[2]
  if (rawStart === '' && rawEnd === '') return 'invalid'

  let start: number
  let end: number
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Number(rawEnd)
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'invalid'
  if (start > end || start >= size) return 'invalid'
  return { start, end: Math.min(end, size - 1) }
}

function mimeFor(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
}

/** What is read from the file for each piece the page asks for. */
const CHUNK = 512 * 1024

/**
 * Bytes `start` to `end` of a file, read as the page asks for them.
 *
 * Each pull reads one piece, and nothing more is read until the page has
 * taken it, so a 4K video's player is fed at the pace it plays; a cancelled
 * request (a player seeking, or gone) closes the file. This replaced a Node
 * stream bridged with Readable.toWeb, under which a player could be left
 * waiting on a request that had stopped delivering: a 590 MB, 50 Mbit/s 4K
 * clip on the media layer froze on two screens within half a minute, with
 * the player still waiting for data.
 */
function fileBody(file: string, start: number, end: number): ReadableStream<Uint8Array> {
  let handle: Awaited<ReturnType<typeof open>> | null = null
  let at = start
  const finish = async (): Promise<void> => {
    const h = handle
    handle = null
    await h?.close().catch(() => undefined)
  }
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          handle ??= await open(file, 'r')
          const want = Math.min(CHUNK, end + 1 - at)
          if (want <= 0) {
            await finish()
            controller.close()
            return
          }
          const buffer = new Uint8Array(want)
          const { bytesRead } = await handle.read(buffer, 0, want, at)
          if (bytesRead === 0) {
            await finish()
            controller.close()
            return
          }
          at += bytesRead
          controller.enqueue(bytesRead === want ? buffer : buffer.subarray(0, bytesRead))
        } catch (err) {
          await finish()
          controller.error(err)
        }
      },
      async cancel() {
        await finish()
      }
    },
    // One piece read ahead of the page, no more.
    { highWaterMark: 1 }
  )
}

function installAssetProtocol(paths: AppPaths): void {
  const roots: Record<AssetRoot, string> = {
    media: resolve(paths.media),
    recordings: resolve(paths.recordings)
  }

  protocol.handle(ASSET_SCHEME, async (request): Promise<Response> => {
    const file = resolveAssetPath(request.url, roots)
    if (!file) {
      log.warn(`asset: refused "${request.url}" — outside the media and recordings folders`)
      return new Response('Forbidden', { status: 403 })
    }

    try {
      const info = await stat(file)
      if (!info.isFile()) return new Response('Not found', { status: 404 })

      const range = parseRange(request.headers.get('range'), info.size)
      if (range === 'invalid') {
        return new Response('Range not satisfiable', {
          status: 416,
          headers: { 'Content-Range': `bytes */${info.size}` }
        })
      }

      const start = range ? range.start : 0
      const end = range ? range.end : Math.max(0, info.size - 1)
      const length = info.size === 0 ? 0 : end - start + 1

      const headers: Record<string, string> = {
        'Content-Type': mimeFor(file),
        'Content-Length': String(length),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
        // The stream window mixes the sound of the app's own media: the browser hands it over only with this.
        'Access-Control-Allow-Origin': '*'
      }
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`

      if (request.method === 'HEAD' || length === 0) {
        return new Response(null, { status: range ? 206 : 200, headers })
      }

      return new Response(fileBody(file, start, end), { status: range ? 206 : 200, headers })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      if (code !== 'ENOENT') log.error(`asset: could not serve "${file}"`, err)
      return new Response('Not found', { status: 404 })
    }
  })

  log.info(`asset: serving ${roots.media} and ${roots.recordings}`)
}

/* -------------------------------------------------------------------- wiring */

export interface WindowsDeps {
  paths: AppPaths
  emit: (event: MainEvent) => void
}

/** Install the asset protocol and start watching the display topology. */
export function initWindows(deps: WindowsDeps): void {
  installAssetProtocol(deps.paths)
  if (displaysWired) return
  displaysWired = true

  // So a screen whose page dies mid-shutdown is not "revived" into a quit app.
  app.on('before-quit', () => {
    quitting = true
  })

  const notify = (): void => {
    const displays = listDisplays()

    /*
     * Keep every output honest when monitors come and go.
     *
     * A window whose display has been unplugged is closed rather than left
     * stranded on a screen nobody can see; the rest follow their own display's
     * new bounds. Windowed outputs have no display of their own and are the
     * operator's to place, so they are left alone.
     */
    for (const [outputId, win] of projectionWindows) {
      if (win.isDestroyed()) {
        projectionWindows.delete(outputId)
        continue
      }
      const onDisplay = displayHolding(win.getBounds(), displays)
      const owned = outputDisplays.get(outputId)
      if (owned === undefined || owned === null) continue
      const target = displays.find((d) => d.id === owned)
      if (!target) {
        log.warn(`windows: display for output ${outputId} disappeared; closing it`)
        closeProjectionWindow(outputId)
      } else if (!onDisplay || onDisplay.id !== target.id || outputParts.get(outputId)) {
        const display = screen.getAllDisplays().find((d) => d.id === target.id)
        if (display) win.setBounds(partBounds(display, outputParts.get(outputId) ?? null))
      }
    }

    deps.emit({ type: 'displays:changed', displays })
  }

  screen.on('display-added', notify)
  screen.on('display-removed', notify)
  screen.on('display-metrics-changed', notify)
}
