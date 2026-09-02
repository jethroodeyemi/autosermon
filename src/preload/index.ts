/**
 * Context-isolated bridge.
 *
 * The renderer never touches ipcRenderer directly: every capability goes
 * through one generic invoke channel keyed by the API name declared in
 * `@shared/ipc`, plus a single event stream for main -> renderer pushes.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { API_KEYS, IPC_EVENT, IPC_INVOKE, type ApiKey, type AutoSermonApi } from '../shared/ipc'
import type { MainEvent } from '../shared/types'

const api = {} as Record<string, unknown>

for (const key of API_KEYS) {
  api[key] = (...args: unknown[]) => ipcRenderer.invoke(IPC_INVOKE, key as ApiKey, ...args)
}

api.on = (handler: (event: MainEvent) => void): (() => void) => {
  const listener = (_e: Electron.IpcRendererEvent, payload: MainEvent): void => handler(payload)
  ipcRenderer.on(IPC_EVENT, listener)
  return () => ipcRenderer.removeListener(IPC_EVENT, listener)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('autosermon', api as unknown as AutoSermonApi)
} else {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(globalThis as any).autosermon = api
}
