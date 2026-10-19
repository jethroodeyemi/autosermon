/** The keys an open menu in the title bar reads (components/TitleBar.tsx). */
const TITLE_MENU_KEYS = new Set(['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' '])

/**
 * A key the title bar's menus read, when it has any: Alt and a letter opens a
 * menu, and an open one takes the arrows, Enter, Space and Escape. The bar
 * listens again each time a menu opens or closes, which puts it after an
 * editor's own listener, so the editor steps aside rather than acting first
 * and swallowing it.
 */
export const titleBarKey = (e: KeyboardEvent): boolean => {
  if (!document.querySelector('[role="menubar"]')) return false
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.length === 1) return true
  return TITLE_MENU_KEYS.has(e.key) && !!document.querySelector('[role="menubar"] [aria-expanded="true"]')
}
