/**
 * Real key presses, for the menu's accelerators.
 *
 * Playwright's keyboard.press sends the key to the page through the debugger
 * protocol, and whether Electron then offers an unhandled key to the
 * application menu is not something to assume. webContents.sendInputEvent
 * goes the way a physical key does: through the renderer, and on to the menu's
 * accelerators when the page does not consume it. A spec that wants "pressing
 * Ctrl+K" uses these.
 */
import type { Page } from '@playwright/test'
import type { Harness } from './helpers'

export type Modifier = 'shift' | 'control' | 'alt' | 'meta'

/** The accelerator name of a key as Electron spells it: 'K', 'Return', 'Comma', 'Plus', 'F11'. */
export type NativeKey = string

/**
 * Presses a key on the main window the way a keyboard does: key down, then up.
 *
 * `char` is the text it types (a field gets a letter from the char event, not
 * from the key down), or null for a key that types nothing.
 */
export async function nativeKey(
  h: Harness,
  keyCode: NativeKey,
  modifiers: Modifier[] = [],
  char: string | null = null
): Promise<void> {
  await h.app.evaluate(
    ({ BrowserWindow, app }, [code, mods, text]) => {
      // A Mac's menu takes its keys only while the app is in front, as it is for any key really pressed.
      if (process.platform === 'darwin') app.focus({ steal: true })
      const win =
        BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'AutoSermon' && !w.isDestroyed()) ??
        BrowserWindow.getAllWindows()[0]
      const wc = win.webContents
      /*
       * A key goes to the window with the focus. On a machine where something
       * else has just taken it (another app, another test run) an accelerator
       * is not offered to the menu at all, so the window takes it back first.
       */
      if (!win.isFocused()) win.focus()
      wc.focus()
      type Mods = Array<'shift' | 'control' | 'alt' | 'meta'>
      wc.sendInputEvent({ type: 'keyDown', keyCode: code as string, modifiers: mods as Mods })
      if (text) wc.sendInputEvent({ type: 'char', keyCode: text as string, modifiers: mods as Mods })
      wc.sendInputEvent({ type: 'keyUp', keyCode: code as string, modifiers: mods as Mods })
    },
    [keyCode, modifiers, char] as const
  )
  // The key goes renderer, then back to the menu, then to whatever the menu does: let it land.
  await new Promise((resolve) => setTimeout(resolve, 150))
}

/** Ctrl on Windows and Linux, Cmd on a Mac: the key a CmdOrCtrl accelerator means. */
export const MOD: Modifier = process.platform === 'darwin' ? 'meta' : 'control'

/** Takes the focus out of any field, so a key is a shortcut and not typing. */
export const blurFocus = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
