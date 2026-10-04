/**
 * The IPC router.
 *
 * Every renderer request arrives on a single channel carrying an `ApiKey`.
 * Services claim keys through `ctx.handle`; this module owns the lookup table,
 * the one `ipcMain.handle` registration, and the fan-out of `MainEvent`s to
 * every live window.
 */
import { BrowserWindow, ipcMain } from 'electron'
import { API_KEYS, IPC_EVENT, IPC_INVOKE, type ApiKey } from '../shared/ipc'
import type { MainEvent, Settings } from '../shared/types'
import type { AppPaths, Handler, ServiceContext, Services } from './context'
import { log } from './log'

/** Erased handler shape — the typed surface is enforced by `ctx.handle`. */
type AnyHandler = (...args: unknown[]) => unknown

const handlers = new Map<ApiKey, AnyHandler>()
/** Which service registered each key, purely for diagnostics. */
const owners = new Map<ApiKey, string>()

let routerInstalled = false

export interface ContextDeps {
  paths: AppPaths
  settings: () => Settings
  patchSettings: (patch: unknown) => Promise<Settings>
  onSettingsChanged: (listener: (settings: Settings) => void) => () => void
  mainWindow: () => BrowserWindow | null
  projectionWindow: () => BrowserWindow | null
  /** Name attributed to handlers registered through the returned context. */
  owner?: string
}

const eventTaps = new Set<(event: MainEvent) => void>()

/**
 * Hears every event the main process broadcasts, as the windows do. The menu
 * keeps its ticks true by this: Blackout is ticked as the program is, however
 * it was switched. Returns an unsubscribe.
 */
export function onMainEvent(listener: (event: MainEvent) => void): () => void {
  eventTaps.add(listener)
  return () => {
    eventTaps.delete(listener)
  }
}

/** Push an event to the operator window, the projection window and any others. */
export function broadcast(event: MainEvent): void {
  for (const tap of eventTaps) {
    try {
      tap(event)
    } catch (err) {
      log.warn(`ipc: a listener for "${event.type}" threw: ${String(err)}`)
    }
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    const wc = win.webContents
    if (!wc || wc.isDestroyed()) continue
    try {
      wc.send(IPC_EVENT, event)
    } catch (err) {
      // A window can die between the guard and the send; that is not an error.
      log.debug(`ipc: emit "${event.type}" dropped for a closing window`, err)
    }
  }
}

/**
 * Calls a registered handler in this process, exactly as a renderer's invoke
 * reaches it: the same implementation, the same validation, the same events.
 *
 * The assistant acts through this rather than through reimplementations, so
 * what it does to the library or the screens is what the operator's own click
 * would have done.
 */
export async function invokeHandler(key: ApiKey, ...args: unknown[]): Promise<unknown> {
  const handler = handlers.get(key)
  if (!handler) throw new Error(`No handler registered for IPC key "${String(key)}"`)
  return await handler(...args)
}

const invoker = ((key: ApiKey, ...args: unknown[]) => invokeHandler(key, ...args)) as ServiceContext['invoke']

export function createContext(deps: ContextDeps): ServiceContext {
  const services: Services = {}
  const emit = (event: MainEvent): void => broadcast(event)

  return {
    paths: deps.paths,
    handle<K extends ApiKey>(key: K, handler: Handler<K>): void {
      const previous = owners.get(key)
      if (previous) log.warn(`ipc: "${key}" re-registered (was owned by ${previous})`)
      handlers.set(key, handler as unknown as AnyHandler)
      owners.set(key, deps.owner ?? 'unknown')
    },
    invoke: invoker,
    emit,
    toast: (level, message) => emit({ type: 'toast', level, message }),
    settings: deps.settings,
    patchSettings: deps.patchSettings,
    onSettingsChanged: deps.onSettingsChanged,
    mainWindow: deps.mainWindow,
    projectionWindow: deps.projectionWindow,
    services
  }
}

/**
 * Returns a context that attributes every `handle` call to `name`. The
 * services map, paths and emit are shared with the parent context.
 */
export function scopeContext(ctx: ServiceContext, name: string): ServiceContext {
  return {
    ...ctx,
    handle<K extends ApiKey>(key: K, handler: Handler<K>): void {
      const previous = owners.get(key)
      if (previous) log.warn(`ipc: "${key}" re-registered by ${name} (was owned by ${previous})`)
      handlers.set(key, handler as unknown as AnyHandler)
      owners.set(key, name)
    }
  }
}

/** API keys declared in the schema that nobody implemented. */
export function missingKeys(): ApiKey[] {
  return API_KEYS.filter((key) => !handlers.has(key))
}

export function installRouter(): void {
  if (routerInstalled) ipcMain.removeHandler(IPC_INVOKE)
  routerInstalled = true

  ipcMain.handle(IPC_INVOKE, async (_event, key: ApiKey, ...args: unknown[]): Promise<unknown> => {
    const handler = handlers.get(key)
    if (!handler) {
      const message = `No handler registered for IPC key "${String(key)}"`
      log.error(`ipc: ${message}`)
      throw new Error(message)
    }
    try {
      return await handler(...args)
    } catch (err) {
      // Electron only forwards `message` to the renderer, so make sure the
      // full detail lands in the log before the error crosses the boundary.
      log.error(`ipc: "${String(key)}" failed`, err)
      throw err instanceof Error ? err : new Error(String(err))
    }
  })
}

/** Test/reload helper: forget every registration. */
export function resetRouter(): void {
  handlers.clear()
  owners.clear()
  if (routerInstalled) {
    ipcMain.removeHandler(IPC_INVOKE)
    routerInstalled = false
  }
}
