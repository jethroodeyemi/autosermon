/**
 * Licensed Bible translations: the store's side of the translations window.
 *
 * These translations are copyrighted. The app never fetches, bundles or embeds
 * their text from anywhere but the AutoSermon gateway, which serves it only to
 * a church that bought it, after the owner has licensed it from the publisher
 * and uploaded the publisher's own file (web/scripts/bible-product.mjs). Until
 * then the store says it is not on sale, and the window shows it as not yet
 * available with no Buy.
 *
 * Pure apart from `fetch`: no Electron, so the rules here — what the store's
 * answer means, and what a revalidation removes — are unit-tested directly.
 * Encryption at rest is sealed.ts; the store and IPC are store.ts and index.ts.
 */
import { tr } from '../../../shared/i18n'
import { serverText } from '../../../shared/server-texts'
import { createHash } from 'node:crypto'
import type { BibleStoreOffer } from '@shared/types'

/* --------------------------------------------------------------- catalog */

export interface LicensedEntry {
  id: string
  name: string
  publisher: string
  language: string
}

/**
 * The licensed translations the window always lists, whether or not the store
 * can be reached. The site seeds the same six (web/src/lib/bible-seed.ts) and
 * a test holds the two lists equal. The store's own list adds to these.
 */
export const LICENSED_CATALOG: readonly LicensedEntry[] = [
  { id: 'NKJV', name: 'New King James Version', publisher: 'Thomas Nelson (HarperCollins Christian Publishing)', language: 'en' },
  { id: 'NIV', name: 'New International Version', publisher: 'Biblica', language: 'en' },
  { id: 'NLT', name: 'New Living Translation', publisher: 'Tyndale House Publishers', language: 'en' },
  { id: 'MSG', name: 'The Message', publisher: 'NavPress', language: 'en' },
  { id: 'AMP', name: 'Amplified Bible', publisher: 'The Lockman Foundation', language: 'en' },
  { id: 'AMPC', name: 'Amplified Bible, Classic Edition', publisher: 'The Lockman Foundation', language: 'en' }
]

/** What the gateway says about one translation it sells. */
export interface StoreEntry {
  id: string
  name: string
  publisher: string
  language: string
  copyright: string
  /** Minor units, when on sale. */
  price: number | null
  currency: string
  onSale: boolean
  deviceLimit: number | null
  /** Present only when asked with a device token. */
  licence?: 'owned' | 'refunded' | 'revoked' | 'none'
}

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const storeId = (raw: unknown): string =>
  String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12)

const LICENCES = new Set(['owned', 'refunded', 'revoked', 'none'])

/**
 * The gateway's catalogue, checked field by field. It is our own server, but
 * a proxy or a half-deployed site can answer anything, and what is read here
 * decides whether a church's translation is removed.
 */
export function parseStoreCatalog(raw: unknown): { entries: StoreEntry[]; signedIn: boolean } | null {
  if (!isRec(raw) || raw.ok !== true || !Array.isArray(raw.translations)) return null
  const entries: StoreEntry[] = []
  for (const item of raw.translations.slice(0, 200)) {
    if (!isRec(item)) continue
    const id = storeId(item.id)
    const name = text(item.name, 120)
    if (!id || !name) continue
    const price = typeof item.price === 'number' && Number.isInteger(item.price) && item.price > 0 ? item.price : null
    const currency = /^[a-z]{3}$/i.test(String(item.currency ?? '')) ? String(item.currency).toLowerCase() : 'usd'
    const limit = item.deviceLimit
    const entry: StoreEntry = {
      id,
      name,
      publisher: text(item.publisher, 120),
      language: text(item.language, 12) || 'en',
      copyright: text(item.copyright, 1000),
      price,
      currency,
      // On sale needs a price to sell at; a flag without one is not a sale.
      onSale: item.onSale === true && price !== null,
      deviceLimit: typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? limit : null
    }
    if (typeof item.licence === 'string' && LICENCES.has(item.licence)) {
      entry.licence = item.licence as StoreEntry['licence']
    }
    entries.push(entry)
  }
  return { entries, signedIn: raw.signedIn === true }
}

