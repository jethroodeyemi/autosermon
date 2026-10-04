/**
 * Application-level plumbing: identity, shell integration, window chrome
 * controls for the custom title bar, clipboard, and auto-updates.
 *
 * electron-updater is loaded lazily and only in packaged builds — in dev there
 * is no `app-update.yml`, so a check would only ever produce a confusing error.
 */
import { app, BrowserWindow, clipboard, Notification, shell } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { UpdateStatus } from '../../shared/types'
import { initCloseGuard, setUnsavedWork } from '../closeGuard'
import type { ServiceContext, ServiceModule } from '../context'
import { log } from '../log'
import { explorerPath } from '../paths'
import { appMenuModel, runAppMenuItem } from '../menu'
import { appVersion } from '../version'
import { notesOf } from './update-notes'
import { reopenAfterInstall, reopenAfterMacUpdate } from './reopen'

const ALLOWED_EXTERNAL = new Set(['http:', 'https:', 'mailto:'])

/** electron-updater channel names for our release tracks. */
const CHANNELS: Record<string, string> = { main: 'latest', beta: 'beta', nightly: 'alpha' }

/** The slice of electron-updater's AppUpdater this service actually uses. */
interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  channel: string | null
  allowDowngrade: boolean
  logger: unknown
  on: (event: string, listener: (...args: unknown[]) => void) => unknown
  checkForUpdates: () => Promise<unknown>
  downloadUpdate: () => Promise<unknown>
  quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void
}

let ctxRef: ServiceContext | null = null
let updater: UpdaterLike | null = null
let updaterFailed = false
let status: UpdateStatus = { state: 'idle' }
/** The release on offer, carried through every state after it is found so the dialog never loses it. */
let release: Pick<UpdateStatus, 'version' | 'notes' | 'releaseDate' | 'download'> = {}
/** Set when this install cannot replace itself: where its new version is downloaded instead. */
let manualDownload: string | null = null

/** A Mac's new version when it cannot install one itself: the disk image for its chip. */
const MAC_DOWNLOAD = `https://autosermon.app/api/v1/releases/latest?platform=macos&arch=${process.arch}`

/**
 * Whether this install can put a new version in place of itself.
 *
 * Windows and Linux can. A Mac installs through Squirrel, which refuses any
 * update not signed with an Apple Developer ID, so an unsigned build would
 * download the whole update and then fail at the button. codesign, on every
 * Mac, names the signing authority of the running bundle.
 */
function selfInstalls(): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(true)
  const bundle = join(app.getPath('exe'), '..', '..', '..')
  return new Promise((done) => {
    execFile('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], { timeout: 10_000 }, (err, _out, details) => {
      const signed = !err && /Authority=Developer ID Application/.test(String(details))
      log.info(`update: ${bundle} is ${signed ? 'signed with a Developer ID' : 'not signed with a Developer ID; updates are downloaded'}`)
      done(signed)
    })
  })
}
/** Where the downloaded installer is, so the app can reopen itself once it has run. */
let downloadedFile: string | null = null

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** What the operator reads when the updater fails; the updater's own error goes to the log. */
const CHECK_FAILED = 'Could not check for updates. Check the internet connection.'
const DOWNLOAD_FAILED = 'Could not download the update. Check the internet connection.'

/* ---------------------------------------------------------------- updates */

/** The channel setting the updater was last pointed at. */
let appliedChannel: string | null = null
let unsubscribeChannel: (() => void) | null = null

/**
 * Points the updater at a release track, as a fresh start would.
 *
 * electron-updater cannot un-set a channel once set, and setting one turns on
 * allowDowngrade. So Main is spelled out as "latest" with downgrades off,
 * which is what an updater that was never given a channel does.
 */
function applyChannel(instance: UpdaterLike, setting: string): string {
  const channel = CHANNELS[setting] ?? 'latest'
  if (channel === 'latest') {
    if (instance.channel !== null) {
      instance.channel = 'latest'
      instance.allowDowngrade = false
    }
  } else {
    instance.channel = channel
  }
  return setting
}

/**
 * A new channel takes effect at once, and is checked.
 *
 * It was read only when the updater loaded, so choosing Beta did nothing until
 * the next launch. A download already under way is left to finish.
 */
