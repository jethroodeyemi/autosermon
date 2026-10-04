/**
 * The song groups as settings keep them.
 *
 * The list is an array, which the settings check leaves alone, so a group could
 * be saved with a colour that is not one ("red;", "#3b8"), a key that is not a
 * string, or a key switched on with nothing to press. The Songs page paints the
 * group's dot with the colour and the colour picker beside it needs "#rrggbb".
 * An imported file, a restored backup and the assistant reach the same list.
 */
import { SONG_GROUPS } from './defaults'
import { normaliseHex } from './hexColor'

export interface SongGroup {
  name: string
  color: string
  key: string
  enabled: boolean
}

const OFF = 'Off'
const FALLBACK_COLOR = '#8e8e93'

/** What a group of this name is painted with when its own colour is unusable. */
const defaultColor = (name: string): string =>
  SONG_GROUPS.find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1] ?? FALLBACK_COLOR

/**
 * Every group with a name, "#rrggbb" as its colour, a key and an on/off switch.
 * A key that is off or missing cannot be on, and a name is listed once.
 */
export function coerceSongGroups(value: unknown): SongGroup[] {
  if (!Array.isArray(value)) return SONG_GROUPS.map(([name, color, key]) => ({ name, color, key, enabled: key !== OFF }))
  const seen = new Set<string>()
  const out: SongGroup[] = []
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue
    const g = raw as Record<string, unknown>
    if (typeof g.name !== 'string' || g.name.trim() === '' || seen.has(g.name.toLowerCase())) continue
    seen.add(g.name.toLowerCase())
    const key = typeof g.key === 'string' && g.key !== '' ? g.key : OFF
    out.push({
      name: g.name,
      color: normaliseHex(g.color) ?? defaultColor(g.name),
      key,
      enabled: g.enabled === true && key !== OFF
    })
  }
  return out
}
