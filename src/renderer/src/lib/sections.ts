import type { ServiceItem, Settings } from '@shared/types'

/**
 * Which slide a song-section key (V, C, B, E…) jumps to, or null when the key
 * is not a section key for this item right now.
 *
 * The app-wide key handler (useHotkeys) and the deck's own (ServiceScreen)
 * both ask this, so the deck gives a letter up exactly when the section would
 * take it: E jumps to the Ending where there is one, and opens the editor
 * everywhere else.
 *
 * A key with a modifier is never a section key: Ctrl+C is copy, not the
 * Chorus. Of the section's slides it is the first that is not disabled.
 */
export function sectionTarget(
  songs: Settings['songs'] | undefined,
  item: ServiceItem | null | undefined,
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>
): number | null {
  if (!songs?.hotkeysEnabled || !item || e.key.length !== 1) return null
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  const key = e.key.toUpperCase()
  const group = songs.groups.find((g) => g.enabled && g.key.length === 1 && g.key.toUpperCase() === key)
  if (!group) return null
  const index = item.slides.findIndex((slide) => slide.group === group.name && !slide.disabled)
  return index >= 0 ? index : null
}