/** The static list with the store's answer laid over it, and the store's own additions after. */
export function mergeCatalog(store: StoreEntry[] | null): Array<LicensedEntry & { store?: StoreEntry }> {
  const out: Array<LicensedEntry & { store?: StoreEntry }> = LICENSED_CATALOG.map((entry) => {
    const found = store?.find((s) => s.id === entry.id)
    return found
      ? { id: entry.id, name: found.name || entry.name, publisher: found.publisher || entry.publisher, language: found.language || entry.language, store: found }
      : { ...entry }
  })
  for (const extra of store ?? []) {
    if (out.some((e) => e.id === extra.id)) continue
    out.push({ id: extra.id, name: extra.name, publisher: extra.publisher, language: extra.language, store: extra })
  }
  return out
}

/** What the window offers for one licensed translation that is not installed. */
export function offerFor(entry: StoreEntry | undefined, reachable: boolean): BibleStoreOffer {
  if (!reachable) return { state: 'unreachable' }
  if (!entry) return { state: 'unavailable' }
  const limit = entry.deviceLimit !== null ? { deviceLimit: entry.deviceLimit } : {}
  if (entry.licence === 'owned') return { state: 'owned', ...limit }
  if (entry.onSale && entry.price !== null) {
    return { state: 'buy', price: entry.price, currency: entry.currency, ...limit }
  }
  return { state: 'unavailable' }
}

export const isLicensedCatalogId = (id: string): boolean => LICENSED_CATALOG.some((e) => e.id === id)

/* ------------------------------------------------------------ revalidation */

export interface InstalledLicensed {
  id: string
  name: string
  copyright: string
  publisher?: string
}

export interface Verdicts {
  /** Refunded or revoked: the only two answers that remove a translation. */
  remove: Array<{ id: string; reason: 'refunded' | 'revoked' }>
  /** The notice or name the store now gives, where it changed. */
  refresh: Array<{ id: string; name: string; copyright: string; publisher: string }>
}

/**
 * What one answer from the store does to the licensed translations installed.
 *
 * Only an explicit `refunded` or `revoked` removes anything. A translation the
 * store does not list, an answer without a licence (signed out), `none` (this
 * computer signed in to another account) — all of these keep it: a church must
 * be able to run a service offline, or on a morning the site is down, and a
 * network failure never reaches here at all.
 */
export function verdicts(installed: InstalledLicensed[], entries: StoreEntry[]): Verdicts {
  const out: Verdicts = { remove: [], refresh: [] }
  for (const t of installed) {
    const entry = entries.find((e) => e.id === t.id)
    if (!entry) continue
    if (entry.licence === 'refunded' || entry.licence === 'revoked') {
      out.remove.push({ id: t.id, reason: entry.licence })
      continue
    }
    const copyright = entry.copyright || t.copyright
    const name = entry.name || t.name
    const publisher = entry.publisher || t.publisher || ''
    if (copyright !== t.copyright || name !== t.name || publisher !== (t.publisher ?? '')) {
      out.refresh.push({ id: t.id, name, copyright, publisher })
    }
  }
  return out
}

/** A day between checks, and an hour before trying again after one could not reach the store. */
export const REVALIDATE_MS = 24 * 60 * 60_000
export const REVALIDATE_RETRY_MS = 60 * 60_000

/** Whether a check is due, given when the last one reached the store. */
export const revalidationDue = (lastOkAt: number | null, lastTryAt: number | null, now: number): boolean => {
  if (lastOkAt !== null && now - lastOkAt < REVALIDATE_MS) return false
  if (lastTryAt !== null && now - lastTryAt < REVALIDATE_RETRY_MS) return false
  return true
}

/* ------------------------------------------------------------ the gateway */

export interface StoreDeps {
  gateway: () => string
  /** A device bearer, or null when signed out. */
  token: () => Promise<string | null>
}

/** An answer the gateway gave on purpose, as opposed to a network failure. */
export class StoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message)
    this.name = 'StoreError'
  }
}

const request = async (url: string, init: RequestInit, timeoutMs: number): Promise<Response> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err) {
    if (controller.signal.aborted) throw new Error(tr('The AutoSermon store did not answer. Try again later.'))
    throw err instanceof Error ? err : new Error(String(err))
  } finally {
    clearTimeout(timer)
  }
}

