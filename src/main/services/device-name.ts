/**
 * What this computer is called: in the workspace's device list, on the LAN
 * pages and in Settings → Account.
 *
 * Every computer used to sign in as "This computer", the shipped default, so a
 * church with a sound desk and a balcony laptop saw two identical rows and
 * could only tell them apart by platform and last-seen time. The operating
 * system already has a name for the machine; that is the starting point, and
 * the operator can change it.
 */
import { tr } from '../../shared/i18n'
import { hostname } from 'node:os'

/** The name every install shipped with before this; replaced on start-up. */
export const LEGACY_DEVICE_NAME = 'This computer'

/** The longest name the gateway stores (web: device/authorize trims to 80). */
export const DEVICE_NAME_MAX = 60

const PLATFORM_FALLBACK: Record<string, string> = {
  get win32() { return tr('Windows PC') },
  darwin: 'Mac',
  get linux() { return tr('Linux computer') }
}

/** A name as typed or reported, trimmed to something a list can show. */
export function cleanDeviceName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DEVICE_NAME_MAX)
    .trim()
}

/**
 * The computer's own name, made readable.
 *
 * "Jethros-MacBook-Pro.local" becomes "Jethros MacBook Pro", and
 * "DESKTOP-4F3K2L1" becomes "DESKTOP 4F3K2L1". A domain suffix is dropped and
 * hyphens and underscores read as spaces. An empty or unreadable hostname
 * falls back to the platform's name for the machine.
 */
export function computerName(raw?: string, platform: string = process.platform): string {
  let host = ''
  try {
    host = raw ?? hostname()
  } catch {
    host = ''
  }
  const name = cleanDeviceName(host.split('.')[0].replace(/[-_]+/g, ' '))
  return name || PLATFORM_FALLBACK[platform] || tr('Computer')
}
