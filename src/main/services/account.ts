/**
 * Account, subscription and quota.
 *
 * Sign-in uses the OAuth device-authorization flow: the app shows a short code,
 * the operator approves it in a browser, and the app polls until a refresh
 * token comes back. A desktop app must never render someone's password, and a
 * volunteer at a media desk should not have to type one into a kiosk window.
 *
 * Everything here is offline-tolerant. The last confirmed entitlement snapshot
 * is cached on disk and keeps working without a network; local metering keeps
 * counting so a spent allowance still holds. What it will not do is fail
 * closed — if the gateway is unreachable, the operator keeps the plan they had.
 */
import { tr } from '../../shared/i18n'
import { serverText } from '../../shared/server-texts'
import { randomUUID } from 'node:crypto'
import { app, shell, safeStorage } from 'electron'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  cloudAiGate,
  emptyUsage,
  gate as gateFor,
  planOf,
  signedOutAccount,
  windowElapsed,
  effectivePlan,
  type AccountState,
  type FeatureId,
  type GateResult,
  type Usage
} from '../../shared/entitlements'
import { refuseSales } from '../app-store'
import { parsePlan, parsePlanCatalog, storedCatalog, wirePlan, type StoredCatalog, type WirePlan } from '../../shared/plan-catalog'
import type { ServiceContext, ServiceModule } from '../context'
import { renameWhenFree } from '../rename'
import { ClerkError, ClerkSession, type SignInStep } from './clerk'
import type { FormStep } from '../../shared/ipc'
import { keychainAvailable } from '../keychain'
import { log } from '../log'
import { appVersion } from '../version'
import { LEGACY_DEVICE_NAME, cleanDeviceName, computerName } from './device-name'

/** The live site, and its Clerk instance's Frontend API. */
const LIVE_GATEWAY = 'https://autosermon.app'
const LIVE_CLERK_FRONTEND_API = 'https://clerk.autosermon.app'

/** Where the gateway lives. Overridable so a dev build can point at localhost. */
const GATEWAY =
  process.env.AUTOSERMON_GATEWAY?.replace(/\/+$/, '') ??
  (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : LIVE_GATEWAY)

/**
 * Clerk's Frontend API, for the in-app sign-in form.
 *
 * Derived from the publishable key when one is set, so a self-hosted build
 * pointing at its own Clerk instance needs no extra configuration. Against the
 * live site it is the live instance's: without it, every released copy fell
 * back to signing in through the browser.
 */
const CLERK_FRONTEND_API = ((): string | null => {
  const explicit = process.env.AUTOSERMON_CLERK_FRONTEND_API?.trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  const key = process.env.AUTOSERMON_CLERK_PUBLISHABLE_KEY?.trim()
  if (!key) return GATEWAY === LIVE_GATEWAY ? LIVE_CLERK_FRONTEND_API : null
  // pk_test_<base64 of "host$">, which is how Clerk encodes the FAPI host.
  const encoded = key.replace(/^pk_(test|live)_/, '')
  try {
    const host = Buffer.from(encoded, 'base64').toString('utf8').replace(/\$+$/, '')
    return host ? `https://${host}` : null
  } catch {
    return null
  }
})()

/** Slow the poll down if the gateway asks us to; never faster than this. */
const MIN_POLL_MS = 3_000
/** Entitlements are re-read this often while the app is open. */
const REFRESH_MS = 15 * 60_000
/** Floor between focus-triggered re-checks, so alt-tabbing cannot spam the gateway. */
const FOCUS_SYNC_MS = 20_000
let lastFocusSync = 0
/** The tiers on offer are read again this often, signed in or not. */
const CATALOG_MS = 6 * 60 * 60_000
/**
 * Floor between reads of the tiers that a /me asks for.
 *
 * The list may be cached for a minute on its way here, so for that long a /me
 * can name a version the list does not serve yet. Asking at every /me until
 * then would only fetch the same answer again.
 */
const CATALOG_FLOOR_MS = 60_000
/**
 * How long a read of the tiers may take. Refresh waits on it, and a path that
 * stalls should not hold the button once /me has answered: until a read
 * comes back, the list in use stands anyway.
 */
const CATALOG_TIMEOUT_MS = 5_000
let catalogAskedAt = 0
let catalogTimer: NodeJS.Timeout | null = null

