/**
 * AutoSermon main-process entry point.
 *
 * Boot order matters: paths, then logging, then settings (every service reads
 * `ctx.settings()` during `register`), then the window, then the service
 * modules in dependency order, then the IPC router and the menu. The window
 * opens before the services so its page loads while they do; whatever it asks
 * for before they are all in waits for them (holdInvokes), so no request ever
 * meets a key that is not live yet.
 */
// First: everything below may say something as it loads.
import { setAppLanguage, spokenNow } from './i18n'
import './unmarked'
import { tr } from '../shared/i18n'
import { app, dialog, ipcMain, Menu } from 'electron'
import { IPC_INVOKE, type ApiKey } from '../shared/ipc'
import type { ServiceContext, ServiceModule } from './context'
import { createContext, installRouter, invokeHandler, missingKeys, scopeContext } from './ipc'
import { restoreAccess } from './app-store'
import { flushLog, flushLogSync, initLog, log } from './log'
import { buildMenu, disposeMenu } from './menu'
import { fileToOpen } from './openFile'
import { resolvePaths } from './paths'
import { settleStarterWords } from './starter-words'
import { kindForFile } from './services/formats'
import {
  closeProjectionWindow,
  createMainWindow,
  getMainWindow,
  setTitleBarTheme,
  getProjectionWindow,
  initWindows,
  registerAssetSchemePrivileges
} from './windows'

import settingsModule, { initSettings } from './services/settings'
import appModule from './services/app'
import accountModule from './services/account'
import libraryModule from './services/library'
import mediaModule from './services/media'
import proPresenterSyncModule from './services/propresenter-sync'
import stockModule from './services/stock'
import bibleModule from './services/bible'
import aiModule from './services/ai'
import programModule from './services/program'
import timerModule from './services/timer'
import timersModule from './services/timers'
import transcriptionModule from './services/transcription'
import directorModule from './services/director'
import recorderModule from './services/recorder'
import streamModule from './services/stream'
import framingModule from './services/framing'
import serverModule from './services/server'
import systemModule from './services/system'
import checkinModule from './services/checkin'
import errorReportModule from './services/error-report'
import { appVersion } from './version'

const APP_USER_MODEL_ID = 'com.autosermon.app'
/** A hung service must never keep the app on screen after a quit request. */
const DISPOSE_TIMEOUT_MS = 4000
/**
 * How long one service's ready() holds back the next. A slow one — a network
 * probe, a locked keychain — kept the phone remote and the web display from
 * starting until it was done; past this it finishes on its own.
 */
const READY_HOLD_MS = 500

/** Registration order is dependency order: later modules may use earlier ones. */
const MODULES: ServiceModule[] = [
  settingsModule,
  appModule,
  accountModule,
  libraryModule,
  mediaModule,
  // After both: it writes everything it imports through them.
  proPresenterSyncModule,
  stockModule,
  bibleModule,
  aiModule,
  programModule,
  // The timers before the schedule: it runs its sessions on them.
  timersModule,
  timerModule,
  transcriptionModule,
  directorModule,
  recorderModule,
  // After program and the library: automatic switching reads what they show.
  streamModule,
  framingModule,
  serverModule,
  systemModule,
  // Last, and it waits twenty seconds besides: never part of starting up.
  checkinModule,
  errorReportModule
]

let ctx: ServiceContext | null = null
let shuttingDown = false
let shutdownComplete = false

/** Settles once every service has registered, or failed to. */
let servicesRegistered: () => void = () => undefined
const servicesIn = new Promise<void>((resolve) => {
  servicesRegistered = resolve
})
/** Registration has begun: a quit from now on waits for it, so nothing is disposed half-made. */
let registering = false
/** The services are all in, and what the app wrote itself is in its language. */
let started = false

// Electron's own menu, in English and with a Reload on CmdOrCtrl+R, never comes up.
Menu.setApplicationMenu(null)

/**
 * Answers the window's requests that come before the services are all in,
 * once they are, as the router answers them. A Mac can open the window from
 * `activate` before start() has got that far, so this is in place from the
 * first moment; the router takes over once registration ends.
 */
function holdInvokes(): void {
  ipcMain.handle(IPC_INVOKE, async (_event, key: ApiKey, ...args: unknown[]): Promise<unknown> => {
    await servicesIn
    try {
      return await invokeHandler(key, ...args)
    } catch (err) {
      log.error(`ipc: "${String(key)}" failed`, err)
      throw err instanceof Error ? err : new Error(String(err))
    }
  })
}

function describe(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err)
}

function withTimeout(work: Promise<void>, ms: number, label: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      log.warn(`shutdown: ${label} did not finish within ${ms}ms; continuing`)
      resolve()
    }, ms)
    timer.unref?.()
    work
      .catch((err) => log.error(`shutdown: ${label} failed`, err))
      .finally(() => {
        clearTimeout(timer)
        resolve()
      })
  })
}

