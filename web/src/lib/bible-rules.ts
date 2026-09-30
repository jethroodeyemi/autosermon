/**
 * The Bible store's rules, with nothing attached: no database, no Stripe.
 *
 * lib/bibles.ts applies them for the routes and the workspace, and the owner's
 * scripts (scripts/bible-product.mjs) bundle this file to apply the very same
 * ones — so "on sale" means one thing whether a page or a script asks.
 */

/** The app's id rule: uppercase letters and digits, at most 12. */
export const bibleId = (raw: unknown): string =>
  String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12)

/** The product fields that decide whether it may be sold. */
export interface SaleFields {
  licensedAt: Date | null
  price: number | null
  currency: string
  royaltyBps: number
  royaltyFixed: number
  copyright: string
  storageKey: string | null
  textSha256: string | null
}

/**
 * What stops a product being sold; empty when nothing does.
 *
 * Every one of these is a condition of selling a copyrighted translation at
 * all: the publisher's licence, a price, the royalty the licence sets, the
 * copyright notice it requires, and the publisher's own text to deliver.
 */
export function saleProblems(p: SaleFields): string[] {
  const out: string[] = []
  if (!p.licensedAt) out.push('no licence is recorded')
  if (!p.price || p.price <= 0) out.push('no price')
  if (!/^[a-z]{3}$/.test(p.currency)) out.push('no currency')
  if (p.royaltyBps <= 0 && p.royaltyFixed <= 0) out.push('no royalty terms')
  if (!p.copyright.trim()) out.push('no copyright notice')
  if (!p.storageKey || !p.textSha256) out.push('no text uploaded')
  return out
}

/** Switched on by the owner, with nothing missing. Both, every time. */
export const purchasable = (p: SaleFields & { onSale: boolean }): boolean => p.onSale && saleProblems(p).length === 0

export type PurchaseStatus = 'PAID' | 'REFUNDED' | 'REVOKED'

/** What an organization holds for one translation. */
export type Licence = 'owned' | 'refunded' | 'revoked' | 'none'

/**
 * One paid purchase is ownership, whatever else happened: a church that was
 * refunded once and bought again owns it. Refunded and revoked are reported
 * only when nothing paid is left, because the app removes the translation on
 * exactly those two answers.
 */
export function licenceOf(purchases: ReadonlyArray<{ status: PurchaseStatus }>): Licence {
  if (purchases.some((p) => p.status === 'PAID')) return 'owned'
  if (purchases.some((p) => p.status === 'REVOKED')) return 'revoked'
  if (purchases.some((p) => p.status === 'REFUNDED')) return 'refunded'
  return 'none'
}

/** "$12.99". Every currency sold here has two decimal places. */
export function formatPrice(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(minor / 100)
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency.toUpperCase()}`
  }
}