let ctxRef: ServiceContext | null = null
let state: AccountState = signedOutAccount()
/** Long-lived credential. Encrypted at rest; never leaves the main process. */
let refreshToken: string | null = null
/** Short-lived bearer, kept in memory only. */
let access: { token: string; expiresAt: number } | null = null
let pollTimer: NodeJS.Timeout | null = null
let refreshTimer: NodeJS.Timeout | null = null
let signInAbort: AbortController | null = null
let unsubscribeName: (() => void) | null = null
/** Usage accumulated locally since the last successful report. */
let unreported: { credits: number; minutes: number } = { credits: 0, minutes: 0 }
/** Identifies the current unsent report, so a retry is recognised as one. */
let reportId: string | null = null
/** Told when the gateway, not the operator, signs this computer out. */
const revokedListeners = new Set<() => void>()

const notifyRevoked = (): void => {
  for (const listener of revokedListeners) {
    try {
      listener()
    } catch (err) {
      log.warn('account: a sign-out listener failed', err)
    }
  }
}

const stateFile = (): string => join(ctxRef!.paths.root, 'account.json')
const tokenFile = (): string => join(ctxRef!.paths.root, 'account.token')

/* --------------------------------------------------------------- persistence */

interface Persisted {
  version: 1
  /** Without `planDetail` and `catalog`, which are kept below, so 1.0.7 reads this as it always has. */
  account: AccountState
  unreported: { credits: number; minutes: number }
  /**
   * The church's own tier and the tiers on offer, in the gateway's shape, and
   * read back through the same parser as a fresh answer. 1.0.7 ignores this.
   */
  plans?: { detail: WirePlan | null; catalog: StoredCatalog | null }
}

