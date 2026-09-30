/**
 * Royalty arithmetic for licensed Bible translations. Pure, so it is tested
 * directly (tests/bible-store-unit.test.ts) and bundled as-is by
 * scripts/bible-royalties.mjs, which only adds the database read and the CSV.
 *
 * Per translation, per calendar month (UTC), per currency:
 *
 *   copies sold      purchases paid that month
 *   copies refunded  purchases refunded in full that month — counted in the
 *                    month of the refund, because the month of the sale has
 *                    usually been reported and paid already
 *   gross            what those sales charged
 *   refunds          what was refunded that month, full or partial
 *   Stripe fees      the fees on that month's sales, where Stripe reported one
 *   net              gross − refunds − Stripe fees (or gross − refunds with
 *                    `netOfFees: false`, for a licence that defines net that way)
 *   royalty          net × the percentage, plus the fixed amount × (copies sold
 *                    − copies refunded); negative when refunds outweigh sales,
 *                    which is a credit against the next payment
 *
 * All amounts are integers in the currency's minor unit (cents).
 */

export interface RoyaltyProduct {
  id: string
  name: string
  publisher: string
  /** Hundredths of a percent of net: 1250 = 12.5%. */
  royaltyBps: number
  /** Minor units per copy. */
  royaltyFixed: number
}

export interface RoyaltyPurchase {
  productId: string
  amount: number
  currency: string
  amountRefunded: number
  status: 'PAID' | 'REFUNDED' | 'REVOKED'
  stripeFee: number | null
  feeCurrency: string | null
  paidAt: Date
  refundedAt: Date | null
}

export interface RoyaltyInstall {
  productId: string
  firstAt: Date
}

export interface RoyaltyRow {
  product: string
  name: string
  publisher: string
  month: string
  currency: string
  copiesSold: number
  copiesRefunded: number
  gross: number
  refunds: number
  stripeFees: number
  /** False when a sale that month has no fee on record (or one in another currency). */
  feesComplete: boolean
  net: number
  royaltyBps: number
  royaltyFixed: number
  royalty: number
  newInstalls: number
}

/** "2026-10", in UTC: a month is the same month wherever the report is run. */
export const monthKey = (at: Date): string => at.toISOString().slice(0, 7)

/**
 * The reporting window, end exclusive. `from` and `to` are dates
 * (2026-10-01) or whole months (2026-10); `to` is inclusive either way, so
 * `--from 2026-10 --to 2026-12` is the last quarter of 2026.
 */
export function parseRange(from: string, to: string): { start: Date; end: Date } {
  const parse = (raw: string, end: boolean): Date => {
    const s = raw.trim()
    const month = /^(\d{4})-(\d{2})$/.exec(s)
    if (month) {
      const y = Number(month[1])
      const m = Number(month[2]) - 1
      if (m < 0 || m > 11) throw new Error(`"${raw}" is not a month`)
      return new Date(Date.UTC(y, end ? m + 1 : m, 1))
    }
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
    if (day) {
      const at = new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + (end ? 1 : 0)))
      if (Number.isNaN(at.getTime())) throw new Error(`"${raw}" is not a date`)
      return at
    }
    throw new Error(`"${raw}" is not a date (YYYY-MM-DD) or a month (YYYY-MM)`)
  }
  const start = parse(from, false)
  const end = parse(to, true)
  if (end <= start) throw new Error('--to must not be before --from')
  return { start, end }
}

/** Royalty on one month's figures, in minor units, rounded to the nearest unit. */
export const royaltyOwed = (net: number, netCopies: number, p: Pick<RoyaltyProduct, 'royaltyBps' | 'royaltyFixed'>): number =>
  Math.round((net * p.royaltyBps) / 10_000) + p.royaltyFixed * netCopies

const within = (at: Date | null, start: Date, end: Date): at is Date => at !== null && at >= start && at < end

