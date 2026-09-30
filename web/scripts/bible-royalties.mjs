/**
 * What is owed to each Bible publisher, as CSV, for the owner to remit.
 *
 *   node scripts/bible-royalties.mjs --prod --from 2026-10 --to 2026-12 > q4.csv
 *   node scripts/bible-royalties.mjs --prod --from 2026-10-01 --to 2026-10-31 --product NIV
 *
 * One row per translation, per calendar month (UTC), per currency, then a
 * `total` row per translation and currency. `--from` and `--to` are months
 * (2026-10) or dates (2026-10-01), both inclusive.
 *
 * Columns:
 *   copies_sold        purchases paid in the month
 *   copies_refunded    purchases refunded in full in the month — counted in
 *                      the month of the refund, since the month of the sale
 *                      has usually been reported already
 *   net_copies         sold − refunded
 *   gross              what the month's sales charged
 *   refunds            what was refunded in the month, full or partial
 *   stripe_fees        Stripe's fees on the month's sales, where the webhook
 *                      could read them; fees_complete says whether every sale
 *                      had one (a fee in another currency is left out)
 *   net                gross − refunds − stripe_fees (--net-before-fees leaves
 *                      the fees in, for a licence that defines net that way)
 *   royalty_owed       net × royalty_percent + royalty_fixed_per_copy × net_copies,
 *                      on the terms recorded now (scripts/bible-product.mjs);
 *                      negative when refunds outweigh sales — a credit
 *   new_installs       computers that first downloaded it in the month
 *
 * Amounts are in the currency's major unit (12.99). The arithmetic is
 * web/src/lib/royalties.ts, which this bundles and the tests check.
 *
 * Reads DATABASE_URL from web/.env, or web/.env.production with --prod, or
 * the environment (which wins). Writes nothing and prints no secret; the CSV
 * goes to stdout (or --out <file>), everything else to stderr.
 */
import { writeFileSync } from 'node:fs'
import { loadShared } from './lib/bundle.mjs'
import { databaseHost, flag, has, loadEnv, prismaFor } from './lib/env.mjs'

const from = flag('from')
const to = flag('to')
if (!from || !to) {
  console.error('usage: node scripts/bible-royalties.mjs [--prod] --from 2026-10 --to 2026-12 [--product NIV] [--out file.csv] [--net-before-fees]')
  process.exit(1)
}

const { parseRange, royaltyRows, toCsv, bibleId } = await loadShared(['royalties', 'rules'])
let range
try {
  range = parseRange(from, to)
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
}
const only = flag('product') ? bibleId(flag('product')) : null

const loaded = loadEnv()
const prisma = await prismaFor(loaded)
try {
  console.error(`Database: ${databaseHost(loaded)}; ${range.start.toISOString().slice(0, 10)} to ${new Date(range.end.getTime() - 1).toISOString().slice(0, 10)}`)
  const productWhere = only ? { id: only } : {}
  const [products, purchases, installs] = await Promise.all([
    prisma.bibleProduct.findMany({ where: productWhere, orderBy: { id: 'asc' } }),
    prisma.biblePurchase.findMany({
      where: {
        ...(only ? { productId: only } : {}),
        OR: [
          { paidAt: { gte: range.start, lt: range.end } },
          { refundedAt: { gte: range.start, lt: range.end } }
        ]
      },
      select: {
        productId: true,
        amount: true,
        currency: true,
        amountRefunded: true,
        status: true,
        stripeFee: true,
        feeCurrency: true,
        paidAt: true,
        refundedAt: true
      }
    }),
    prisma.bibleInstall.findMany({
      where: { ...(only ? { productId: only } : {}), firstAt: { gte: range.start, lt: range.end } },
      select: { productId: true, firstAt: true }
    })
  ])
  if (only && products.length === 0) {
    console.error(`${only} is not in the store.`)
    process.exit(1)
  }

  const rows = royaltyRows(products, purchases, installs, range, { netOfFees: !has('net-before-fees') })
  const csv = toCsv(rows)
  const out = flag('out')
  if (out) {
    writeFileSync(out, csv)
    console.error(`Wrote ${rows.length} row(s) to ${out}`)
  } else {
    process.stdout.write(csv)
  }
  if (rows.some((r) => !r.feesComplete)) {
    console.error('Some sales have no Stripe fee on record (fees_complete = no); their net includes the fee.')
  }
} finally {
  await prisma.$disconnect()
}
