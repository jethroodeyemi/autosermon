/**
 * Windows, displays, and the `asset://` protocol.
 *
 * The renderer runs under a strict CSP with no `file:` access, so imported
 * media and recordings are served through a privileged custom scheme that is
 * jailed to two directories and supports byte ranges (video scrubbing).
 */
import { BrowserWindow, protocol, screen, shell } from 'electron'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type { DisplayInfo, MainEvent } from '../shared/types'
import type { AppPaths } from './context'
import { log } from './log'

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

type DisplaysListener = (displays: DisplayInfo[]) => void

let mainWindow: BrowserWindow | null = null
let projectionWindow: BrowserWindow | null = null
let projectionDisplayId: number | null = null
let displaysWired = false
const displayListeners = new Set<DisplaysListener>()

/* ------------------------------------------------------------- plumbing */

function preloadPath(): string {
  // electron-vite emits an ESM preload as .mjs when package.json is a module.
  const esm = join(HERE, '../preload/index.mjs')
  return existsSync(esm) ? esm : join(HERE, '../preload/index.js')
}

function loadPage(win: BrowserWindow, page: 'index' | 'projection'): void {
  const devServer = process.env.ELECTRON_RENDERER_URL
  const promise = devServer
    ? win.loadURL(page === 'index' ? devServer : `${devServer.replace(/\/$/, '')}/projection.html`)
    : win.loadFile(join(HERE, `../renderer/${page}.html`))
  promise.catch((err) => log.error(`windows: failed to load ${page}`, err))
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

export function createMainWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    return mainWindow
  }

  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 700,
    backgroundColor: '#000000',
    show: false,
    title: 'AutoSermon',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 18 } } : {}),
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

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`windows: renderer gone (${details.reason})`)
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  hardenNavigation(win)
  loadPage(win, 'index')

  mainWindow = win
  return win
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
}

/* ------------------------------------------------------ projection window */

export function createProjectionWindow(displayId: number): BrowserWindow {
  const display = screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay()
  if (display.id !== displayId) {
    log.warn(`windows: display ${displayId} is gone; using the primary display instead`)
  }

  closeProjectionWindow()

  const isMac = process.platform === 'darwin'
  const { x, y, width, height } = display.bounds
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    show: false,
    title: 'AutoSermon Output',
    backgroundColor: '#000000',
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: true,
    hasShadow: false,
    roundedCorners: false,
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

  // 'screen-saver' keeps the output above full-screen apps and other overlays.
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setMenuBarVisibility(false)

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return
    win.setBounds(display.bounds)
    // Native full screen on macOS moves the window into its own Space, which
    // breaks always-on-top; the simple variant stays put.
    if (isMac) win.setSimpleFullScreen(true)
    else win.setFullScreen(true)
    win.showInactive()
  })
  win.on('closed', () => {
    if (projectionWindow === win) {
      projectionWindow = null
      projectionDisplayId = null
    }
  })

  hardenNavigation(win)
  loadPage(win, 'projection')

  projectionWindow = win
  projectionDisplayId = display.id
  return win
}

export function getProjectionWindow(): BrowserWindow | null {
  return projectionWindow && !projectionWindow.isDestroyed() ? projectionWindow : null
}

export function closeProjectionWindow(): void {
  const win = projectionWindow
  projectionWindow = null
  projectionDisplayId = null
  if (!win || win.isDestroyed()) return
  try {
    win.setAlwaysOnTop(false)
    if (process.platform === 'darwin' && win.isSimpleFullScreen()) win.setSimpleFullScreen(false)
    win.destroy()
  } catch (err) {
    log.warn('windows: projection window did not close cleanly', err)
  }
}

/* ---------------------------------------------------------------- displays */

export function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, index) => ({
    id: d.id,
    label: d.label && d.label.trim() ? d.label.trim() : `Display ${index + 1}`,
    bounds: { x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
    primary: d.id === primaryId,
    scaleFactor: d.scaleFactor
  }))
}

/** Subscribe to display topology changes; returns an unsubscribe function. */
export function onDisplaysChanged(listener: DisplaysListener): () => void {
  displayListeners.add(listener)
  return () => {
    displayListeners.delete(listener)
  }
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
        'Cache-Control': 'no-cache'
      }
      if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`

      if (request.method === 'HEAD' || length === 0) {
        return new Response(null, { status: range ? 206 : 200, headers })
      }

      const stream = createReadStream(file, { start, end })
      const body = Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>
      return new Response(body, { status: range ? 206 : 200, headers })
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

  const notify = (): void => {
    const displays = listDisplays()

    // Keep the audience window honest when monitors come and go.
    if (projectionDisplayId !== null) {
      const target = displays.find((d) => d.id === projectionDisplayId)
      if (!target) {
        log.warn('windows: output display disappeared; closing the projection window')
        closeProjectionWindow()
      } else {
        const win = getProjectionWindow()
        if (win) win.setBounds(target.bounds)
      }
    }

    deps.emit({ type: 'displays:changed', displays })
    for (const listener of displayListeners) {
      try {
        listener(displays)
      } catch (err) {
        log.error('windows: a displays:changed listener threw', err)
      }
    }
  }

  screen.on('display-added', notify)
  screen.on('display-removed', notify)
  screen.on('display-metrics-changed', notify)
}
