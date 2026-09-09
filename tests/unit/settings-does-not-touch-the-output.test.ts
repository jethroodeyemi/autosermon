/**
 * Nothing in Settings may put content on the congregation's screens.
 *
 * Themes had a "Preview" on the card and in its right-click menu that called
 * goLive with a slide reading "Sample text". An operator tidying a theme
 * between the songs and the sermon put that over whatever was up, and it left
 * the output holding a slide whose itemId was the theme's — so the arrow keys
 * did nothing (the renderer looks the item up in the library and gives up)
 * and the LAN remote answered "that presentation is no longer in the library"
 * to next and previous alike.
 *
 * These screens are React and this suite has no DOM, so the check is on the
 * source: comments and strings aside, no settings screen calls the four APIs
 * that decide what the room sees. Configuring an output — naming it, theming
 * it, adding or removing one — is what Settings is for and stays allowed.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SETTINGS = join(__dirname, '../../src/renderer/src/screens/settings')

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []
  )

/** Comments say what used to happen here; only code counts. */
const code = (path: string): string =>
  readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

/** The calls that change what the audience is looking at. */
const TO_THE_ROOM = [/\bgoLive\s*\(/, /\bgoLiveSlide\s*\(/, /'program:show'/, /'program:showMedia'/]

describe('the settings screens and the live output', () => {
  it('has settings screens to check', () => {
    // A rename that emptied this list would make every assertion below vacuous.
    const found = files(SETTINGS)
    expect(found.length).toBeGreaterThan(15)
    expect(found.some((f) => f.endsWith('ThemesPage.tsx'))).toBe(true)
  })

  it('never sends anything to the program output', () => {
    const offenders = files(SETTINGS).filter((path) => TO_THE_ROOM.some((re) => re.test(code(path))))
    expect(offenders).toEqual([])
  })
})