const writeState = async (): Promise<void> => {
  if (!ctxRef) return
  const { planDetail, catalog, ...account } = state
  const body: Persisted = {
    version: 1,
    account,
    unreported,
    plans: { detail: planDetail ? wirePlan(planDetail) : null, catalog: catalog ? storedCatalog(catalog) : null }
  }
  const tmp = `${stateFile()}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(body, null, 2), 'utf8')
    await renameWhenFree(tmp, stateFile())
  } catch (err) {
    log.warn('account: could not persist state', err)
  }
}

/**
 * One write at a time. A launch hears of the account and of the plans
 * together and each saves; two writes at once share the temp file, which left
 * account.json with the end of one after the other, and the next launch
 * signed out until it reached the site.
 */
let writing: Promise<void> = Promise.resolve()
const save = (): Promise<void> => (writing = writing.then(writeState))

const load = async (): Promise<void> => {
  try {
    const raw = await readFile(stateFile(), 'utf8')
    const parsed = JSON.parse(raw) as Partial<Persisted>
    if (parsed.account && typeof parsed.account === 'object') {
      // The tiers are only ever taken from the parsed copies below.
      const { planDetail: _detail, catalog: _catalog, ...account } = parsed.account
      state = { ...signedOutAccount(), ...account, usage: { ...emptyUsage(), ...account.usage } }
    }
    const planDetail = parsePlan(parsed.plans?.detail)
    if (planDetail && state.signedIn && planDetail.id === state.plan) state = { ...state, planDetail }
    const kept = parsed.plans?.catalog
    const fetchedAt = typeof kept?.fetchedAt === 'string' ? kept.fetchedAt : new Date(0).toISOString()
    const catalog = kept ? parsePlanCatalog(kept, fetchedAt) : null
    if (catalog) state = { ...state, catalog }
    if (parsed.unreported) {
      unreported = {
        credits: Number(parsed.unreported.credits) || 0,
        minutes: Number(parsed.unreported.minutes) || 0
      }
    }
  } catch {
    // No file on first run, or an unreadable one: start signed out.
  }
  rollWindows()
}

/**
 * Tokens go through the OS keychain when it is available. When it is not
 * (a bare Linux box with no keyring), we keep the operator signed in rather
 * than refusing to work — the file is in userData, which is already where the
 * library lives.
 */
const saveToken = async (token: string | null): Promise<void> => {
  refreshToken = token
  if (!ctxRef) return
  try {
    if (!token) {
      await unlink(tokenFile()).catch(() => undefined)
      return
    }
    const usable = keychainAvailable()
    const body = usable
      ? JSON.stringify({ enc: true, v: safeStorage.encryptString(token).toString('base64') })
      : JSON.stringify({ enc: false, v: token })
    await writeFile(tokenFile(), body, 'utf8')
  } catch (err) {
    log.warn('account: could not persist the sign-in token', err)
  }
}

const loadToken = async (): Promise<void> => {
  try {
    const raw = JSON.parse(await readFile(tokenFile(), 'utf8')) as { enc?: boolean; v?: string }
    if (!raw.v) return
    refreshToken = raw.enc ? safeStorage.decryptString(Buffer.from(raw.v, 'base64')) : raw.v
  } catch {
    refreshToken = null
  }
}

/* -------------------------------------------------------------- local state */

const publish = (): void => {
  ctxRef?.emit({ type: 'account:changed', account: state })
  void save()
}

/** Zeroes a metered counter once its allowance window has rolled over. */
const rollWindows = (): void => {
  const plan = effectivePlan(state)
  const since = state.usage.since
  const creditsStale = windowElapsed(plan.limits.creditPeriod, since)
  const minutesStale = windowElapsed(plan.limits.minutePeriod, since)
  if (!creditsStale && !minutesStale) return
  state = {
    ...state,
    usage: {
      ...state.usage,
      credits: creditsStale ? 0 : state.usage.credits,
      minutes: minutesStale ? 0 : state.usage.minutes,
      since: new Date().toISOString()
    }
  }
}

/* ------------------------------------------------------------------ gateway */

interface FetchOpts {
  method?: string
  body?: unknown
  auth?: boolean
  timeoutMs?: number
  signal?: AbortSignal
}

/** One place that knows how to talk to the gateway, so failures read alike. */
const call = async <T>(path: string, opts: FetchOpts = {}): Promise<T> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000)
  if (opts.signal) opts.signal.addEventListener('abort', () => controller.abort(), { once: true })

  const headers: Record<string, string> = { accept: 'application/json' }
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  if (opts.auth) {
    const bearer = await accessToken()
    if (!bearer) throw new Error(tr('Not signed in.'))
    headers.authorization = `Bearer ${bearer}`
  }

  try {
    const res = await fetch(`${GATEWAY}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: controller.signal
    })
    const text = await res.text()

    /*
     * Not everything that answers is the gateway.
     *
     * A proxy, a captive portal, a load balancer or a deployment that is
     * simply down all reply with HTML, and `JSON.parse` on that raised
     * `Unexpected token 'I', "Internal S"... is not valid JSON` — which told
     * the operator nothing about what had happened or what to do. Parse
     * defensively and report the status, which is the part that is useful.
     */
    let parsed: unknown = {}
    let parseFailed = false
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parseFailed = true
      }
    }

    if (!res.ok) {
      const fromBody = parseFailed
        ? null
        : ((parsed as { error?: string; message?: string }).error ??
          (parsed as { message?: string }).message ??
          null)
      const message =
        fromBody ??
        (res.status >= 500
          ? tr('The AutoSermon server is not answering. Try again in a moment.')
          : tr('Something went wrong. Try again.'))
      throw Object.assign(new Error(serverText(message)), { status: res.status })
    }

    if (parseFailed) {
      throw Object.assign(
        new Error(tr('Could not reach the AutoSermon server. Check the internet connection.')),
        { status: res.status }
      )
    }
    return parsed as T
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The refresh under way, which every caller shares.
 *
 * The gateway keeps one access token per sign-in, and each refresh replaces
 * it. Two at once, as the launch's sync and the window's first focus made,
 * left one caller holding a token the other had replaced: its /me came back
 * 401, read as "signed out from the workspace", and the sign-in was thrown
 * away while the other sync wrote "signed in" back over it (7 Oct).
 */
let refreshing: Promise<string | null> | null = null

/** Exchanges the refresh token for a bearer, reusing one until it nearly expires. */
const accessToken = async (): Promise<string | null> => {
  if (access && access.expiresAt > Date.now() + 30_000) return access.token
  if (!refreshToken) return null
  refreshing ??= refreshAccess().finally(() => {
    refreshing = null
  })
  return refreshing
}

