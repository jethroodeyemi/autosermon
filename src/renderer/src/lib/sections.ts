import type { ServiceItem, Settings } from '@shared/types'

/**
 * Which slide a song-section key (V, C, B, E…) jumps to, or null when the key
 * is not a section key for this item right now.
 *
 * The app-wide key handler (useHotkeys) and the deck's own (ServiceScreen)
 * both ask this, so the deck gives a letter up exactly when the section would
 * take it: E opens the editor on a presentation, and jumps to the Ending only
 * on a song that has one.
 *
 * "Only when a song is open" limits the keys to items that are songs; with it
 * off they work on any item whose slides carry section names. A key with a
 * modifier is never a section key — Ctrl+C is copy, not the Chorus.
 */
export function sectionTarget(
  songs: Settings['songs'] | undefined,
  item: ServiceItem | null | undefined,
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>
): number | null {
  if (!songs?.hotkeysEnabled || !item || e.key.length !== 1) return null
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  if (songs.onlyWhenLyricDeck && item.kind !== 'song') return null
  const key = e.key.toUpperCase()
  const group = songs.groups.find((g) => g.enabled && g.key.length === 1 && g.key.toUpperCase() === key)
  if (!group) return null
  const index = item.slides.findIndex((slide) => slide.group === group.name)
  return index >= 0 ? index : null
}
