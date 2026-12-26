/**
 * What the daily check-in sends, in words an operator reads.
 *
 * One list for the Settings → Account description, so the description cannot
 * say less than the check-in does. A unit test holds its keys equal to the
 * payload's. The country is not sent: the server works it out from the
 * connection when the check-in arrives.
 */
import { tr } from './i18n'

export const CHECK_IN_FIELDS = {
  get installId() { return tr('random ID') },
  get version() { return tr('version') },
  get platform() { return tr('operating system') },
  get arch() { return tr('processor') },
  get source() { return tr('install source') },
  get signedIn() { return tr('signed in or not') }
} as const

/** The server-side addition, named so the description lists it too. */
export const checkInDerived = (): readonly string[] => [tr('country')]

/** "Once a day: random ID, version, ..." for the Account page. */
export const checkInDescription = (): string =>
  tr('Once a day: {fields}', { fields: [...Object.values(CHECK_IN_FIELDS), ...checkInDerived()].join(', ') })