const refreshAccess = async (): Promise<string | null> => {
  try {
    const res = await call<{ accessToken: string; expiresIn: number }>('/api/v1/device/refresh', {
      method: 'POST',
      // The version too, so the workspace's device list follows the app's updates.
      body: { refreshToken, appVersion: appVersion() }
    })
    access = { token: res.accessToken, expiresAt: Date.now() + res.expiresIn * 1000 }
    return access.token
  } catch (err) {
    const status = (err as { status?: number }).status
    // Only a definitive rejection signs the operator out. A flaky network must
    // not throw away a working session in the middle of a service.
    if (status === 401 || status === 403) {
      log.warn('account: the stored sign-in was rejected; signing out')
      await hardSignOut(tr('Your session expired. Sign in again.'))
      notifyRevoked()
    }
    return null
  }
}

interface MeResponse {
  email: string
  plan: string
  active: boolean
  usage: Partial<Usage>
  /** `plan` as the gateway defines it, even once its tier is switched off. Older servers send neither of these. */
  planDetail?: unknown
  /** The version /api/v1/plans serves, so a changed list is read again. */
  catalogVersion?: unknown
}

/** The read of the tiers under way: one asked for meanwhile is the same read. */
let catalogReading: Promise<void> | null = null

/**
 * Reads the tiers on offer. Never throws, and never retries on its own.
 *
 * The list is public, so a signed-out app reads it too. Anything but a clean
 * answer (an older server's 404 page, a proxy, no network) keeps the list the
 * app already has: the last one read, else the bundled table.
 */
const readCatalog = (): Promise<void> => {
  catalogReading ??= readCatalogOnce().finally(() => {
    catalogReading = null
  })
  return catalogReading
}

const readCatalogOnce = async (): Promise<void> => {
  catalogAskedAt = Date.now()
  try {
    const answer = await call<unknown>('/api/v1/plans', { timeoutMs: CATALOG_TIMEOUT_MS })
    const catalog = parsePlanCatalog(answer, new Date().toISOString())
    if (!catalog) {
      log.warn('account: the plan list did not read as one; keeping the one in use')
      return
    }
    state = { ...state, catalog }
    publish()
  } catch (err) {
    // A server from before the plan table has no such route.
    if ((err as { status?: number }).status === 404) return
    log.warn('account: could not read the plan list', err instanceof Error ? err.message : String(err))
  }
}

/** The sync under way: one asked for meanwhile is the same sync. */
let syncing: Promise<AccountState> | null = null

/** Pulls the authoritative entitlement snapshot. Never throws at the caller. */
const syncEntitlements = (): Promise<AccountState> => {
  syncing ??= syncOnce().finally(() => {
    syncing = null
  })
  return syncing
}

/**
 * @param confirming the /me before this one was refused, and this asks again
 *   with a token fresh from refresh before taking that as a sign-out.
 */
