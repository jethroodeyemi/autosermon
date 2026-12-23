/**
 * The real library, media, program and timer services in a temp profile,
 * wired through one context with an in-process invoker, for the assistant's
 * tests: what an action does is checked against the same handlers the
 * screens use, and the files they write.
 *
 * The test file mocks `electron` before calling `startApp` (see
 * ELECTRON_MOCK); the services are imported here only once it has.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import type { MainEvent, Settings } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'

type Handler = (...args: unknown[]) => unknown

export interface App {
  ctx: ServiceContext
  settings: Settings
  toasts: string[]
  events: MainEvent[]
  call: <T = unknown>(key: string, ...args: unknown[]) => Promise<T>
  close: () => Promise<void>
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Settings patching as the settings service does it: objects merge, everything else replaces. */
const merge = (into: Record<string, unknown>, patch: unknown): void => {
  if (!isRecord(patch)) return
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (isRecord(value) && isRecord(into[key])) merge(into[key] as Record<string, unknown>, value)
    else into[key] = structuredClone(value)
  }
}

export async function startApp(root: string): Promise<App> {
  const paths = {
    root,
    library: join(root, 'library'),
    media: join(root, 'media'),
    bibles: join(root, 'bibles'),
    transcripts: join(root, 'transcripts'),
    recordings: join(root, 'recordings'),
    trash: join(root, 'trash'),
    models: join(root, 'models'),
    logs: join(root, 'logs'),
    settingsFile: join(root, 'settings.json')
  }
  for (const dir of Object.values(paths)) if (!dir.endsWith('.json')) mkdirSync(dir, { recursive: true })

  const handlers = new Map<string, Handler>()
  const settings = defaultSettings()
  const toasts: string[] = []
  const events: MainEvent[] = []
  const listeners = new Set<(s: Settings) => void>()

  const ctx = {
    paths,
    handle: (key: string, fn: Handler) => void handlers.set(key, fn),
    invoke: async (key: string, ...args: unknown[]) => {
      const fn = handlers.get(key)
      if (!fn) throw new Error(`No handler registered for IPC key "${key}"`)
      return fn(...args)
    },
    emit: (e: MainEvent) => void events.push(e),
    toast: (_level: string, message: string) => void toasts.push(message),
    settings: () => settings,
    patchSettings: async (patch: unknown) => {
      merge(settings as unknown as Record<string, unknown>, patch)
      for (const l of listeners) l(settings)
      return settings
    },
    onSettingsChanged: (l: (s: Settings) => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    mainWindow: () => null,
    projectionWindow: () => null,
    services: {}
  } as unknown as ServiceContext

  ctx.handle('settings:get', async () => settings)
  ctx.handle('settings:patch', async (patch) => ctx.patchSettings(patch))

  const library = (await import('../../src/main/services/library')).default
  const media = (await import('../../src/main/services/media')).default
  const program = (await import('../../src/main/services/program')).default
  const timer = (await import('../../src/main/services/timer')).default
  const timers = (await import('../../src/main/services/timers')).default
  await library.register(ctx)
  await media.register(ctx)
  await program.register(ctx)
  await timers.register(ctx)
  await timer.register(ctx)
  await timers.ready?.()
  await timer.ready?.()

  return {
    ctx,
    settings,
    toasts,
    events,
    call: async <T>(key: string, ...args: unknown[]) => (await (ctx.invoke as unknown as (k: string, ...a: unknown[]) => Promise<unknown>)(key, ...args)) as T,
    close: async () => {
      await timer.dispose?.()
      await timers.dispose?.()
      await program.dispose?.()
      await media.dispose?.()
      await library.dispose?.()
    }
  }
}

/** One 1×1 PNG with a tag after it, so each file is its own picture to the importer's hashing. */
export const pngBytes = (tag: string, width = 1, height = 1): Buffer => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
  // The IHDR width and height, which the importer reads for a picture's size.
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  return Buffer.concat([png, Buffer.from(tag)])
}
