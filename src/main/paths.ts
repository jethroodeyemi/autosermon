/**
 * Filesystem layout.
 *
 * Everything AutoSermon owns lives under Electron's `userData` root. Each
 * directory is created on first run so no service ever has to guard a write
 * against a missing parent.
 */
import { tr } from '../shared/i18n'
import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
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
      throw new Error(tr('Could not create the data folder "{dir}": {reason}', { dir, reason }))
    }
  }

  return paths
}

/**
 * The package the Microsoft Store copy runs in, from where it is installed:
 * `…\WindowsApps\AutoSermon.AutoSermon_1.0.0.0_x64__vmp2gacrj9gfg\…` is the
 * family `AutoSermon.AutoSermon_vmp2gacrj9gfg`. Null outside the Store.
 */
const packageFamily = (): string | null => {
  if (!process.windowsStore) return null
  const found = /[\\/]WindowsApps[\\/]([^\\/_]+)_[^\\/]*__([a-z0-9]+)[\\/]/i.exec(process.execPath)
  return found ? `${found[1]}_${found[2]}` : null
}

/**
 * Where a file the app keeps under AppData really is, for Explorer.
 *
 * The Store copy runs in a package, and Windows keeps what a package writes to
 * %APPDATA% in the package's own folder: the app reads and writes
 * AppData\Roaming\autosermon, and the files are in
 * AppData\Local\Packages\<family>\LocalCache\Roaming\autosermon. Explorer is
 * not in the package and sees the real AppData, where there is nothing — so
 * Show in folder, the recordings folder and the log folder all opened on
 * nothing. Anything else is returned as it is.
 */
export function explorerPath(target: string): string {
  const family = packageFamily()
  if (!family || !target) return target
  const rel = relative(app.getPath('appData'), target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return target
  const local = process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local')
  const redirected = join(local, 'Packages', family, 'LocalCache', 'Roaming', rel)
  return existsSync(redirected) ? redirected : target
}
