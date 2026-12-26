/**
 * What the app put into a library or its settings itself — a starter theme's
 * name, the sample sermon, "Main screen" — in another language.
 *
 * A name is saved as it was made, so a library started in one language keeps
 * that language's words when the app changes to another. `was` and `is` are the
 * same thing made in both: a text still exactly as it was made is put in the
 * new words, and one the church has changed is the church's. The same with a
 * number that goes by the language, as the room lines with accents need does.
 */
import { tr } from './i18n'
import type { Settings } from './types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown): unknown => (isRecord(v) ? v.id : undefined)

/** `stored` with the app's own words changed; the same object when it has none. */
export const inOtherWords = <T>(stored: T, was: unknown, is: unknown): T => {
  if (typeof stored === 'string' || typeof stored === 'number') return (stored === was && typeof is === typeof stored ? is : stored) as T
  if (Array.isArray(stored)) {
    if (!Array.isArray(was) || !Array.isArray(is)) return stored
    let changed = false
    // Made under the same ids each time, one with any other id is the church's own.
    const known = was.some((w, i) => idOf(w) !== undefined && idOf(w) === idOf(is[i]))
    const next = stored.map((one, i) => {
      const at = known ? was.findIndex((w) => idOf(w) === idOf(one)) : i
      if (at < 0) return one
      const said = inOtherWords(one, was[at], is[at])
      if (said !== one) changed = true
      return said
    })
    return (changed ? next : stored) as T
  }
  if (isRecord(stored) && isRecord(was) && isRecord(is)) {
    let next: Record<string, unknown> | null = null
    for (const [key, value] of Object.entries(stored)) {
      if (key === 'id' || !(key in was)) continue
      const said = inOtherWords(value, was[key], is[key])
      if (said !== value) (next ??= { ...stored })[key] = said
    }
    return (next ?? stored) as T
  }
  return stored
}

/** The names the app gives a screen, a look and an input; `{n}` is a number. */
export const starterNames = (): string[] => [
  tr('Main screen'),
  tr('Stage'),
  tr('Confidence monitor'),
  tr('Livestream'),
  tr('Audience'),
  tr('Default'),
  tr('Look'),
  tr('Microphone'),
  tr('Camera {n}'),
  tr('Video input {number}'),
  tr('Audio input {number}')
]

const numbered = (name: string, was: string): string | null => {
  const [before, after] = was.split(/\{\w+\}/)
  if (after === undefined) return name === was ? '' : null
  const n = name.startsWith(before!) && name.endsWith(after) ? name.slice(before!.length, name.length - after.length) : ''
  return /^\d+$/.test(n) ? n : null
}

/** A name of `was` as `is` has it, its number kept; any other name is itself. */
export const renamed = (name: string, was: readonly string[], is: readonly string[]): string => {
  for (const [i, one] of was.entries()) {
    const n = numbered(name, one)
    if (n !== null) return is[i]!.replace(/\{\w+\}/, n)
  }
  return name
}

/** What to save for the names in the settings to be in the new words, or null when none are the app's. */
export const settingsInOtherWords = (settings: Settings, was: readonly string[], is: readonly string[]): Record<string, unknown> | null => {
  const names = <T extends { name: string }>(list: readonly T[] | undefined): T[] | null => {
    let changed = false
    const next = (list ?? []).map((one) => {
      const name = renamed(one.name, was, is)
      if (name === one.name) return one
      changed = true
      return { ...one, name }
    })
    return changed ? next : null
  }
  const outputs = names(settings.display.outputs)
  const looks = names(settings.display.looks)
  const video = names(settings.inputs.video)
  const audio = names(settings.inputs.audio)
  if (!outputs && !looks && !video && !audio) return null
  return {
    ...(outputs || looks ? { display: { ...(outputs ? { outputs } : {}), ...(looks ? { looks } : {}) } } : {}),
    ...(video || audio ? { inputs: { ...(video ? { video } : {}), ...(audio ? { audio } : {}) } } : {})
  }
}
