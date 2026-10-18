/**
 * A stand-in AutoSermon gateway for the Cloud AI specs.
 *
 * Serves the routes the desktop app calls for Cloud AI — the device refresh,
 * the entitlement snapshot, /api/v1/ai/models and /api/v1/ai/chat — from a
 * local server, so the app can be driven signed in without a real account and
 * without a single request reaching the site or DigitalOcean. The chat route
 * answers like the real one: an OpenAI-shaped completion plus the credits it
 * cost and the window's new total, or the refusal a test asks for, in the
 * gateway's `{ ok: false, error, code }` shape.
 *
 * Also answers /v1/chat/completions as a plain OpenAI-compatible provider, so
 * a spec can connect the church's "own key" to the same process and see which
 * of the two a request went to.
 *
 * And the Bible store: the catalogue (/api/v1/bibles), checkout and the text
 * route, in the gateway's shapes. It sells one translation, TST — a few
 * public-domain KJV chapters relabelled (fixtures/tst-bible.json) — and lists
 * the six licensed translations as not on sale, exactly as the real store does
 * until a publisher's licence is in place. `bibles.own` and `bibles.refund`
 * stand in for the Stripe webhook.
 *
 * And the plan table: /api/v1/plans answers with `plans` once a spec sets it,
 * and /api/v1/me then names its version and carries `planDetail` when that is
 * set. Left unset, the route is missing and answers a 404 page, as a server
 * from before the plan table does.
 */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AccountState, PlanId } from '../../src/shared/entitlements'
import { PLANS, PLAN_IDS } from '../../src/shared/entitlements'
import { wirePlan, type WirePlan } from '../../src/shared/plan-catalog'

/**
 * The tiers as the gateway serves them from its seeded rows: the bundled
 * table in the wire shape, with Standard carrying the Recommended badge.
 */
export const seededPlans = (): WirePlan[] =>
  PLAN_IDS.map((id) => ({ ...wirePlan(PLANS[id]), featured: id === 'standard' }))

export interface CloudChat {
  path: string
  auth: string
  /** The `x-autosermon-feature` header, when the request named a plan feature. */
  feature: string | null
  body: Record<string, unknown>
}

/** One translation as the store's catalogue lists it. */
export interface StandInBible {
  id: string
  name: string
  publisher: string
  language: string
  copyright: string
  price: number | null
  currency: string
  onSale: boolean
  deviceLimit: number | null
}

export interface StandInBibleStore {
  catalogue: StandInBible[]
  /** What each church holds; this stand-in serves one church. */
  licences: Record<string, 'owned' | 'refunded' | 'revoked' | 'none'>
  /** Every checkout the app started, with the bearer it sent. */
  checkouts: Array<{ id: string; auth: string }>
  /** Every text download, with the bearer it sent and the answer. */
  downloads: Array<{ id: string; auth: string; status: number }>
  /** What the webhook does on a paid checkout. */
  own: (id: string) => void
  /** What the webhook does on a full refund. */
  refund: (id: string) => void
}

/** The fixture's text, as the owner's upload would store it. */
export const TST_TEXT = readFileSync(join(__dirname, 'fixtures', 'tst-bible.json'), 'utf8')
export const TST_NOTICE = 'Test Translation. Public-domain King James text relabelled for tests.'
export const TST_CHECKOUT = 'https://checkout.stripe.test/pay/TST'

const standInCatalogue = (): StandInBible[] => [
  ...[
    ['NKJV', 'New King James Version', 'Thomas Nelson (HarperCollins Christian Publishing)'],
    ['NIV', 'New International Version', 'Biblica'],
    ['NLT', 'New Living Translation', 'Tyndale House Publishers'],
    ['MSG', 'The Message', 'NavPress'],
    ['AMP', 'Amplified Bible', 'The Lockman Foundation'],
    ['AMPC', 'Amplified Bible, Classic Edition', 'The Lockman Foundation']
  ].map(([id, name, publisher]) => ({
    id,
    name,
    publisher,
    language: 'en',
    copyright: '',
    price: null,
    currency: 'usd',
    onSale: false,
    deviceLimit: null
  })),
  {
    id: 'TST',
    name: 'Test Translation',
    publisher: 'Test House',
    language: 'en',
    copyright: TST_NOTICE,
    price: 100,
    currency: 'usd',
    onSale: true,
    deviceLimit: 2
  }
]

