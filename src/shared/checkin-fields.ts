/**
 * What the daily check-in sends, in words an operator reads.
 *
 * One list for the Settings → Account description, so the description cannot
 * say less than the check-in does. A unit test holds its keys equal to the
 * payload's. The country is not sent: the server works it out from the
 * connection when the check-in arrives.
 */
export const CHECK_IN_FIELDS = {
  installId: 'random ID',
  version: 'version',
  platform: 'operating system',
  arch: 'processor',
  source: 'install source',
  signedIn: 'signed in or not'
} as const

/** The server-side addition, named so the description lists it too. */
export const CHECK_IN_DERIVED = ['country'] as const

/** "Once a day: random ID, version, ..." for the Account page. */
export const checkInDescription = (): string =>
  `Once a day: ${[...Object.values(CHECK_IN_FIELDS), ...CHECK_IN_DERIVED].join(', ')}`