/* -------------------------------------------------------------- open file */

/**
 * A path named before `ctx` exists: a Mac can send `open-file` while the app
 * is still launching, and there is nothing to import into yet.
 */
let pendingOpenPath: string | null = null

/** Imports or restores a path by what its extension says it is. Both toast their own result. */
async function openDocument(path: string): Promise<void> {
  const kind = kindForFile(path)
  if (!kind) return
  // Named while the services were still registering: the importer may not be in yet.
  await servicesIn
  try {
    if (kind === 'backup') await invokeHandler('doc:restore', path)
    else await invokeHandler('doc:import', [path])
  } catch (err) {
    log.error(`open-file: could not open "${path}": ${describe(err)}`)
  }
}

/* ------------------------------------------------------------------ boot */

async function start(): Promise<void> {
  // A Microsoft Store install is named by its package; setting another would split its taskbar button.
  if (!process.windowsStore) app.setAppUserModelId(APP_USER_MODEL_ID)

  const paths = resolvePaths()
  await initLog(paths.logs)
  log.info(
    `AutoSermon ${appVersion()} starting — ${process.platform}/${process.arch}, ` +
      `electron ${process.versions.electron}, node ${process.versions.node}`
  )
  log.info(`data root: ${paths.root}`)

  // Settings load before the context exists because ctx.settings() must be
  // answerable from the very first register() call.
  const store = await initSettings(paths)

  ctx = createContext({
    paths,
    settings: () => store.get(),
    patchSettings: (patch) => store.patch(patch),
    onSettingsChanged: (listener) => store.onChange(listener),
    mainWindow: getMainWindow,
    projectionWindow: getProjectionWindow,
    owner: 'core'
  })
  const context = ctx

  // Ahead of everything else that hears a change: whatever they say about it is in the new language.
  store.onChange((settings) => {
    const was = spokenNow().code
    if (!setAppLanguage(settings.appLanguage)) return
    log.info(`language: ${was} -> ${spokenNow().code}`)
    context.emit({ type: 'language:changed', ...spokenNow() })
    buildMenu(context)
    // Changed while the services are still starting: what follows is done as they finish.
    if (!started) return
    settleStarterWords(context)
    for (const service of MODULES) service.languageChanged?.()
  })
  store.onChange((settings) => context.emit({ type: 'settings:changed', settings }))
  // The window buttons, drawn over the renderer's title row, follow its theme.
  let theme = store.get().ui.theme
  store.onChange((settings) => {
    if (settings.ui.theme === theme) return
    theme = settings.ui.theme
    setTitleBarTheme(theme)
  })
  initWindows({ paths, emit: (event) => context.emit(event) })

  /*
   * The window first. It used to open only once every service had loaded —
   * the library, the media index, the Bibles, the keychain — and the page's
   * own start (its process, its scripts, its fonts) could not begin until
   * then. What it asks for meanwhile waits for the services (holdInvokes).
   */
  buildMenu(context)
  createMainWindow(context.settings().ui.theme)

  registering = true
  for (const service of MODULES) {
    try {
      await service.register(scopeContext(context, service.name))
    } catch (err) {
      log.error(`service "${service.name}" failed to register: ${describe(err)}`)
      context.toast('error', tr('Part of AutoSermon did not start. Restart AutoSermon.'))
    }
  }

  // Before a window reads them: what the app wrote in the library itself, in the language it is in now.
  settleStarterWords(context)

  // The router in place of the hold, with nothing in between; the requests held are answered after.
  ipcMain.removeHandler(IPC_INVOKE)
  installRouter()
  servicesRegistered()
  log.info('services registered')
  // Closed while they registered: the app is on its way out, and nothing more is started.
  if (shuttingDown) return

  const missing = missingKeys()
  if (missing.length > 0) {
    log.warn(`ipc: ${missing.length} API key(s) have no handler — ${missing.join(', ')}`)
  }

  started = true

  /*
   * In order, each started once the one before is done or has had
   * READY_HOLD_MS: a later one may read what an earlier one set up (the
   * director reads the schedule the timer loaded), and none of them is held
   * up for long by one waiting on the network.
   */
  const readying: Array<Promise<void>> = []
  for (const service of MODULES) {
    if (!service.ready) continue
    const ready = (async () => service.ready?.())().catch((err: unknown) => {
      log.error(`service "${service.name}" ready() failed: ${describe(err)}`)
    })
    readying.push(ready)
    await Promise.race([ready, new Promise<void>((resolve) => setTimeout(resolve, READY_HOLD_MS))])
  }
  await Promise.all(readying)

  log.info(`startup complete — ${MODULES.length} services, ${missing.length} unimplemented key(s)`)

  // Windows and Linux hand a double-clicked file to a fresh launch as a plain
  // argument; a Mac queued it in `open-file` instead, ahead of this line.
  const opened = pendingOpenPath ?? fileToOpen(process.argv)
  pendingOpenPath = null
  if (opened) void openDocument(opened)
}

