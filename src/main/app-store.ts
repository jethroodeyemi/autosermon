/**
 * The copy of the app sold through the Mac App Store.
 *
 * Apple runs it in a sandbox and reviews it by its own rules, which change
 * four things. Programs come inside the app and are never downloaded (rule
 * 2.5.2), so the speech engine and the encoder are in its Resources
 * (scripts/mas-bundle.mjs). Nothing is sold through a web page (3.1.1). The
 * App Store updates it. And a folder the operator chose can be opened again
 * after a restart only with the bookmark macOS gave for it.
 *
 * Everywhere else `APP_STORE` is false and nothing here does anything.
 */
import { tr } from '../shared/i18n'
import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { log } from './log'

export const APP_STORE = process.mas === true

/** A program that comes inside the App Store copy. */
export const bundled = (...parts: string[]): string => join(process.resourcesPath, 'bundled', ...parts)

/** For what would open a checkout or a billing page. */
export const refuseSales = (): void => {
  if (APP_STORE) throw new Error(tr('Purchases are not available in this version.'))
}

const file = (): string => join(app.getPath('userData'), 'folder-access.json')
const read = (): Record<string, string> => {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

/** What an open dialog must ask for so that `keepAccess` has something to keep. */
export const BOOKMARKED: { securityScopedBookmarks?: boolean } = APP_STORE ? { securityScopedBookmarks: true } : {}

/** Keeps the way back into folders just chosen. */
export const keepAccess = (paths: string[], bookmarks: string[] | undefined): void => {
  if (!APP_STORE || !bookmarks?.length) return
  const kept = read()
  paths.forEach((path, i) => {
    if (bookmarks[i]) kept[path] = bookmarks[i]
  })
  try {
    writeFileSync(file(), JSON.stringify(kept))
  } catch (err) {
    log.warn('app store: could not keep access to a folder', err)
  }
}

/** Opens the folders chosen before, at launch. */
export const restoreAccess = (): void => {
  if (!APP_STORE) return
  for (const [path, bookmark] of Object.entries(read())) {
    try {
      app.startAccessingSecurityScopedResource(bookmark)
    } catch (err) {
      log.warn(`app store: no access to ${path} any more`, err)
    }
  }
}