const syncOnce = async (confirming = false): Promise<AccountState> => {
  if (!refreshToken) return state
  try {
    // Hand over anything metered locally since the last sync so the gateway's
    // ledger stays in step, then take its numbers as the truth.
    const reporting = unreported.credits > 0 || unreported.minutes > 0
    /*
     * One id per report, held until the gateway accepts it.
     *
     * The gateway used to derive its own idempotency key from the device and
     * the hour, which made every report after the first in any hour look like
     * a retry — and this app clears its counter on a 200, so that usage was
     * lost for good. Only this side knows whether a payload is the same one it
     * failed to send a moment ago, so this side supplies the key.
     */
    if (reporting && !reportId) reportId = randomUUID()
    const body = reporting
      ? { usedCredits: unreported.credits, usedMinutes: unreported.minutes, reportId }
      : {}
    const me = await call<MeResponse>('/api/v1/me', { method: 'POST', body, auth: true })
    // Signed out while it was asked: that stands.
    if (!refreshToken) return state
    unreported = { credits: 0, minutes: 0 }
    reportId = null
    // The detail counts only for the plan it names; one for any other id is not this account's.
    const detail = parsePlan(me.planDetail)
    const planDetail = detail && detail.id === me.plan ? detail : undefined
    const catalog = state.catalog
    state = {
      signedIn: true,
      email: me.email ?? state.email,
      plan: planOf(me.plan, { planDetail, catalog }).id,
      active: Boolean(me.active),
      usage: { ...emptyUsage(), ...me.usage, since: me.usage?.since ?? new Date().toISOString() },
      syncedAt: new Date().toISOString(),
      ...(planDetail ? { planDetail } : {}),
      ...(catalog ? { catalog } : {})
    }
    publish()
    const listed = typeof me.catalogVersion === 'string' ? me.catalogVersion : null
    if (listed && listed !== catalog?.version && Date.now() - catalogAskedAt >= CATALOG_FLOOR_MS) {
      void readCatalog()
    }
  } catch (err) {
    const status = (err as { status?: number }).status
    /*
     * A rejection here is as definitive as one from the refresh endpoint.
     *
     * Signing a device out from the workspace revokes its session at once, but
     * the app holds a cached access token for up to fifteen minutes and never
     * calls refresh while it is valid — so the revoked machine kept working and
     * read the 401 as "offline". Anything but an auth failure still means the
     * network, and must not throw away a working session mid-service.
     */
    // Signed out meanwhile (refresh refused the sign-in, and said so).
    if (!refreshToken) return state
    /*
     * Asked once more with a fresh token before believing it. A token that
     * something else replaced is refused here though the sign-in is good; a
     * device signed out from the workspace is refused by refresh itself.
     */
    if ((status === 401 || status === 403) && !confirming) {
      log.info('account: /me refused the access token; asking again with a fresh one')
      access = null
      return syncOnce(true)
    }
    if (status === 401 || status === 403) {
      log.warn('account: this device was signed out from the workspace')
      access = null
      await hardSignOut(tr('This device was signed out from your workspace.'))
      notifyRevoked()
      return state
    }
    const message = err instanceof Error ? err.message : String(err)
    log.warn('account: entitlement sync failed', message)
    state = { ...state, offlineReason: message }
    publish()
  }
  return state
}

/* ------------------------------------------------------------ device name */

/**
 * The name this computer signs in under.
 *
 * The operator's own when they have set one; otherwise the computer's name
 * from the operating system. "This computer" — what every install shipped
 * with, and never editable — counts as unset, so no two machines on an
 * account arrive with the same label.
 */
/** This computer's platform, as the site's device list names it. */
const devicePlatform = (): 'MACOS' | 'LINUX' | 'WINDOWS' =>
  process.platform === 'darwin' ? 'MACOS' : process.platform === 'linux' ? 'LINUX' : 'WINDOWS'

const deviceLabel = (ctx: ServiceContext): string => {
  const saved = cleanDeviceName(ctx.settings().account.deviceName ?? '')
  return saved && saved !== LEGACY_DEVICE_NAME ? saved : computerName()
}

/**
 * Renames this computer here, and in the workspace when signed in.
 *
 * The local name always changes. The workspace's copy is best-effort: every
 * sign-in sends the name again, so one that could not be sent now is sent then.
 */
const renameDevice = async (ctx: ServiceContext, raw: unknown): Promise<{ name: string; synced: boolean }> => {
  if (typeof raw !== 'string') throw new Error(tr('Enter a name for this computer.'))
  const name = cleanDeviceName(raw)
  if (!name) throw new Error(tr('Enter a name for this computer.'))
  await ctx.patchSettings({ account: { deviceName: name } })
  if (!refreshToken) return { name, synced: false }
  try {
    await call('/api/v1/device/rename', { method: 'POST', body: { name }, auth: true })
    return { name, synced: true }
  } catch (err) {
    log.warn('account: could not rename this device in the workspace', err)
    return { name, synced: false }
  }
}

/* ------------------------------------------------------------ device sign-in */

interface DeviceStart {
  deviceCode: string
  userCode: string
  verificationUrl: string
  expiresIn: number
  interval?: number
}

const stopPolling = (): void => {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
  signInAbort?.abort()
  signInAbort = null
}

