/**
 * The key a rebindable shortcut is shown with, wherever a hint names one.
 *
 * The header, the menus and the tour said Ctrl+K and Shift+A whatever
 * Settings → Hotkeys held, so a shortcut rebound or switched off went on being
 * advertised by a key that no longer did anything.
 */
import type { Settings } from '@shared/types'
import { keyLabel } from '@/lib/chord'
import { useStore } from '@/store'

/**
 * The chord bound to `name`, as this computer's keyboard writes it; null when
 * the shortcut is switched off or has no key, where no hint is shown at all.
 */
export const hotkeyLabel = (hotkeys: Settings['hotkeys'] | null | undefined, name: string): string | null => {
  const binding = hotkeys?.[name]
  return binding?.enabled && binding.key ? keyLabel(binding.key) : null
}

/** `hotkeyLabel` for a component: it draws again when this binding changes, not for any other setting. */
export function useHotkeyLabel(name: string): string | null {
  return useStore((s) => hotkeyLabel(s.settings?.hotkeys, name))
}
