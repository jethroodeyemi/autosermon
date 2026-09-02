/**
 * Filesystem layout.
 *
 * Everything AutoSermon owns lives under Electron's `userData` root. Each
 * directory is created on first run so no service ever has to guard a write
 * against a missing parent.
 */
import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AppPaths } from './context'

/** Directory keys of AppPaths, i.e. everything except `settingsFile`. */
const DIRECTORY_KEYS = [
  'root',
  'library',
  'media',
  'bibles',
  'transcripts',
  'recordings',
  'trash',
  'models',
  'logs'
] as const satisfies ReadonlyArray<keyof AppPaths>

export function resolvePaths(): AppPaths {
  const root = app.getPath('userData')
  const paths: AppPaths = {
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

  for (const key of DIRECTORY_KEYS) {
    const dir = paths[key]
    try {
      mkdirSync(dir, { recursive: true })
    } catch (err) {
      // Without these directories nothing else can work, so fail loudly and
      // early rather than surfacing a hundred confusing write errors later.
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`AutoSermon could not create its data folder "${dir}": ${reason}`)
    }
  }

  return paths
}