const beginSignIn = async (ctx: ServiceContext): Promise<{ url: string; code: string; expiresIn: number }> => {
  stopPolling()
  const start = await call<DeviceStart>('/api/v1/device/authorize', {
    method: 'POST',
    // The platform and version too: without them the site listed every computer signed in this way as Windows, with no version.
    body: { deviceName: deviceLabel(ctx), deviceId: ctx.settings().account.deviceId, platform: devicePlatform(), appVersion: appVersion() }
  })

  const deadline = Date.now() + start.expiresIn * 1000
  const interval = Math.max(MIN_POLL_MS, (start.interval ?? 5) * 1000)
  signInAbort = new AbortController()
  const abort = signInAbort.signal

  const poll = async (): Promise<void> => {
    if (abort.aborted) return
    if (Date.now() > deadline) {
      ctx.emit({ type: 'account:signInResult', ok: false, message: tr('The sign-in code expired. Try again.') })
      stopPolling()
      return
    }
    try {
      const res = await call<{ refreshToken: string }>('/api/v1/device/token', {
        method: 'POST',
        body: { deviceCode: start.deviceCode },
        signal: abort
      })
      await saveToken(res.refreshToken)
      access = null
      await syncEntitlements()
      ctx.emit({ type: 'account:signInResult', ok: true })
      ctx.toast('success', state.email ? tr('Signed in as {email}.', { email: state.email }) : tr('Signed in as your account.'))
      stopPolling()
    } catch (err) {
      if (abort.aborted) return
      const status = (err as { status?: number }).status
      // 428 is the flow's "still waiting for the browser" answer.
      if (status === 428 || status === 404) {
        pollTimer = setTimeout(() => void poll(), interval)
        return
      }
      const message = err instanceof Error ? err.message : tr('Sign-in failed.')
      ctx.emit({ type: 'account:signInResult', ok: false, message })
      stopPolling()
    }
  }

  pollTimer = setTimeout(() => void poll(), interval)
  return { url: start.verificationUrl, code: start.userCode, expiresIn: start.expiresIn }
}

/* ------------------------------------------------- in-app sign-in form */

/**
 * The Clerk conversation behind the form.
 *
 * One at a time: a second attempt replaces the first, which is what starting
 * over in the form should mean.
 */
let clerk: ClerkSession | null = null

const requireClerk = (): ClerkSession => {
  if (!CLERK_FRONTEND_API) {
    throw new Error(tr('In-app sign-in is not available. Use the browser instead.'))
  }
  if (!clerk) throw new Error(tr('The sign-in expired. Start again.'))
  return clerk
}

/**
 * Trades a completed Clerk session for a device token, then loads the account.
 *
 * The gateway re-verifies the token against Clerk's keys and enforces the
 * plan's device cap, so a refusal here is authoritative.
 */
const adopt = async (ctx: ServiceContext, sessionToken: string): Promise<void> => {
  const settings = ctx.settings().account
  const res = await call<{ refreshToken: string }>('/api/v1/device/exchange', {
    method: 'POST',
    body: {
      sessionToken,
      installId: settings.deviceId,
      deviceName: deviceLabel(ctx),
      platform: devicePlatform(),
      appVersion: appVersion()
    }
  })
  await saveToken(res.refreshToken)
  access = null
  await syncEntitlements()
  clerk = null
  ctx.emit({ type: 'account:signInResult', ok: true })
  ctx.toast('success', state.email ? tr('Signed in as {email}.', { email: state.email }) : tr('Signed in as your account.'))
}

const asFormStep = async (ctx: ServiceContext, step: SignInStep): Promise<FormStep> => {
  if (step.kind === 'complete') {
    await adopt(ctx, step.sessionToken)
    return { step: 'done' }
  }
  if (step.kind === 'code') return { step: 'code', sentTo: step.sentTo, factor: step.reason }
  return { step: 'password' }
}

/** Clerk's own wording is better than anything generic we could substitute. */
const asError = (err: unknown): Error => {
  if (err instanceof ClerkError) return new Error(err.message)
  return err instanceof Error ? err : new Error(tr('Sign-in failed.'))
}

const formSignIn = async (ctx: ServiceContext, email: string, password: string): Promise<FormStep> => {
  if (!CLERK_FRONTEND_API) {
    throw new Error(tr('In-app sign-in is not available. Use the browser instead.'))
  }
  stopPolling()
  clerk = new ClerkSession(CLERK_FRONTEND_API)
  try {
    await clerk.open()
    return await asFormStep(ctx, await clerk.begin(email.trim(), password))
  } catch (err) {
    throw asError(err)
  }
}

