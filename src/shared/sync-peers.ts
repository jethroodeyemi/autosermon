/**
 * The addresses of the other AutoSermons a desk syncs with.
 *
 * One reading of an address serves both sides: main opens the link from it and
 * the Network page decides whether an address can be added. A peer typed as
 * "10.0.0.4", "10.0.0.4:9876", "http://10.0.0.4:9876" or "ws://host/ws" all
 * mean the same sync link, so they are one peer.
 */

/**
 * A host name or address as it can appear in a URL.
 *
 * Checked by hand because the page and main parse URLs differently: Chromium
 * keeps "not an address" as a host with %20 in it, Node refuses it.
 */
import { tr } from './i18n'
const HOST = /^(?:[\w-]+(?:\.[\w-]+)*|\[[0-9a-f:.]+\])$/i

/** "10.0.0.4" / "http://10.0.0.4:9876" / "ws://host/ws" all end up as a /ws URL. */
export const peerWsUrl = (peer: string, defaultPort: number): string | null => {
  // A settings file can hold anything; an entry that is not text is not an address.
  if (typeof peer !== 'string') return null
  const raw = peer.trim()
  if (!raw) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `ws://${raw}`
  try {
    const url = new URL(withScheme.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:'))
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return null
    if (!HOST.test(url.hostname)) return null
    if (url.port === '0') return null
    if (!url.port) url.port = String(defaultPort)
    url.pathname = '/ws'
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

export type PeerCheck = { ok: true; entry: string } | { ok: false; why: 'empty' | 'invalid' | 'duplicate'; reason: string }

/**
 * Whether `typed` can be added to `existing`, and the entry to store.
 *
 * An address that is not a host, a port outside 1-65535, and an address that
 * is already listed (however it was spelled) are refused with a short reason.
 */
export function checkPeer(typed: string, existing: readonly string[], defaultPort: number): PeerCheck {
  const entry = typed.trim()
  if (!entry) return { ok: false, why: 'empty', reason: tr('Enter an address') }
  const url = peerWsUrl(entry, defaultPort)
  if (!url) return { ok: false, why: 'invalid', reason: tr('Not a valid address') }
  if (existing.some((other) => peerWsUrl(other, defaultPort) === url)) return { ok: false, why: 'duplicate', reason: tr('Already in the list') }
  return { ok: true, entry }
}