export interface CloudGateway {
  url: string
  /** The stand-in Bible store. */
  bibles: StandInBibleStore
  /** The bearer the stand-in issues on refresh; Cloud requests must carry it. */
  token: string
  /** What /api/v1/me answers with. Change it, then `account:refresh`. */
  snapshot: { email: string; plan: PlanId; active: boolean; usage: AccountState['usage'] }
  /**
   * What /api/v1/plans answers with, and the version /me names. Unset, the
   * route answers a 404 page, as a server from before the plan table does.
   */
  plans?: { version: string; plans: WirePlan[] }
  /** Sent on /api/v1/me as `planDetail` when set. */
  planDetail?: WirePlan
  /** How many times the app has asked for /api/v1/plans. */
  plansRead: number
  /** Every Cloud AI request, in order. */
  chats: CloudChat[]
  /** Every request to the own-key provider route. */
  ownKey: CloudChat[]
  /** Every body the app reported to /api/v1/me. */
  reports: Array<Record<string, unknown>>
  /** Every checkout and billing-portal url the app asked for. */
  billing: Array<{ kind: 'checkout' | 'portal'; plan?: string }>
  /** Credits each answered Cloud request costs. */
  charge: number
  /** The next Cloud request is refused with this status and sentence. */
  refuseNext: (status: number, error: string, code?: string) => void
  /**
   * Answers Cloud chat requests in place of the canned answer: a spec that
   * wants a real model behind the stand-in (the assistant's live evaluation)
   * forwards the body here. Its credits are what it reports, not `charge`.
   */
  chat?: (body: Record<string, unknown>) => Promise<{ status: number; json: Record<string, unknown>; credits?: number }>
  close: () => Promise<void>
}

const ANSWER = 'Grace upon grace, from the stand-in gateway.'