const formSendCode = async (ctx: ServiceContext, factor: 'first' | 'second'): Promise<FormStep> => {
  try {
    return await asFormStep(ctx, await requireClerk().sendCode(factor))
  } catch (err) {
    throw asError(err)
  }
}

const formSubmitCode = async (
  ctx: ServiceContext,
  code: string,
  factor: 'first' | 'second'
): Promise<FormStep> => {
  try {
    return await asFormStep(ctx, await requireClerk().submitCode(code.trim(), factor))
  } catch (err) {
    throw asError(err)
  }
}

const formBeginReset = async (email: string): Promise<FormStep> => {
  if (!CLERK_FRONTEND_API) {
    throw new Error(tr('In-app sign-in is not available. Use the browser instead.'))
  }
  clerk = new ClerkSession(CLERK_FRONTEND_API)
  try {
    await clerk.open()
    const step = await clerk.beginReset(email.trim())
    return { step: 'code', sentTo: step.kind === 'code' ? step.sentTo : null, factor: 'first' }
  } catch (err) {
    throw asError(err)
  }
}

const formSubmitReset = async (
  ctx: ServiceContext,
  code: string,
  password: string
): Promise<FormStep> => {
  try {
    return await asFormStep(ctx, await requireClerk().submitReset(code.trim(), password))
  } catch (err) {
    throw asError(err)
  }
}

/** Drops every credential locally, whether or not the gateway can be reached. */
const hardSignOut = async (notice?: string): Promise<AccountState> => {
  stopPolling()
  await saveToken(null)
  access = null
  unreported = { credits: 0, minutes: 0 }
  // The tiers on offer are nobody's in particular, so the list read stays.
  state = { ...signedOutAccount(), ...(state.catalog ? { catalog: state.catalog } : {}) }
  publish()
  if (notice) ctxRef?.toast('info', notice)
  return state
}

/* ------------------------------------------------------------------ module */