async function switchChannel(ctx: ServiceContext, setting: string): Promise<void> {
  if (!app.isPackaged || FROM_STORE) {
    // Nothing to point anywhere; say why rather than leave the page blank.
    setStatus({ state: 'idle', message: FROM_STORE ? STORE_UPDATES : 'Updates are disabled in development builds.' })
    return
  }
  const instance = await loadUpdater(ctx)
  if (!instance) return
  applyChannel(instance, setting)
  log.info(`update: channel is now ${setting}`)
  if (status.state === 'downloading') return
  release = {}
  downloadedFile = null
  setStatus({ state: 'checking' })
  try {
    await instance.checkForUpdates()
  } catch (err) {
    log.error('update: check on the new channel failed', err)
    setStatus({ state: 'error', message: CHECK_FAILED })
  }
}

/**
 * A download that failed, still naming the release it was for.
 *
 * Without the version and notes the header had nothing to show and the dialog
 * no way to say what Try again would fetch: a failed download left no way back
 * to the update until the next check found it again.
 */
function downloadFailed(): UpdateStatus {
  return { state: 'error', ...release, message: DOWNLOAD_FAILED }
}

function setStatus(next: UpdateStatus): void {
  status = next
  ctxRef?.emit({ type: 'update:status', status: next })
}

function isUpdaterLike(value: unknown): value is UpdaterLike {
  return (
    isRecord(value) &&
    typeof value.checkForUpdates === 'function' &&
    typeof value.downloadUpdate === 'function' &&
    typeof value.quitAndInstall === 'function' &&
    typeof value.on === 'function'
  )
}

/**
 * electron-updater is CommonJS and exposes `autoUpdater` as a lazy getter, so
 * Node's ESM interop only surfaces it under `default`. The getter constructs a
 * platform updater on first read and can throw, hence the try/catch.
 */
function pickAutoUpdater(mod: unknown): UpdaterLike | null {
  const candidates: unknown[] = [mod]
  if (isRecord(mod)) candidates.push(mod.default)
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue
    let value: unknown
    try {
      value = candidate.autoUpdater
    } catch (err) {
      log.error('update: reading autoUpdater threw', err)
      continue
    }
    if (isUpdaterLike(value)) return value
  }
  return null
}

function versionOf(info: unknown): string | undefined {
  if (isRecord(info) && typeof info.version === 'string') return info.version
  return undefined
}

function releaseOf(info: unknown): typeof release {
  const found: typeof release = {}
  const version = versionOf(info)
  if (version) found.version = version
  const notes = notesOf(info)
  if (notes) found.notes = notes
  if (isRecord(info) && typeof info.releaseDate === 'string') found.releaseDate = info.releaseDate
  return found
}

function percentOf(progress: unknown): number | undefined {
  if (isRecord(progress) && typeof progress.percent === 'number') {
    return Math.max(0, Math.min(100, Math.round(progress.percent)))
  }
  return undefined
}

async function loadUpdater(ctx: ServiceContext): Promise<UpdaterLike | null> {
  if (updater) return updater
  if (updaterFailed) return null

  try {
    const mod: unknown = await import('electron-updater')
    const instance = pickAutoUpdater(mod)
    if (!instance) {
      updaterFailed = true
      log.error('update: electron-updater did not expose an autoUpdater')
      return null
    }

    // Deliberate downloads only: a 200 MB fetch that starts by itself mid-service
    // is exactly what a church on a metered link does not want.
    instance.autoDownload = false
    const installs = await selfInstalls()
    instance.autoInstallOnAppQuit = installs
    manualDownload = installs ? null : MAC_DOWNLOAD
    instance.logger = {
      info: (message: unknown) => log.info('update:', message),
      warn: (message: unknown) => log.warn('update:', message),
      error: (message: unknown) => log.error('update:', message),
      debug: (message: unknown) => log.debug('update:', message)
    }

    appliedChannel = applyChannel(instance, ctx.settings().version_channel)

    instance.on('checking-for-update', () => setStatus({ state: 'checking' }))
    instance.on('update-available', (info: unknown) => {
      release = releaseOf(info)
      if (manualDownload) release.download = manualDownload
      setStatus({ state: 'available', ...release })
    })
    instance.on('update-not-available', () => {
      release = {}
      setStatus({ state: 'idle', message: 'AutoSermon is up to date.' })
    })
    instance.on('download-progress', (progress: unknown) => {
      setStatus({ state: 'downloading', ...release, percent: percentOf(progress) })
    })
    instance.on('update-downloaded', (info: unknown) => {
      release = { ...release, ...releaseOf(info) }
      if (isRecord(info) && typeof info.downloadedFile === 'string') downloadedFile = info.downloadedFile
      setStatus({ state: 'ready', ...release })
      ctx.toast('success', `AutoSermon ${release.version ?? 'update'} is ready to install.`)
    })
    instance.on('error', (err: unknown) => {
      log.error('update: updater error', err)
      setStatus(status.state === 'downloading' ? downloadFailed() : { state: 'error', message: CHECK_FAILED })
    })

    updater = instance
    return updater
  } catch (err) {
    updaterFailed = true
    log.error('update: electron-updater failed to load', err)
    return null
  }
}

