/**
 * Creates (or re-finds) the Stripe products, prices and webhook this app needs.
 *
 * Idempotent: every object is looked up by a stable `lookup_key` or metadata
 * tag before anything is created, so running it twice changes nothing. That
 * matters because it is the only sane way to keep a test and a live account in
 * step without hand-copying ids.
 *
 * Prices come from the PlanTier table, the tiers the site sells, when
 * DATABASE_URL can reach it; otherwise from the tiers as they were seeded
 * (web/src/lib/plan-seed.ts). Nothing about money is written twice.
 *
 *   node scripts/stripe-setup.mjs            # create/verify, print the ids
 *   node scripts/stripe-setup.mjs --webhook  # also register the webhook endpoint,
 *                                            # or add missing events to it
 *   ... --prod                               # the live account, from web/.env.production
 *
 * DATABASE_URL is read from the same file, or the environment (which wins):
 *   DATABASE_URL=... node scripts/stripe-setup.mjs --prod
 *
 * An existing price's amount is never changed, because Stripe cannot change
 * one: the script warns when it differs from the tier. A price found without
 * the autosermon_plan tag is given it, because once its lookup key moves to a
 * newer price the tag is how the webhook still knows which tier the churches
 * billed on it are paying for. To change a tier's price, run this first, then
 * create the new price in Stripe with the tier's lookup key
 * (transfer_lookup_key moves it), then update the row; checkout refuses while
 * the two disagree, and churches already paying stay on their old price.
 *
 * It also reads the customer portal's settings, and warns when they let a
 * church switch to a tier that is switched off. Stripe's portal decides that
 * from its own product list, not from PlanTier.
 *
 * Bible translations need no Stripe products or prices: their checkout sends
 * the price from the database (scripts/bible-product.mjs), so the only Stripe
 * setting they need is the two extra webhook events --webhook adds.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadShared } from './lib/bundle.mjs'
import { databaseHost, loadEnv, prismaFor } from './lib/env.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ENV = join(ROOT, process.argv.includes('--prod') ? '.env.production' : '.env')

/** Reads .env without pulling in a dependency; values may be quoted. */
function env() {
  const out = {}
  for (const line of readFileSync(ENV, 'utf8').split(String.fromCharCode(10))) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const at = t.indexOf('=')
    if (at <= 0) continue
    out[t.slice(0, at).trim()] = t.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

const cfg = env()
const KEY = cfg.STRIPE_SECRET_KEY
if (!KEY) {
  console.error(`STRIPE_SECRET_KEY is not set in ${ENV}`)
  process.exit(1)
}

const api = async (path, body, method) => {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      authorization: `Bearer ${KEY}`,
      ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {})
    },
    body: body ? new URLSearchParams(body) : undefined
  })
  const json = await res.json()
  if (json.error) throw new Error(`${path}: ${json.error.message}`)
  return json
}

/*
 * The paid tiers, in every billing period each one offers.
 *
 * A tier's row holds its lookup keys and its figures in cents (the yearly one
 * for the whole year), so what Stripe charges is what the pricing page quotes.
 * Both periods are created together: the site offers a yearly option, and an
 * offer with no price behind it fails at checkout. A tier switched off still
 * gets its prices checked, because its churches go on renewing on them.
 */
const shared = await loadShared(['planSeed', 'planRules'])

async function tiers() {
  const loaded = loadEnv()
  if (loaded.env.DATABASE_URL) {
    const prisma = await prismaFor(loaded)
    try {
      const rows = await prisma.planTier.findMany({ orderBy: { sortOrder: 'asc' } })
      console.log(`Tiers from the database at ${databaseHost(loaded)}.`)
      return rows
    } catch (err) {
      const reason = String(err instanceof Error ? err.message : err).trim().split(String.fromCharCode(10)).pop()
      console.warn(`Could not read the tiers at ${databaseHost(loaded)} (${reason}); using the seeded ones.`)
    } finally {
      await prisma.$disconnect()
    }
  }
  console.log('Tiers from web/src/lib/plan-seed.ts.')
  return shared.PLAN_SEED
}

