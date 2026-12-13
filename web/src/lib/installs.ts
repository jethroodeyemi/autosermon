/**
 * The desktop app's daily anonymous check-in, read and checked.
 *
 * Every copy counts, signed in or not: a random id it made on first run, the
 * version, the operating system, and where it was installed from. The country
 * comes from the request's edge header; the IP address is never read into
 * anything that is kept. What is accepted here is exactly what the privacy
 * notice lists (lib/legal.ts), so anything else in the body is ignored.
 */
import type { DevicePlatform } from '@prisma/client'
import { countryOfAddress } from './geo'

export interface CheckIn {
  installId: string
  appVersion: string
  platform: DevicePlatform | null
  arch: string | null
  source: 'website' | 'store' | 'portable'
  channel: 'main' | 'beta' | 'nightly' | null
  signedIn: boolean
}

/** A copy checks in at most once a day; one sooner than this is not counted again. */
export const CHECK_IN_GAP_MS = 60 * 60 * 1000

/** How long a copy that stopped checking in is kept, as the privacy notice says. */
export const INSTALL_RETENTION_DAYS = 730

const PLATFORMS: Record<string, DevicePlatform> = { darwin: 'MACOS', win32: 'WINDOWS', linux: 'LINUX' }
const ARCHES = new Set(['x64', 'arm64', 'ia32', 'arm'])
const SOURCES = new Set(['website', 'store', 'portable'])
const CHANNELS = new Set(['main', 'beta', 'nightly'])

/** The app's ids are base-36 time, counter and entropy; this is a generous fence around that. */
const INSTALL_ID = /^[A-Za-z0-9_-]{6,64}$/
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/

/** The check-in, or the reason it is refused. */
export function readCheckIn(body: unknown): CheckIn | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Expected a JSON body.' }
  const b = body as Record<string, unknown>
  const installId = typeof b.installId === 'string' ? b.installId.trim() : ''
  if (!INSTALL_ID.test(installId)) return { error: 'installId is not valid.' }
  const appVersion = typeof b.version === 'string' ? b.version.trim() : ''
  if (!VERSION.test(appVersion)) return { error: 'version is not valid.' }
  const pick = <T extends string>(value: unknown, allowed: Set<string>): T | null =>
    typeof value === 'string' && allowed.has(value) ? (value as T) : null
  return {
    installId,
    appVersion,
    platform: typeof b.platform === 'string' ? (PLATFORMS[b.platform] ?? null) : null,
    arch: pick(b.arch, ARCHES),
    source: pick<CheckIn['source']>(b.source, SOURCES) ?? 'website',
    channel: pick<NonNullable<CheckIn['channel']>>(b.channel, CHANNELS),
    signedIn: b.signedIn === true
  }
}

/**
 * The two-letter country the request came from.
 *
 * An edge that names the country (CF-IPCountry) is believed; XX and T1
 * (unknown, Tor) are not countries. The App Platform's Cloudflare edge does
 * not pass that header on (every check-in to 5 Dec 2026 had none), so the
 * client's address, which it does pass as do-connecting-ip, is looked up
 * instead and not kept. X-Forwarded-For is never read: there it holds the
 * platform's own ingress, which would make every church American.
 */
export function countryOf(headers: Headers): string | null {
  const raw = (headers.get('cf-ipcountry') ?? headers.get('x-country-code') ?? '').trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1') return raw
  const address = headers.get('do-connecting-ip') ?? headers.get('cf-connecting-ip') ?? headers.get('true-client-ip')
  return address ? countryOfAddress(address) : null
}