/** A copy from the Microsoft Store, which Windows keeps up to date; it must not replace itself. */
const FROM_STORE = process.windowsStore === true
const STORE_UPDATES = 'Updates are installed by the Microsoft Store.'

/** Returns the updater, or null after explaining to the user why it is absent. */
async function requireUpdater(ctx: ServiceContext): Promise<UpdaterLike | null> {
  if (FROM_STORE) {
    setStatus({ state: 'idle', message: STORE_UPDATES })
    return null
  }
  if (!app.isPackaged) {
    setStatus({ state: 'idle', message: 'Updates are disabled in development builds.' })
    ctx.toast('info', 'Updates are disabled in development builds.')
    return null
  }
  const instance = await loadUpdater(ctx)
  if (!instance) {
    setStatus({ state: 'error', message: 'Updates are not available for this installation.' })
    ctx.toast('error', 'Updates are not available for this installation.')
  }
  return instance
}

/* ---------------------------------------------------------------- windows */

/** Chrome buttons always drive the operator window, never the audience one. */
function chromeTarget(ctx: ServiceContext): BrowserWindow | null {
  const main = ctx.mainWindow()
  if (main && !main.isDestroyed()) return main
  const focused = BrowserWindow.getFocusedWindow()
  return focused && !focused.isDestroyed() ? focused : null
}

/* ------------------------------------------------------------------ paths */

function shellPaths(): Record<string, string> {
  const names = ['userData', 'home', 'temp', 'desktop', 'documents', 'downloads', 'videos', 'music', 'exe'] as const
  const out: Record<string, string> = {}
  for (const name of names) {
    try {
      out[name] = app.getPath(name)
    } catch {
      // Not every location exists on every platform; skip the ones that don't.
    }
  }
  return out
}

/* ----------------------------------------------------------------- module */