const TIERS = []
for (const tier of await tiers()) {
  if (tier.quoted || !tier.stripeLookupMonthly) continue
  // The webhook could only record a church paying for it as Free, so it gets no prices.
  if (!shared.isBillable(tier.id)) {
    console.warn(`Skipping ${tier.id}: a subscription cannot record it yet, so it can only be quoted.`)
    continue
  }
  TIERS.push(tier)
}

const money = (cents, currency) => `${(cents / 100).toFixed(cents % 100 ? 2 : 0)} ${currency.toUpperCase()}`

const ids = {}
/** Each price found or made, by id: which tier and period it bills. */
const priceTiers = new Map()

/** The product a tier's prices hang off, created once and reused. */
async function productFor(tier) {
  const products = await api('/products?limit=100')
  const found = products.data.find((p) => p.metadata?.autosermon_plan === tier.id)
  if (found) return found
  const created = await api('/products', {
    name: `AutoSermon ${tier.name}`,
    'metadata[autosermon_plan]': tier.id
  })
  console.log(`created product ${created.id} (AutoSermon ${tier.name})`)
  return created
}

for (const tier of TIERS) {
  for (const period of ['monthly', 'yearly']) {
    const lookup = period === 'yearly' ? tier.stripeLookupYearly : tier.stripeLookupMonthly
    const cents = period === 'yearly' ? tier.priceYearly : tier.priceMonthly
    // A tier that bills monthly only has no yearly key, and needs no yearly price.
    if (!lookup || cents === null) continue
    const interval = period === 'yearly' ? 'year' : 'month'
    const per = period === 'yearly' ? 'yr' : 'mo'

    // A price carries its plan in metadata, which is what the webhook maps back.
    const found = await api(`/prices?lookup_keys[]=${lookup}&limit=1&expand[]=data.product`)
    let price = found.data[0]

    if (!price) {
      const product = await productFor(tier)
      price = await api('/prices', {
        product: product.id,
        currency: tier.currency,
        unit_amount: String(cents),
        'recurring[interval]': interval,
        lookup_key: lookup,
        'metadata[autosermon_plan]': tier.id,
        'metadata[autosermon_period]': period
      })
      console.log(`created price ${price.id} (${tier.name} ${money(cents, tier.currency)}/${per})`)
    } else {
      console.log(`found price ${price.id} (${tier.name} ${period})`)
      const tag = price.metadata?.autosermon_plan
      if (!tag) {
        // A price's amount cannot change, but its metadata can, and metadata never affects billing.
        await api(`/prices/${price.id}`, {
          'metadata[autosermon_plan]': tier.id,
          'metadata[autosermon_period]': period
        })
        console.log(`  tagged it autosermon_plan=${tier.id}, so it still maps to ${tier.name} once its lookup key moves`)
      } else if (tag !== tier.id) {
        console.warn(
          `  WARNING: it is tagged autosermon_plan=${tag}, but its lookup key belongs to ${tier.id}. ` +
            'The webhook trusts the tag: correct one of them in Stripe.'
        )
      }
      if (price.unit_amount !== cents || price.currency !== tier.currency) {
        console.warn(
          `  WARNING: Stripe charges ${money(price.unit_amount, price.currency)} but the tier says ${money(cents, tier.currency)}. ` +
            'Checkout refuses this tier until they agree: move the lookup key to a price that matches, or correct the row.'
        )
      }
      if (price.recurring?.interval !== interval || (price.recurring?.interval_count ?? 1) !== 1) {
        console.warn(
          `  WARNING: ${lookup} bills every ${price.recurring?.interval_count ?? 1} ${price.recurring?.interval}, not every ${interval}. ` +
            'Archive it in Stripe and re-run.'
        )
      }
    }
    ids[`${tier.id}_${period}`] = price.id
    priceTiers.set(price.id, { tier, period })
  }
}

/* ---------------------------------------------------------- customer portal */

/*
 * Read only. A tier switched off is refused at checkout, but the portal lets a
 * paying church switch to any price its own settings list, so a switched-off
 * tier's prices have to come off that list by hand.
 */
