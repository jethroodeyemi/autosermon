import type { Settings } from './types'

/**
 * Whether the local server has work besides the web display: the phone remote
 * (a PIN set), uploads, the HTTP API or network sync all run on it. Turning the
 * web display off stops the server only when none of them is in use.
 */
export const serverNeededBesidesDisplay = (net: Settings['network']): boolean =>
  net.remoteMedia.enabled || net.remote.pin.trim().length > 0 || net.api.enabled || net.syncMode !== 'off'
