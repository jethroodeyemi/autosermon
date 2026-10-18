/**
 * The one address the site writes to and from: support, partnerships and the
 * Scale enquiry all land in the same place.
 *
 * Mirrors the desktop's CONTACT_EMAIL (src/shared/entitlements.ts); the drift
 * test in tests/plans.test.ts keeps the two equal. Kept in its own module so
 * the site search, which bundles the page copy, does not bundle the plans too.
 */
export const CONTACT_EMAIL = 'hello@autosermon.app'
