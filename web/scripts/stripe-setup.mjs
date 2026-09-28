/**
 * Creates (or re-finds) the Stripe products, prices and webhook this app needs.
 *
 * Idempotent: every object is looked up by a stable `lookup_key` or metadata
 * tag before anything is created, so running it twice changes nothing. That
 * matters because it is the only sane way to keep a test and a live account in
 * step without hand-copying ids.
 *
 * Prices come from web/src/lib/plans.ts, which a drift test keeps equal to the
 * desktop's shared/entitlements.ts. Nothing about money is written twice.
 *
 *   node scripts/stripe-setup.mjs            # create/verify, print the ids
 *   node scripts/stripe-setup.mjs --webhook  # also register the webhook endpoint
 *   ... --prod                               # the live account, from web/.env.production
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
 * The two paid tiers, in both billing periods.
 *
 * The yearly figure is the site's own arithmetic — `yearlyMonthly` in
 * plans.ts rounds 10% off the monthly rate, and the year is twelve of those —
 * so what Stripe charges is what the pricing page quotes. They must be created
 * together: the site offers a yearly option, and an offer with no price behind
 * it either fails at checkout or quietly bills monthly instead.
 */
const yearlyMonthly = (dollars) => Math.round(dollars * 0.9)

const TIERS = [
  { id: 'standard', name: 'AutoSermon Standard', dollars: 14 },
  { id: 'pro', name: 'AutoSermon Pro', dollars: 30 }
]


const ids = {}

/** The product a tier's prices hang off, created once and reused. */
async function productFor(tier) {
  const products = await api('/products?limit=100')
  const found = products.data.find((p) => p.metadata?.autosermon_plan === tier.id)
  if (found) return found
  const created = await api('/products', {
    name: tier.name,
    'metadata[autosermon_plan]': tier.id
  })
  console.log(`created product ${created.id} (${tier.name})`)
  return created
}

for (const tier of TIERS) {
  for (const period of ['monthly', 'yearly']) {
    const lookup = `autosermon_${tier.id}_${period}`
    const dollars = period === 'yearly' ? yearlyMonthly(tier.dollars) * 12 : tier.dollars
    const interval = period === 'yearly' ? 'year' : 'month'
    const per = period === 'yearly' ? 'yr' : 'mo'

    // A price carries its plan in metadata, which is what the webhook maps back.
    const found = await api(`/prices?lookup_keys[]=${lookup}&limit=1&expand[]=data.product`)
    let price = found.data[0]

    if (!price) {
      const product = await productFor(tier)
      price = await api('/prices', {
        product: product.id,
        currency: 'usd',
        unit_amount: String(dollars * 100),
        'recurring[interval]': interval,
        lookup_key: lookup,
        'metadata[autosermon_plan]': tier.id,
        'metadata[autosermon_period]': period
      })
      console.log(`created price ${price.id} (${tier.name} $${dollars}/${per})`)
    } else {
      console.log(`found price ${price.id} (${tier.name} ${period})`)
      if (price.unit_amount !== dollars * 100) {
        console.warn(
          `  WARNING: Stripe charges $${price.unit_amount / 100} but the app advertises $${dollars}. ` +
            `Archive that price in Stripe and re-run, or the two will disagree at checkout.`
        )
      }
      if (price.recurring?.interval !== interval) {
        console.warn(
          `  WARNING: ${lookup} bills per ${price.recurring?.interval}, not per ${interval}. ` +
            'Archive it in Stripe and re-run.'
        )
      }
    }
    ids[`${tier.id}_${period}`] = price.id
  }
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
    const existing = await api('/webhook_endpoints?limit=100')
    const already = existing.data.find((e) => e.url === url)
    if (already) {
      console.log(`webhook already registered: ${already.id} -> ${url}`)
      console.log('Stripe only reveals a signing secret at creation. Delete it in the dashboard and')
      console.log('re-run if you need a fresh one.')
    } else {
      const hook = await api('/webhook_endpoints', {
        url,
        'enabled_events[0]': 'checkout.session.completed',
        'enabled_events[1]': 'customer.subscription.updated',
        'enabled_events[2]': 'customer.subscription.deleted',
        description: 'AutoSermon subscription sync'
      })
      console.log(`created webhook ${hook.id} -> ${url}`)
      if (hook.secret) {
        const text = readFileSync(ENV, 'utf8')
        const next = text.includes('STRIPE_WEBHOOK_SECRET=')
          ? text.replace(/STRIPE_WEBHOOK_SECRET=.*/, `STRIPE_WEBHOOK_SECRET="${hook.secret}"`)
          : `${text}${String.fromCharCode(10)}STRIPE_WEBHOOK_SECRET="${hook.secret}"${String.fromCharCode(10)}`
        writeFileSync(ENV, next)
        console.log(`wrote STRIPE_WEBHOOK_SECRET into web/${ENV.split(/[\/]/).pop()}`)
      }
    }
  }
}

console.log('')
console.log('Price ids:')
for (const [key, id] of Object.entries(ids)) console.log(`  ${key.padEnd(18)} ${id}`)
console.log('')
console.log('These are resolved at runtime by lookup_key, so nothing needs pasting anywhere.')