export function royaltyRows(
  products: RoyaltyProduct[],
  purchases: RoyaltyPurchase[],
  installs: RoyaltyInstall[],
  range: { start: Date; end: Date },
  options: { netOfFees?: boolean } = {}
): RoyaltyRow[] {
  const netOfFees = options.netOfFees !== false
  const byKey = new Map<string, RoyaltyRow>()
  const productOf = new Map(products.map((p) => [p.id, p]))

  const row = (product: RoyaltyProduct, month: string, currency: string): RoyaltyRow => {
    const key = `${product.id}|${month}|${currency}`
    let r = byKey.get(key)
    if (!r) {
      r = {
        product: product.id,
        name: product.name,
        publisher: product.publisher,
        month,
        currency,
        copiesSold: 0,
        copiesRefunded: 0,
        gross: 0,
        refunds: 0,
        stripeFees: 0,
        feesComplete: true,
        net: 0,
        royaltyBps: product.royaltyBps,
        royaltyFixed: product.royaltyFixed,
        royalty: 0,
        newInstalls: 0
      }
      byKey.set(key, r)
    }
    return r
  }

  for (const p of purchases) {
    const product = productOf.get(p.productId)
    if (!product) continue
    const currency = p.currency.toLowerCase()
    if (within(p.paidAt, range.start, range.end)) {
      const r = row(product, monthKey(p.paidAt), currency)
      r.copiesSold += 1
      r.gross += p.amount
      if (p.stripeFee !== null && (p.feeCurrency ?? currency).toLowerCase() === currency) r.stripeFees += p.stripeFee
      else r.feesComplete = false
    }
    if (p.amountRefunded > 0 && within(p.refundedAt, range.start, range.end)) {
      const r = row(product, monthKey(p.refundedAt), currency)
      r.refunds += p.amountRefunded
      if (p.status === 'REFUNDED') r.copiesRefunded += 1
    }
  }

  // Installs are reported beside the money, in whichever currency rows the
  // month already has; a month with installs and no sales gets its own row.
  for (const i of installs) {
    const product = productOf.get(i.productId)
    if (!product || !within(i.firstAt, range.start, range.end)) continue
    const month = monthKey(i.firstAt)
    const existing = [...byKey.values()].find((r) => r.product === product.id && r.month === month)
    ;(existing ?? row(product, month, '')).newInstalls += 1
  }

  for (const r of byKey.values()) {
    r.net = r.gross - r.refunds - (netOfFees ? r.stripeFees : 0)
    r.royalty = royaltyOwed(r.net, r.copiesSold - r.copiesRefunded, r)
  }

  return [...byKey.values()].sort((a, b) =>
    a.product === b.product ? (a.month === b.month ? a.currency.localeCompare(b.currency) : a.month.localeCompare(b.month)) : a.product.localeCompare(b.product)
  )
}

/** Minor units as a plain decimal: 1299 -> "12.99", -50 -> "-0.50". */
export const money = (minor: number): string => {
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

const CSV_HEADER = [
  'product',
  'name',
  'publisher',
  'month',
  'currency',
  'copies_sold',
  'copies_refunded',
  'net_copies',
  'gross',
  'refunds',
  'stripe_fees',
  'fees_complete',
  'net',
  'royalty_percent',
  'royalty_fixed_per_copy',
  'royalty_owed',
  'new_installs'
]

const cell = (value: string | number): string => {
  const s = String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The report as CSV, one row per translation per month, with a total per translation and currency. */
export function toCsv(rows: RoyaltyRow[]): string {
  const lines = [CSV_HEADER.join(',')]
  const line = (r: RoyaltyRow): string =>
    [
      r.product,
      r.name,
      r.publisher,
      r.month,
      r.currency.toUpperCase(),
      r.copiesSold,
      r.copiesRefunded,
      r.copiesSold - r.copiesRefunded,
      money(r.gross),
      money(r.refunds),
      money(r.stripeFees),
      r.feesComplete ? 'yes' : 'no',
      money(r.net),
      (r.royaltyBps / 100).toFixed(2),
      money(r.royaltyFixed),
      money(r.royalty),
      r.newInstalls
    ]
      .map(cell)
      .join(',')

  const totals = new Map<string, RoyaltyRow>()
  for (const r of rows) {
    lines.push(line(r))
    const key = `${r.product}|${r.currency}`
    const t = totals.get(key)
    if (!t) totals.set(key, { ...r, month: 'total' })
    else {
      t.copiesSold += r.copiesSold
      t.copiesRefunded += r.copiesRefunded
      t.gross += r.gross
      t.refunds += r.refunds
      t.stripeFees += r.stripeFees
      t.feesComplete = t.feesComplete && r.feesComplete
      t.net += r.net
      t.royalty += r.royalty
      t.newInstalls += r.newInstalls
    }
  }
  for (const t of totals.values()) lines.push(line(t))
  return `${lines.join('\n')}\n`
}
