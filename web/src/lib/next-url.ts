/**
 * Where to land after signing in.
 *
 * `/activate` and the workspace guard both bounce through `/sign-in?next=…`,
 * and the device-activation flow depends on coming back: land the operator on
 * the workspace instead and the short code they were approving is lost.
 *
 * Only same-origin relative paths are accepted. A `next` value is attacker
 * supplied — it arrives in a link someone can send — so anything absolute,
 * protocol-relative, or otherwise off-site is discarded rather than followed.
 */
export const DEFAULT_AFTER_AUTH = '/workspace'

/** Backslash, kept out of the literals below so the intent stays readable. */
const BACKSLASH = String.fromCharCode(92)

export function safeNext(raw: string | null | undefined): string {
  if (!raw) return DEFAULT_AFTER_AUTH
  let value = raw.trim()
  if (!value) return DEFAULT_AFTER_AUTH

  // A single decode: the callers encode once, and decoding twice would let
  // "%252F%252Fevil.com" slip through as "//evil.com".
  try {
    value = decodeURIComponent(value)
  } catch {
    return DEFAULT_AFTER_AUTH
  }

  // Must be a plain path. "//host" is protocol-relative and leaves the site,
  // and some browsers treat a leading slash-backslash the same way.
  if (!value.startsWith('/')) return DEFAULT_AFTER_AUTH
  if (value.startsWith('//') || value.startsWith(`/${BACKSLASH}`)) return DEFAULT_AFTER_AUTH

  // "/https:/evil.com" and friends.
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(value)) return DEFAULT_AFTER_AUTH

  return value
}