/* -------------------------------------------------------------- shutdown */

async function shutdown(): Promise<void> {
  log.info('shutdown: tearing down services')
  disposeMenu()
  closeProjectionWindow()

  // Reverse order so dependents release their handles before their providers.
  for (const service of [...MODULES].reverse()) {
    if (!service.dispose) continue
    try {
      await withTimeout(Promise.resolve(service.dispose()), service.disposeTimeoutMs ?? DISPOSE_TIMEOUT_MS, `${service.name}.dispose`)
    } catch (err) {
      log.error(`shutdown: "${service.name}" dispose threw: ${describe(err)}`)
    }
  }

  log.info('shutdown: complete')
  await flushLog()
}

function onBeforeQuit(event: Electron.Event): void {
  if (shutdownComplete) return
  event.preventDefault()
  if (shuttingDown) return
  shuttingDown = true
  // The window can be closed while the services are still registering: they are let finish first.
  void (registering ? servicesIn : Promise.resolve())
    .then(shutdown)
    .catch((err) => log.error(`shutdown failed: ${describe(err)}`))
    .finally(() => {
      shutdownComplete = true
      app.quit()
    })
}

/* --------------------------------------------------------------- process */

function installCrashHandlers(): void {
  process.on('uncaughtException', (err) => {
    log.error(`uncaughtException: ${describe(err)}`)
    flushLogSync()
    ctx?.toast('error', tr('Something went wrong: {reason}', { reason: err.message }))
  })

  process.on('unhandledRejection', (reason) => {
    log.error(`unhandledRejection: ${describe(reason)}`)
    flushLogSync()
    const message = reason instanceof Error ? reason.message : String(reason)
    ctx?.toast('error', tr('Something went wrong: {reason}', { reason: message }))
  })

  // A helper process that died (the graphics process, a utility): logged, so the error report counts it.
  app.on('child-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || details.reason === 'killed') return
    log.error(`child process gone (${details.type}, ${details.reason}, exit ${details.exitCode})`)
  })
}

/* ------------------------------------------------------------------ main */

// Privileged schemes must be declared before the app is ready.
registerAssetSchemePrivileges()

/*
 * The person detector (stream window) draws every camera frame through WebGL,
 * even when it computes on the CPU. A computer with no usable graphics card (a
 * virtual machine, an old box) gets software WebGL only when asked: Chromium
 * stops doing it unasked. Only this app's own pages are ever loaded.
 */
app.commandLine.appendSwitch('enable-unsafe-swiftshader')

if (!app.requestSingleInstanceLock()) {
  // Another copy is already running; hand the activation to it and exit.
  app.quit()
} else {
  installCrashHandlers()
  holdInvokes()

  app.on('second-instance', (_event, argv) => {
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    } else if (app.isReady()) {
      createMainWindow(ctx?.settings().ui.theme)
    }
    // The file a second launch named — a double-click while AutoSermon was
    // already open hands it here instead of starting a copy of its own.
    const opened = fileToOpen(argv)
    if (opened) void openDocument(opened)
  })

  // A Mac's single-file-open protocol: fired for a double-click, a Dock drop,
  // or `open -a AutoSermon file.asitem`, before or after the app is ready.
  app.on('open-file', (event, path) => {
    event.preventDefault()
    if (ctx) void openDocument(path)
    else pendingOpenPath = path
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // The Dock icon brings the operator's window back, even while outputs and the offscreen renderer are open.
  app.on('activate', () => {
    if (app.isReady() && !getMainWindow()) createMainWindow(ctx?.settings().ui.theme)
  })

  /*
   * F12 opens the developer tools in a development build. electron-toolkit's
   * watcher, used here before, swallowed CmdOrCtrl+R in a released one, which
   * is the deck's Reflow, and CmdOrCtrl+- and CmdOrCtrl+Shift+= with it: the
   * View menu's own Zoom Out and Zoom In.
   */
  app.on('browser-window-created', (_event, { webContents }) => {
    if (app.isPackaged) return
    webContents.on('before-input-event', (_input, input) => {
      if (input.type !== 'keyDown' || input.code !== 'F12') return
      if (webContents.isDevToolsOpened()) webContents.closeDevTools()
      else webContents.openDevTools({ mode: 'undocked' })
    })
  })

  app.on('before-quit', onBeforeQuit)
  app.on('quit', () => flushLogSync())

  app
    .whenReady()
    .then(() => {
      restoreAccess()
      return start()
    })
    .catch((err) => {
      log.error(`fatal: startup failed: ${describe(err)}`)
      flushLogSync()
      dialog.showErrorBox(tr('AutoSermon could not start'), err instanceof Error ? err.message : String(err))
      app.exit(1)
    })
}