const mod: ServiceModule = {
  name: 'app',

  register(ctx) {
    ctxRef = ctx

    appliedChannel = ctx.settings().version_channel
    unsubscribeChannel = ctx.onSettingsChanged((next) => {
      if (next.version_channel === appliedChannel) return
      appliedChannel = next.version_channel
      void switchChannel(ctx, next.version_channel)
    })

    /* ----- identity ----- */

    ctx.handle('app:info', async () => ({
      version: appVersion(),
      platform: process.platform,
      arch: process.arch,
      store: FROM_STORE,
      // Where the files really are, which for the Store copy is not where the app thinks (paths.ts).
      paths: Object.fromEntries(Object.entries({
        ...shellPaths(),
        root: ctx.paths.root,
        library: ctx.paths.library,
        media: ctx.paths.media,
        bibles: ctx.paths.bibles,
        transcripts: ctx.paths.transcripts,
        recordings: ctx.paths.recordings,
        trash: ctx.paths.trash,
        models: ctx.paths.models,
        logs: ctx.paths.logs,
        settingsFile: ctx.paths.settingsFile,
        logFile: join(ctx.paths.logs, 'main.log'),
        electron: process.versions.electron ?? '',
        node: process.versions.node ?? '',
        chrome: process.versions.chrome ?? ''
      }).map(([key, value]) => [key, explorerPath(value)]))
    }))

    /*
     * The application menu for the title bar that draws it on Windows and
     * Linux (TitleBar.tsx): read from the menu, and run through it.
     */
    ctx.handle('app:menu', async () => appMenuModel())
    ctx.handle('app:menuClick', async (path) => {
      runAppMenuItem(Array.isArray(path) ? path.map(Number) : [], ctx.mainWindow())
    })

    /* ----- lifecycle ----- */

    ctx.handle('app:quit', async () => {
      log.info('app: quit requested by the renderer')
      // Let the invoke reply reach the renderer before the window tears down.
      setImmediate(() => app.quit())
    })

    /*
     * Whether an editor holds edits not yet saved. While one does, closing the
     * window and Exit put the question to the renderer first (closeGuard.ts).
     */
    initCloseGuard((event) => ctx.emit(event))
    ctx.handle('app:setUnsaved', async (on) => {
      setUnsavedWork(on === true)
    })

    ctx.handle('app:relaunch', async () => {
      log.info('app: relaunch requested by the renderer')
      setImmediate(() => {
        app.relaunch()
        app.quit()
      })
    })

    /* ----- shell integration ----- */

    ctx.handle('app:openExternal', async (url) => {
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        throw new Error(`"${url}" is not a valid link.`)
      }
      if (!ALLOWED_EXTERNAL.has(parsed.protocol)) {
        ctx.toast('warn', 'That type of link cannot be opened.')
        throw new Error('That type of link cannot be opened.')
      }
      try {
        await shell.openExternal(parsed.toString())
      } catch (err) {
        log.error(`app: openExternal failed for ${url}`, err)
        ctx.toast('error', 'Could not open that link in your browser.')
        throw new Error('Could not open that link in your browser.')
      }
    })

    ctx.handle('app:showItemInFolder', async (target) => {
      if (!target || !existsSync(target)) {
        ctx.toast('warn', 'That file is no longer on disk.')
        throw new Error(`Nothing to reveal at "${target}"`)
      }
      shell.showItemInFolder(explorerPath(target))
    })

    ctx.handle('app:openPath', async (target) => {
      /*
       * Check the path exists first, exactly as showItemInFolder does.
       *
       * shell.openPath on a missing Windows path raises a modal the app cannot
       * dismiss, and the promise never settles — so a recording folder that has
       * been moved leaves the control spinning and the app unable to close.
       */
      if (!target || !existsSync(target)) {
        ctx.toast('warn', 'That location is no longer on disk.')
        throw new Error(`Nothing to open at "${target}"`)
      }
      const failure = await shell.openPath(explorerPath(target))
      if (failure) {
        log.error(`app: openPath failed for ${target}: ${failure}`)
        ctx.toast('error', `Could not open "${target}".`)
        throw new Error(failure)
      }
    })

    /* ----- updates ----- */

    ctx.handle('app:checkUpdates', async () => {
      const instance = await requireUpdater(ctx)
      if (!instance) return
      try {
        await instance.checkForUpdates()
      } catch (err) {
        log.error('update: check failed', err)
        setStatus({ state: 'error', message: CHECK_FAILED })
        ctx.toast('error', CHECK_FAILED)
      }
    })

    /** An install that cannot replace itself gets the new version from the site, in the browser. */
    const openDownload = async (): Promise<boolean> => {
      if (!release.download) return false
      log.info(`update: opening ${release.download} for the operator to install`)
      await shell.openExternal(release.download)
      return true
    }

    ctx.handle('app:downloadUpdate', async () => {
      const instance = await requireUpdater(ctx)
      if (!instance) return
      if (await openDownload()) return
      if (status.state === 'ready' || status.state === 'downloading') return
      try {
        setStatus({ state: 'downloading', ...release, percent: 0 })
        await instance.downloadUpdate()
      } catch (err) {
        log.error('update: download failed', err)
        setStatus(downloadFailed())
        ctx.toast('error', DOWNLOAD_FAILED)
      }
    })

    ctx.handle('app:installUpdate', async () => {
      // A second press while the first is closing the app would download and start the installer again.
      if (status.state === 'installing') return
      const instance = await requireUpdater(ctx)
      if (!instance) return
      if (await openDownload()) return
      if (status.state !== 'ready') {
        try {
          setStatus({ state: 'downloading', ...release, percent: status.percent ?? 0 })
          await instance.downloadUpdate()
        } catch (err) {
          log.error('update: download failed', err)
          setStatus(downloadFailed())
          ctx.toast('error', DOWNLOAD_FAILED)
          return
        }
      }
      log.info('update: installing and restarting')
      // Said at once: starting the watcher and the installer takes a few seconds before the app closes.
      setStatus({ state: 'installing', ...release })
      /*
       * Silently, then reopened. Run with its window, the Windows installer
       * came up as the full setup wizard — "Choose Installation Options",
       * Next, Cancel — and waited there for someone to click through it, with
       * the app already closed. Quit from a fresh tick so this invoke resolves
       * first.
       */
      setImmediate(() => {
        // The Windows installer does not reliably open the new version itself; see reopen.ts.
        if (downloadedFile) reopenAfterInstall(downloadedFile)
        if (process.platform === 'darwin') {
          /*
           * The app goes, and the Mac shows nothing until Squirrel has swapped
           * it and opened the new one; an operator took the pause for a failed
           * update. A notification says what is happening, and a watcher opens
           * the app if Squirrel's own reopen does not (reopen.ts).
           */
          try {
            if (Notification.isSupported()) {
              new Notification({ title: 'Updating AutoSermon', body: 'AutoSermon will restart when the update is installed.', silent: true }).show()
            }
          } catch (err) {
            log.warn('update: could not show the updating notice', err)
          }
          reopenAfterMacUpdate(join(app.getPath('exe'), '..', '..', '..'))
        }
        instance.quitAndInstall(true, true)
      })
    })

    /* ----- window chrome ----- */

    ctx.handle('window:minimize', async () => {
      chromeTarget(ctx)?.minimize()
    })

    ctx.handle('window:maximize', async () => {
      const win = chromeTarget(ctx)
      if (!win) return
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    })

    ctx.handle('window:close', async () => {
      chromeTarget(ctx)?.close()
    })

    ctx.handle('window:isMaximized', async () => chromeTarget(ctx)?.isMaximized() ?? false)

    // On a Mac the window's three buttons sit over the header in a window and are hidden in full screen.
    ctx.handle('window:isFullScreen', async () => chromeTarget(ctx)?.isFullScreen() ?? false)

    /* ----- clipboard ----- */

    ctx.handle('system:clipboardWrite', async (text) => {
      clipboard.writeText(typeof text === 'string' ? text : String(text))
    })

    ctx.handle('system:clipboardRead', async () => clipboard.readText())

    /* Keep the renderer's maximize affordance in sync with the OS. */
    const wireWindow = (win: BrowserWindow): void => {
      const push = (): void => ctx.emit({ type: 'menu:action', action: 'window:maximized-changed' })
      win.on('maximize', push)
      win.on('unmaximize', push)
      // And whether the Mac's window buttons are showing: the header makes room for them only then.
      const fullScreen = (): void => ctx.emit({ type: 'menu:action', action: 'window:fullscreen-changed' })
      win.on('enter-full-screen', fullScreen)
      win.on('leave-full-screen', fullScreen)
    }
    app.on('browser-window-created', (_event, win) => wireWindow(win))
    const existing = ctx.mainWindow()
    if (existing) wireWindow(existing)
  },

  async ready() {
    // A quiet check a few seconds after launch keeps operators current without
    // ever interrupting a service that is already under way.
    if (!app.isPackaged || FROM_STORE || !ctxRef) return
    const ctx = ctxRef
    const timer = setTimeout(() => {
      void (async () => {
        const instance = await loadUpdater(ctx)
        if (!instance) return
        try {
          await instance.checkForUpdates()
        } catch (err) {
          log.warn('update: background check failed', err)
        }
      })()
    }, 8000)
    timer.unref?.()
  },

  dispose() {
    unsubscribeChannel?.()
    unsubscribeChannel = null
    ctxRef = null
    updater = null
  }
}

export default mod