const refusal = async (res: Response): Promise<StoreError> => {
  let body: Record<string, unknown> = {}
  try {
    body = (await res.json()) as Record<string, unknown>
  } catch {
    body = {}
  }
  const error = typeof body.error === 'string' && body.error ? serverText(body.error) : tr('The AutoSermon store is not available. Try again later.')
  return new StoreError(error, res.status, typeof body.code === 'string' ? body.code : 'refused')
}

/**
 * The store's catalogue, with this account's licences when signed in. Null when
 * the store could not be reached or answered something unreadable — never an
 * empty list, which would read as "nothing is owned".
 */
export async function fetchStoreCatalog(
  deps: StoreDeps,
  timeoutMs: number
): Promise<{ entries: StoreEntry[]; signedIn: boolean } | null> {
  try {
    const token = await deps.token()
    const res = await request(
      `${deps.gateway()}/api/v1/bibles`,
      { headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } },
      timeoutMs
    )
    if (!res.ok) return null
    return parseStoreCatalog(await res.json())
  } catch {
    return null
  }
}

/** A Stripe Checkout url for this account, or the store's reason why not. */
export async function startCheckout(deps: StoreDeps, id: string, timeoutMs: number): Promise<string> {
  const token = await deps.token()
  if (!token) throw new StoreError(tr('Sign in to buy translations.'), 401, 'signed_out')
  const res = await request(
    `${deps.gateway()}/api/v1/bibles/checkout`,
    {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ id })
    },
    timeoutMs
  )
  if (!res.ok) throw await refusal(res)
  const body = (await res.json()) as { url?: unknown }
  const url = typeof body.url === 'string' ? body.url : ''
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(tr('The store did not return a checkout page.'))
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(tr('The store did not return a checkout page.'))
  return parsed.toString()
}

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/**
 * The translation's text, as the owner uploaded it. Refused unless its SHA-256
 * matches the one the gateway sends with it: a truncated or altered download
 * must never be installed as a church's Bible.
 */
export async function downloadText(deps: StoreDeps, id: string, timeoutMs: number): Promise<string> {
  const token = await deps.token()
  if (!token) throw new StoreError(tr('Sign in to install licensed translations.'), 401, 'signed_out')
  const res = await request(
    `${deps.gateway()}/api/v1/bibles/${encodeURIComponent(id)}/text`,
    { headers: { accept: 'application/json', authorization: `Bearer ${token}` } },
    timeoutMs
  )
  if (!res.ok) throw await refusal(res)
  const bytes = new Uint8Array(await res.arrayBuffer())
  const expected = (res.headers.get('x-autosermon-sha256') ?? '').trim().toLowerCase()
  if (!expected || sha256Hex(bytes) !== expected) throw new Error(tr('the download did not arrive intact; try again'))
  return new TextDecoder('utf-8').decode(bytes)
}

/* ------------------------------------------------------------ the LAN API */

/**
 * How much licensed text the LAN API hands one caller.
 *
 * A passage for a screen or a phone is fine; the whole translation, a chapter
 * at a time, is not — that would be redistribution through the back door. So
 * each request is capped at a passage and each caller at a budget an hour,
 * far above what running a service asks for and far below a Bible.
 */
export const LAN_LICENSED_PER_REQUEST = 40
export const LAN_LICENSED_PER_HOUR = 600

export class VerseBudget {
  private readonly spent = new Map<string, Array<{ at: number; n: number }>>()

  constructor(
    private readonly perHour = LAN_LICENSED_PER_HOUR,
    private readonly windowMs = 60 * 60_000
  ) {}

  /** Takes up to `wanted` verses for `caller`; the number granted, 0 when spent. */
  take(caller: string, wanted: number, now = Date.now()): number {
    const recent = (this.spent.get(caller) ?? []).filter((e) => now - e.at < this.windowMs)
    const used = recent.reduce((sum, e) => sum + e.n, 0)
    const granted = Math.max(0, Math.min(wanted, this.perHour - used))
    if (granted > 0) recent.push({ at: now, n: granted })
    this.spent.set(caller, recent)
    if (this.spent.size > 1000) {
      for (const [key, list] of this.spent) if (!list.some((e) => now - e.at < this.windowMs)) this.spent.delete(key)
    }
    return granted
  }
}
