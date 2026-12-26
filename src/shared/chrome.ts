/**
 * The window's own title bar, on Windows and Linux.
 *
 * The system one was a white strip with the app's name, and under it a second
 * strip of menus, neither in the app's design. The window now draws its own:
 * one dark row holding File, Edit, View, Output and Help (the renderer's
 * TitleBar.tsx, built from the application menu itself), with the system's
 * minimise, maximise and close buttons laid over its right end in the app's
 * colours (windows.ts). A Mac keeps its menus at the top of the screen, and
 * its window buttons sit in the header already.
 */

/** Height of the row, which the system's window buttons match. */
export const TITLE_BAR_HEIGHT = 32

/** The window buttons' colours: the row's background, and the glyphs on it. */
export const titleBarColors = (theme: 'dark' | 'light'): { color: string; symbolColor: string } =>
  theme === 'light' ? { color: '#ffffff', symbolColor: '#525252' } : { color: '#000000', symbolColor: '#a1a1a1' }

/** What the Edit menu's entries do to the thing in front of the operator. */
export type EditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll'

/** One entry of the application menu, as the title bar draws it. */
export interface AppMenuItem {
  label: string
  /** The letter Alt opens it with, from the "&" in its label: F for "&File". */
  mnemonic?: string
  /** Its shortcut as the operator presses it: "Ctrl+Shift+N". */
  accelerator?: string
  type: 'normal' | 'separator' | 'submenu' | 'checkbox' | 'radio'
  checked?: boolean
  enabled: boolean
  /** Where it is in the menu, for app:menuClick. */
  path: number[]
  submenu?: AppMenuItem[]
}

/** The letter Alt opens a menu with: F for "&File", and for "文件(&F)". */
export const menuLetter = (label: string): string | undefined => /&([^&])/.exec(label)?.[1]?.toUpperCase()
