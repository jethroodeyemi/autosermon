import { useEffect } from 'react'

/*
 * While a Set button waits for a key (Settings → Hotkeys and Songs & lyrics),
 * the next key is the answer, whatever else it is a shortcut for. The title
 * bar opens its menus on Alt and a letter before the page hears it, so Alt+F
 * could not be recorded and opened the File menu while the page still waited.
 */
const FLAG = 'data-key-capture'

/** Whether a Set button is waiting for a key. */
export const keyCaptureActive = (): boolean => document.documentElement.hasAttribute(FLAG)

/** Marks the window as waiting for a key for as long as `armed` is true. */
export function useKeyCapture(armed: boolean): void {
  useEffect(() => {
    if (!armed) return
    document.documentElement.setAttribute(FLAG, '')
    return () => document.documentElement.removeAttribute(FLAG)
  }, [armed])
}