const mod: ServiceModule = {
  name: 'account',

  async register(ctx) {
    ctxRef = ctx
    await load()
    await loadToken()

    /*
     * Fill in the computer's own name where none was ever chosen: on first
     * run, on a settings file from before this, and after Restore defaults
     * puts the shipped placeholder back.
     */
    const nameUnset = (deviceName: string | undefined): boolean => {
      const saved = cleanDeviceName(deviceName ?? '')
      return !saved || saved === LEGACY_DEVICE_NAME
    }
    // Deferred: patching from inside a change listener would hand the
    // listeners after this one a snapshot older than the one just written.
    let filling = false
    const fillName = (): void => {
      if (filling) return
      filling = true
      setTimeout(() => {
        filling = false
        if (!nameUnset(ctx.settings().account.deviceName)) return
        void ctx.patchSettings({ account: { deviceName: computerName() } }).catch((err: unknown) => {
          log.warn('account: could not save the computer name', err)
        })
      }, 0)
    }
    if (nameUnset(ctx.settings().account.deviceName)) fillName()
    unsubscribeName = ctx.onSettingsChanged((next) => {
      if (nameUnset(next.account.deviceName)) fillName()
    })

    ctx.handle('account:state', async () => {
      rollWindows()
      return state
    })

    ctx.handle('account:signIn', async () => beginSignIn(ctx))

    /* The in-app form. Falls back to the browser flow above when a build has
       no Clerk instance configured. */
    ctx.handle('account:formSignIn', async (email: string, password: string) =>
      formSignIn(ctx, email, password)
    )
    ctx.handle('account:formSendCode', async (factor: 'first' | 'second') => formSendCode(ctx, factor))
    ctx.handle('account:formSubmitCode', async (code: string, factor: 'first' | 'second') =>
      formSubmitCode(ctx, code, factor)
    )
    ctx.handle('account:formBeginReset', async (email: string) => formBeginReset(email))
    ctx.handle('account:formSubmitReset', async (code: string, password: string) =>
      formSubmitReset(ctx, code, password)
    )
    ctx.handle('account:formAvailable', async () => CLERK_FRONTEND_API !== null)

    /*
     * Checkout and the billing portal are opened in the operator's browser.
     * The app asks the gateway for a url — authenticated by the device token,
     * so the plan is bought for the account this machine is signed into — and
     * never handles a card itself.
     */
    ctx.handle('account:checkout', async (plan: string) => {
      refuseSales()
      return call<{ url: string }>('/api/v1/billing/checkout', { method: 'POST', body: { plan }, auth: true })
    })
    ctx.handle('account:billingPortal', async () => {
      refuseSales()
      return call<{ url: string }>('/api/v1/billing/portal', { method: 'POST', auth: true })
    })

    ctx.handle('account:cancelSignIn', async () => {
      stopPolling()
    })

    ctx.handle('account:signOut', async () => {
      // Best-effort revoke; local sign-out happens regardless.
      if (refreshToken) {
        try {
          await call('/api/v1/device/revoke', { method: 'POST', body: { refreshToken }, timeoutMs: 5_000 })
        } catch {
          // The device is signed out here either way; the gateway expires it.
        }
      }
      return hardSignOut()
    })

    ctx.handle('account:refresh', async () => {
      rollWindows()
      await Promise.all([syncEntitlements(), readCatalog()])
      return state
    })

    ctx.handle('account:renameDevice', async (name: string) => renameDevice(ctx, name))

    ctx.handle('account:openWorkspace', async (page) => {
      if (page === 'billing') refuseSales()
      const path = page === 'billing' ? '/workspace/billing' : page === 'download' ? '/workspace/download' : '/workspace'
      await shell.openExternal(`${GATEWAY}${path}`)
    })

    ctx.services.account = {
      state: () => state,
      gate: (feature: FeatureId, metered?: 'credits' | 'minutes'): GateResult => {
        rollWindows()
        return gateFor(state, feature, metered)
      },
      meter: (metered, amount) => {
        if (!Number.isFinite(amount) || amount <= 0) return
        rollWindows()
        const usage: Usage = {
          ...state.usage,
          credits: state.usage.credits + (metered === 'credits' ? amount : 0),
          minutes: state.usage.minutes + (metered === 'minutes' ? amount : 0)
        }
        state = { ...state, usage }
        unreported = {
          credits: unreported.credits + (metered === 'credits' ? amount : 0),
          minutes: unreported.minutes + (metered === 'minutes' ? amount : 0)
        }
        publish()
      },
      cloudGate: (feature) => {
        rollWindows()
        return cloudAiGate(state, feature)
      },
      /*
       * Cloud AI is metered by the gateway as it answers, not reported later
       * like offline usage: the count it sends back is the ledger's own, so it
       * replaces the local one and never joins `unreported` (that would charge
       * the same request twice at the next sync).
       */
      syncCredits: (used) => {
        if (!Number.isFinite(used) || used < 0) return
        rollWindows()
        state = { ...state, usage: { ...state.usage, credits: used } }
        publish()
      },
      token: accessToken,
      gateway: () => GATEWAY,
      onRevoked: (listener) => {
        revokedListeners.add(listener)
        return () => {
          revokedListeners.delete(listener)
        }
      }
    }
  },

  async ready() {
    if (refreshToken) void syncEntitlements()
    refreshTimer = setInterval(() => {
      rollWindows()
      if (refreshToken) void syncEntitlements()
    }, REFRESH_MS)
    // A signed-in app also hears of a changed list from /me; this keeps a
    // signed-out one current, and corrects a /me that named a version early.
    void readCatalog()
    catalogTimer = setInterval(() => void readCatalog(), CATALOG_MS)

    /*
     * Re-check the moment the operator comes back to the window.
     *
     * Signing a device out from the workspace revokes it immediately on the
     * server, but the app only noticed at its next 15-minute sync — so someone
     * who revoked a machine and looked straight at it still saw it signed in,
     * and reasonably concluded the button had done nothing. Focus is the point
     * at which they are looking, and it costs one request.
     *
     * Throttled, because focus fires on every alt-tab during a service and the
     * gateway does not need that.
     */
    app.on('browser-window-focus', () => {
      if (!refreshToken) return
      const now = Date.now()
      if (now - lastFocusSync < FOCUS_SYNC_MS) return
      lastFocusSync = now
      void syncEntitlements()
    })
  },

  async dispose() {
    stopPolling()
    unsubscribeName?.()
    unsubscribeName = null
    if (refreshTimer) clearInterval(refreshTimer)
    refreshTimer = null
    if (catalogTimer) clearInterval(catalogTimer)
    catalogTimer = null
    await save()
  }
}

export default mod