try {
  const portal = (await api('/billing_portal/configurations?is_default=true&limit=1')).data[0]
  const update = portal?.features?.subscription_update
  if (!portal) {
    console.log('')
    console.log('No customer portal settings saved yet.')
  } else if (!update?.enabled) {
    console.log('')
    console.log('The customer portal does not let churches switch plans.')
  } else {
    const listed = new Set((update.products ?? []).flatMap((p) => p.prices ?? []))
    console.log('')
    for (const [id, { tier, period }] of priceTiers) {
      if (!tier.active && listed.has(id)) {
        console.warn(
          `WARNING: the customer portal still offers ${tier.name} ${period} (${id}), which is switched off. ` +
            'Take it off the products under Settings, Billing, Customer portal in the Stripe Dashboard.'
        )
      } else if (tier.active && !listed.has(id)) {
        console.log(`note: the customer portal does not offer ${tier.name} ${period} (${id}) as a plan to switch to.`)
      }
    }
  }
} catch (err) {
  console.warn(`Could not read the customer portal settings: ${err instanceof Error ? err.message : err}`)
}

/* ---------------------------------------------------------------- webhook */

if (process.argv.includes('--webhook')) {
  const base = (cfg.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '')
  const url = `${base}/api/webhooks/stripe`

  if (/localhost|127\.0\.0\.1/.test(base)) {
    console.log('')
    console.log(`Stripe cannot reach ${base}, so no endpoint was registered.`)
    console.log('For local testing run:  stripe listen --forward-to localhost:3000/api/webhooks/stripe')
    console.log('and put the whsec_… it prints into STRIPE_WEBHOOK_SECRET.')
    console.log('Re-run this with --webhook once NEXT_PUBLIC_APP_URL is a public address.')
  } else {
    /*
     * Every event the handler acts on. The last two are the Bible store's: a
     * translation paid by a delayed method completes later, and a refund is
     * what takes a translation back off a church's computers.
     */
    const EVENTS = [
      'checkout.session.completed',
      'customer.subscription.updated',
      'customer.subscription.deleted',
      'checkout.session.async_payment_succeeded',
      'charge.refunded'
    ]
    const eventFields = Object.fromEntries(EVENTS.map((name, i) => [`enabled_events[${i}]`, name]))
    const existing = await api('/webhook_endpoints?limit=100')
    const already = existing.data.find((e) => e.url === url)
    if (already) {
      console.log(`webhook already registered: ${already.id} -> ${url}`)
      const missing = EVENTS.filter((name) => !already.enabled_events.includes(name) && !already.enabled_events.includes('*'))
      if (missing.length) {
        // Updating the events keeps the endpoint and its signing secret.
        await api(`/webhook_endpoints/${already.id}`, eventFields)
        console.log(`  added events: ${missing.join(', ')}`)
      }
      console.log('Stripe only reveals a signing secret at creation. Delete it in the dashboard and')
      console.log('re-run if you need a fresh one.')
    } else {
      const hook = await api('/webhook_endpoints', {
        url,
        ...eventFields,
        description: 'AutoSermon subscription sync'
      })
      console.log(`created webhook ${hook.id} -> ${url}`)
      if (hook.secret) {
        const text = readFileSync(ENV, 'utf8')
        const next = text.includes('STRIPE_WEBHOOK_SECRET=')
          ? text.replace(/STRIPE_WEBHOOK_SECRET=.*/, `STRIPE_WEBHOOK_SECRET="${hook.secret}"`)
          : `${text}${String.fromCharCode(10)}STRIPE_WEBHOOK_SECRET="${hook.secret}"${String.fromCharCode(10)}`
        writeFileSync(ENV, next)
        console.log(`wrote STRIPE_WEBHOOK_SECRET into web/${basename(ENV)}`)
      }
    }
  }
}

console.log('')
console.log('Price ids:')
for (const [key, id] of Object.entries(ids)) console.log(`  ${key.padEnd(18)} ${id}`)
console.log('')
console.log('These are resolved at runtime by lookup_key, so nothing needs pasting anywhere.')