export async function startCloudGateway(plan: PlanId = 'standard'): Promise<CloudGateway> {
  const token = `stand-in-access-${Date.now()}`
  let refusal: { status: number; error: string; code: string } | null = null

  const gw: CloudGateway = {
    url: '',
    bibles: {
      catalogue: standInCatalogue(),
      licences: {},
      checkouts: [],
      downloads: [],
      own(id) {
        this.licences[id] = 'owned'
      },
      refund(id) {
        this.licences[id] = 'refunded'
      }
    },
    token,
    snapshot: {
      email: 'cloud-ai@church.test',
      plan,
      active: true,
      usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
    },
    plansRead: 0,
    chats: [],
    ownKey: [],
    reports: [],
    billing: [],
    charge: 3,
    refuseNext(status, error, code = 'refused') {
      refusal = { status, error, code }
    },
    close: async () => undefined
  }

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]
      const auth = String(req.headers.authorization ?? '')
      let body: Record<string, unknown> = {}
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
      } catch {
        body = {}
      }
      const json = (code: number, value: unknown): void => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      const completion = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
        id: 'chatcmpl-stand-in',
        object: 'chat.completion',
        model: 'stand-in',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: ANSWER } }],
        usage: { prompt_tokens: 900, completion_tokens: 30, total_tokens: 930 },
        ...extra
      })

      if (path.endsWith('/api/v1/device/refresh')) return json(200, { accessToken: token, expiresIn: 3600 })
      if (path.endsWith('/api/v1/device/revoke')) return json(200, { ok: true })
      if (path.endsWith('/api/v1/me')) {
        gw.reports.push(body)
        // A ledger, like the real one: reported offline usage is added.
        gw.snapshot.usage.credits += Number(body.usedCredits ?? 0)
        gw.snapshot.usage.minutes += Number(body.usedMinutes ?? 0)
        return json(200, {
          ...gw.snapshot,
          ...(gw.planDetail ? { planDetail: gw.planDetail } : {}),
          ...(gw.plans ? { catalogVersion: gw.plans.version } : {})
        })
      }
      if (path.endsWith('/api/v1/plans')) {
        gw.plansRead += 1
        if (gw.plans) return json(200, { ok: true, version: gw.plans.version, plans: gw.plans.plans })
        // Next's own not-found page, which is what a server from before the plan table answers.
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
        res.end('<!DOCTYPE html><html><head><title>404: This page could not be found.</title></head><body></body></html>')
        return
      }

      if (path.endsWith('/api/v1/ai/models') || path.endsWith('/api/v1/ai/chat')) {
        if (auth !== `Bearer ${token}`) return json(401, { ok: false, error: 'Sign in again to use AutoSermon Cloud.' })
        if (path.endsWith('/models')) {
          return json(200, { object: 'list', data: [{ id: 'autosermon', name: 'AutoSermon Cloud', vision: true }] })
        }
        const feature = req.headers['x-autosermon-feature']
        gw.chats.push({ path, auth, feature: typeof feature === 'string' ? feature : null, body })
        if (refusal) {
          const r = refusal
          refusal = null
          return json(r.status, { ok: false, error: r.error, code: r.code })
        }
        if (gw.chat) {
          const forward = gw.chat
          void forward(body)
            .then((answer) => {
              if (answer.status !== 200) return json(answer.status, answer.json)
              const charged = answer.credits ?? gw.charge
              gw.snapshot.usage.credits += charged
              json(200, {
                ...answer.json,
                autosermon: { credits: charged, used: gw.snapshot.usage.credits, allowance: PLANS[gw.snapshot.plan].limits.aiCredits }
              })
            })
            .catch(() => json(502, { ok: false, error: 'The stand-in could not reach the model.', code: 'upstream' }))
          return
        }
        gw.snapshot.usage.credits += gw.charge
        return json(
          200,
          completion({
            autosermon: {
              credits: gw.charge,
              used: gw.snapshot.usage.credits,
              allowance: PLANS[gw.snapshot.plan].limits.aiCredits
            }
          })
        )
      }

      /* ------------------------------------------------------ Bible store */

      const signedIn = auth === `Bearer ${token}`
      const store = gw.bibles
      if (path.endsWith('/api/v1/bibles')) {
        return json(200, {
          ok: true,
          signedIn,
          translations: store.catalogue.map((t) => {
            const licence = store.licences[t.id] ?? 'none'
            return {
              ...t,
              price: t.onSale ? t.price : null,
              ...(signedIn ? { licence, owned: licence === 'owned' } : {})
            }
          })
        })
      }
      if (path.endsWith('/api/v1/bibles/checkout')) {
        if (!signedIn) return json(401, { ok: false, error: 'This device is signed out.', code: 'signed_out' })
        const id = String(body.id ?? '').toUpperCase()
        const entry = store.catalogue.find((t) => t.id === id)
        if (!entry) return json(404, { ok: false, error: 'That translation is not in the store.', code: 'not_found' })
        if (!entry.onSale) return json(409, { ok: false, error: 'That translation is not available yet.', code: 'not_on_sale' })
        if (store.licences[id] === 'owned') {
          return json(409, { ok: false, error: 'Your church already owns that translation.', code: 'owned' })
        }
        store.checkouts.push({ id, auth })
        return json(200, { ok: true, url: `https://checkout.stripe.test/pay/${id}` })
      }
      const wanted = /\/api\/v1\/bibles\/([^/]+)\/text$/.exec(path)
      if (wanted) {
        const id = decodeURIComponent(wanted[1]).toUpperCase()
        const refuse = (status: number, error: string, code: string): void => {
          store.downloads.push({ id, auth, status })
          json(status, { ok: false, error, code })
        }
        if (!signedIn) return refuse(401, 'This device is signed out.', 'signed_out')
        if (store.licences[id] !== 'owned') return refuse(403, 'Your church has not bought that translation.', 'not_owned')
        if (id !== 'TST') return refuse(503, 'That translation cannot be downloaded right now; try again later.', 'unavailable')
        store.downloads.push({ id, auth, status: 200 })
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'x-autosermon-sha256': createHash('sha256').update(TST_TEXT).digest('hex')
        })
        res.end(TST_TEXT)
        return
      }

      /* --------------------------------------------- checkout and billing */

      // As the site answers: a url for the browser, for the account the device token names.
      if (path.endsWith('/api/v1/billing/checkout')) {
        if (!signedIn) return json(401, { ok: false, error: 'This device is signed out.', code: 'signed_out' })
        gw.billing.push({ kind: 'checkout', plan: String(body.plan ?? '') })
        return json(200, { ok: true, url: `https://checkout.stripe.test/plan/${encodeURIComponent(String(body.plan ?? ''))}` })
      }
      if (path.endsWith('/api/v1/billing/portal')) {
        if (!signedIn) return json(401, { ok: false, error: 'This device is signed out.', code: 'signed_out' })
        gw.billing.push({ kind: 'portal' })
        return json(200, { ok: true, url: 'https://billing.stripe.test/portal' })
      }

      if (path.endsWith('/v1/chat/completions')) {
        gw.ownKey.push({ path, auth, feature: null, body })
        return json(200, completion())
      }
      if (path.endsWith('/v1/models')) return json(200, { data: [{ id: 'gpt-4o-mini' }] })
      return json(404, { error: `no route for ${path}` })
    })
  })

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }
  gw.url = `http://127.0.0.1:${port}`
  gw.close = () => new Promise<void>((done) => server.close(() => done()))
  return gw
}

/** The answer every Cloud and own-key request gets from the stand-in. */
export const STAND_IN_ANSWER = ANSWER

/**
 * A profile that starts signed in against the stand-in: the account snapshot
 * and a plaintext refresh token (the form account.ts accepts where no keyring
 * exists). The app then refreshes and syncs with the stand-in at start-up.
 */
export function signedInProfile(gw: CloudGateway): string {
  const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-cloud-'))
  const account: AccountState = { signedIn: true, ...gw.snapshot, usage: { ...gw.snapshot.usage } }
  writeFileSync(
    join(userData, 'account.json'),
    JSON.stringify({ version: 1, account, unreported: { credits: 0, minutes: 0 } }, null, 2),
    'utf8'
  )
  writeFileSync(join(userData, 'account.token'), JSON.stringify({ enc: false, v: 'stand-in-refresh' }), 'utf8')
  return userData
}
