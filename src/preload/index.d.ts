import type { AutoSermonApi } from '../shared/ipc'

declare global {
  interface Window {
    autosermon: AutoSermonApi
  }
}

export {}
