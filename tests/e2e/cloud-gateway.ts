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
 */
import { createServer, type Server } from 'node:http'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AccountState, PlanId } from '../../src/shared/entitlements'
import { PLANS } from '../../src/shared/entitlements'

export interface CloudChat {
  path: string
  auth: string
  /** The `x-autosermon-feature` header, when the request named a plan feature. */
  feature: string | null
  body: Record<string, unknown>
}

export interface CloudGateway {
  url: string
  /** The bearer the stand-in issues on refresh; Cloud requests must carry it. */
  token: string
  /** What /api/v1/me answers with. Change it, then `account:refresh`. */
  snapshot: { email: string; plan: PlanId; active: boolean; usage: AccountState['usage'] }
  /** Every Cloud AI request, in order. */
  chats: CloudChat[]
  /** Every request to the own-key provider route. */
  ownKey: CloudChat[]
  /** Every body the app reported to /api/v1/me. */
  reports: Array<Record<string, unknown>>
  /** Credits each answered Cloud request costs. */
  charge: number
  /** The next Cloud request is refused with this status and sentence. */
  refuseNext: (status: number, error: string, code?: string) => void
  close: () => Promise<void>
}

const ANSWER = 'Grace upon grace, from the stand-in gateway.'

export async function startCloudGateway(plan: PlanId = 'standard'): Promise<CloudGateway> {
  const token = `stand-in-access-${Date.now()}`
  let refusal: { status: number; error: string; code: string } | null = null

  const gw: CloudGateway = {
    url: '',
    token,
    snapshot: {
      email: 'cloud-ai@church.test',
      plan,
      active: true,
      usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
    },
    chats: [],
    ownKey: [],
    reports: [],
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
        return json(200, gw.snapshot)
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
