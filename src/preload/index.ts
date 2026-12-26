/**
 * Context-isolated bridge.
 *
 * The renderer never touches ipcRenderer directly: every capability goes
 * through one generic invoke channel keyed by the API name declared in
 * `@shared/ipc`, plus a single event stream for main -> renderer pushes.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { API_KEYS, IPC_EVENT, IPC_INVOKE, type ApiKey, type AutoSermonApi } from '../shared/ipc'
import type { MainEvent } from '../shared/types'

const api = {} as Record<string, unknown>

/** Electron wraps a main-process throw as "Error invoking remote method '…': Error: <reason>"; the reason is what a person reads. */
const plainReason = (err: unknown): Error =>
  new Error(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '') : String(err))

for (const key of API_KEYS) {
  api[key] = (...args: unknown[]) =>
    ipcRenderer.invoke(IPC_INVOKE, key as ApiKey, ...args).catch((err: unknown) => {
      throw plainReason(err)
    })
}

/**
 * The absolute path of a file the operator dropped onto the window.
 *
 * Electron 32 removed `File.path`, so a dropped file arrives with a name and
 * bytes but no location — and the media importer works in paths, because it
 * copies the original into the library rather than re-encoding what the
 * renderer happened to read. This is the supported replacement.
 */
api.pathForFile = (file: File): string => {
  try {
    return webUtils.getPathForFile(file)
  } catch {
    return ''
  }
}

api.on = (handler: (event: MainEvent) => void): (() => void) => {
  const listener = (_e: Electron.IpcRendererEvent, payload: MainEvent): void => handler(payload)
  ipcRenderer.on(IPC_EVENT, listener)
  return () => ipcRenderer.removeListener(IPC_EVENT, listener)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('autosermon', api as unknown as AutoSermonApi)
  contextBridge.exposeInMainWorld('autosermonAppStore', process.mas === true)
  contextBridge.exposeInMainWorld('autosermonLanguage', ipcRenderer.sendSync('i18n'))
} else {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as any).autosermon = api
}
