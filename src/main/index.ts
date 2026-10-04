/**
 * AutoSermon main-process entry point.
 *
 * Boot order matters: paths, then logging, then settings (every service reads
 * `ctx.settings()` during `register`), then the service modules in dependency
 * order, then the IPC router, the window and the menu. Nothing is registered
 * lazily — by the time the renderer's first invoke lands, every key is live.
 */
import { app, dialog } from 'electron'
import { optimizer } from '@electron-toolkit/utils'
import type { ServiceContext, ServiceModule } from './context'
import { createContext, installRouter, invokeHandler, missingKeys, scopeContext } from './ipc'
import { flushLog, flushLogSync, initLog, log } from './log'
import { buildMenu, disposeMenu } from './menu'
import { fileToOpen } from './openFile'
import { resolvePaths } from './paths'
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
import transcriptionModule from './services/transcription'
import directorModule from './services/director'
import recorderModule from './services/recorder'
import streamModule from './services/stream'
import serverModule from './services/server'
import systemModule from './services/system'
import checkinModule from './services/checkin'
import { appVersion } from './version'

const APP_USER_MODEL_ID = 'com.autosermon.app'
/** A hung service must never keep the app on screen after a quit request. */
const DISPOSE_TIMEOUT_MS = 4000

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
  timerModule,
  transcriptionModule,
  directorModule,
  recorderModule,
  // After program and the library: automatic switching reads what they show.
  streamModule,
  serverModule,
  systemModule,
  // Last, and it waits twenty seconds besides: never part of starting up.
  checkinModule
]

let ctx: ServiceContext | null = null
let shuttingDown = false
let shutdownComplete = false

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

  store.onChange((settings) => context.emit({ type: 'settings:changed', settings }))
  // The window buttons, drawn over the renderer's title row, follow its theme.
  let theme = store.get().ui.theme
  store.onChange((settings) => {
    if (settings.ui.theme === theme) return
    theme = settings.ui.theme
    setTitleBarTheme(theme)
  })
  initWindows({ paths, emit: (event) => context.emit(event) })

  for (const service of MODULES) {
    try {
      await service.register(scopeContext(context, service.name))
    } catch (err) {
      log.error(`service "${service.name}" failed to register: ${describe(err)}`)
      context.toast('error', 'Part of AutoSermon did not start. Restart AutoSermon.')
    }
  }

  installRouter()

  const missing = missingKeys()
  if (missing.length > 0) {
    log.warn(`ipc: ${missing.length} API key(s) have no handler — ${missing.join(', ')}`)
  }

  createMainWindow(context.settings().ui.theme)
  buildMenu(context)

  for (const service of MODULES) {
    if (!service.ready) continue
    try {
      await service.ready()
    } catch (err) {
      log.error(`service "${service.name}" ready() failed: ${describe(err)}`)
    }
  }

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
  void shutdown()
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
    ctx?.toast('error', `Something went wrong: ${err.message}`)
  })

  process.on('unhandledRejection', (reason) => {
    log.error(`unhandledRejection: ${describe(reason)}`)
    flushLogSync()
    const message = reason instanceof Error ? reason.message : String(reason)
    ctx?.toast('error', `Something went wrong: ${message}`)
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

  app.on('browser-window-created', (_event, win) => {
    // F12 opens devtools in dev; CmdOrCtrl+R is ignored in production.
    optimizer.watchWindowShortcuts(win)
  })

  app.on('before-quit', onBeforeQuit)
  app.on('quit', () => flushLogSync())

  app
    .whenReady()
    .then(start)
    .catch((err) => {
      log.error(`fatal: startup failed: ${describe(err)}`)
      flushLogSync()
      dialog.showErrorBox('AutoSermon could not start', err instanceof Error ? err.message : String(err))
      app.exit(1)
    })
}
