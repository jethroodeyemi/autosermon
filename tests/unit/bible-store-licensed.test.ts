/**
 * Licensed Bible translations: what the store's answer means in the app.
 *
 * The rules that matter most are the ones that decide whether a church loses
 * its Bible. Only an explicit refunded or revoked removes a translation. A
 * store that cannot be reached, an answer without a licence (signed out), a
 * translation the store does not list, or "none" (another account) all keep
 * it — a service has to run offline, on a morning the site is down.
 */
import { describe, expect, it } from 'vitest'
import {
  LAN_LICENSED_PER_HOUR,
  LICENSED_CATALOG,
  REVALIDATE_MS,
  REVALIDATE_RETRY_MS,
  VerseBudget,
  mergeCatalog,
  offerFor,
  parseStoreCatalog,
  revalidationDue,
  verdicts,
  type StoreEntry
} from '../../src/main/services/bible/licensed'

const entry = (over: Partial<StoreEntry> = {}): StoreEntry => ({
  id: 'NIV',
  name: 'New International Version',
  publisher: 'Biblica',
  language: 'en',
  copyright: '',
  price: null,
  currency: 'usd',
  onSale: false,
  deviceLimit: null,
  ...over
})

describe('the six listed under Official translations', () => {
  it('are exactly the licensed translations the owner asked for, none of them on sale by default', () => {
    expect(LICENSED_CATALOG.map((t) => t.id)).toEqual(['NKJV', 'NIV', 'NLT', 'MSG', 'AMP', 'AMPC'])
    // Offline, every one of them is listed and none can be bought.
    for (const row of mergeCatalog(null)) expect(offerFor(row.store, false).state).toBe('unreachable')
    for (const row of mergeCatalog([])) expect(offerFor(row.store, true).state).toBe('unavailable')
  })

  it('keeps the six when the store lists them, and adds what else it sells', () => {
    const merged = mergeCatalog([entry({ id: 'NIV', copyright: 'x' }), entry({ id: 'TST', name: 'Test' })])
    expect(merged.map((t) => t.id)).toEqual(['NKJV', 'NIV', 'NLT', 'MSG', 'AMP', 'AMPC', 'TST'])
    expect(merged.find((t) => t.id === 'NIV')?.store?.copyright).toBe('x')
  })
})

describe("reading the store's answer", () => {
  it('refuses anything that is not the gateway shape, rather than reading it as "nothing owned"', () => {
    expect(parseStoreCatalog(null)).toBeNull()
    expect(parseStoreCatalog({ ok: false, translations: [] })).toBeNull()
    expect(parseStoreCatalog('<html>')).toBeNull()
  })

  it('keeps only well-formed entries and never believes an on-sale flag without a price', () => {
    const parsed = parseStoreCatalog({
      ok: true,
      signedIn: true,
      translations: [
        { id: 'niv', name: 'New International Version', publisher: 'Biblica', onSale: true, price: 1299, currency: 'USD', licence: 'owned' },
        { id: 'NLT', name: 'New Living Translation', onSale: true, price: null },
        { id: '', name: 'No id' },
        { id: 'X', name: '' },
        { id: 'AMP', name: 'Amplified', licence: 'stolen', deviceLimit: 3 }
      ]
    })
    expect(parsed?.signedIn).toBe(true)
    expect(parsed?.entries.map((e) => e.id)).toEqual(['NIV', 'NLT', 'AMP'])
    expect(parsed?.entries[0]).toMatchObject({ onSale: true, price: 1299, currency: 'usd', licence: 'owned' })
    expect(parsed?.entries[1].onSale).toBe(false)
    expect(parsed?.entries[2].licence).toBeUndefined()
    expect(parsed?.entries[2].deviceLimit).toBe(3)
  })
})

describe('what the window offers', () => {
  it('Buy only for a translation on sale, Install once owned, and nothing to press otherwise', () => {
    expect(offerFor(entry({ onSale: true, price: 999 }), true)).toEqual({ state: 'buy', price: 999, currency: 'usd' })
    expect(offerFor(entry({ onSale: true, price: 999, licence: 'owned' }), true).state).toBe('owned')
    expect(offerFor(entry({ licence: 'owned' }), true).state).toBe('owned')
    expect(offerFor(entry(), true).state).toBe('unavailable')
    expect(offerFor(entry({ onSale: true, price: null }), true).state).toBe('unavailable')
    expect(offerFor(undefined, true).state).toBe('unavailable')
    expect(offerFor(entry({ onSale: true, price: 999 }), false).state).toBe('unreachable')
  })
})

describe('revalidation', () => {
  const installed = [{ id: 'NIV', name: 'New International Version', copyright: 'Old notice', publisher: 'Biblica' }]

  it('removes a translation only on refunded or revoked', () => {
    expect(verdicts(installed, [entry({ licence: 'refunded' })]).remove).toEqual([{ id: 'NIV', reason: 'refunded' }])
    expect(verdicts(installed, [entry({ licence: 'revoked' })]).remove).toEqual([{ id: 'NIV', reason: 'revoked' }])
    for (const licence of ['owned', 'none', undefined] as const) {
      expect(verdicts(installed, [entry({ licence })]).remove, String(licence)).toEqual([])
    }
    // Not listed at all: kept.
    expect(verdicts(installed, []).remove).toEqual([])
  })

  it('takes a changed copyright notice or name from the store without touching the text', () => {
    const v = verdicts(installed, [entry({ licence: 'owned', copyright: 'New notice' })])
    expect(v.remove).toEqual([])
    expect(v.refresh).toEqual([{ id: 'NIV', name: 'New International Version', copyright: 'New notice', publisher: 'Biblica' }])
    // An empty notice from the store does not wipe the one on record.
    expect(verdicts(installed, [entry({ licence: 'owned', copyright: '' })]).refresh).toEqual([])
  })

  it('runs at start, then daily, and retries hourly after a failure', () => {
    const now = 10 * REVALIDATE_MS
    expect(revalidationDue(null, null, now)).toBe(true)
    expect(revalidationDue(now - 1000, now - 1000, now)).toBe(false)
    expect(revalidationDue(now - REVALIDATE_MS, now - REVALIDATE_MS, now)).toBe(true)
    // Offline: tried a minute ago and failed, so wait for the retry interval.
    expect(revalidationDue(now - 2 * REVALIDATE_MS, now - 60_000, now)).toBe(false)
    expect(revalidationDue(now - 2 * REVALIDATE_MS, now - REVALIDATE_RETRY_MS, now)).toBe(true)
  })
})

describe('the LAN API never serves a licensed translation whole', () => {
  it('grants passages until the hour is spent, per caller', () => {
    const budget = new VerseBudget(100, 60_000)
    expect(budget.take('10.0.0.5', 40, 0)).toBe(40)
    expect(budget.take('10.0.0.5', 40, 1)).toBe(40)
    expect(budget.take('10.0.0.5', 40, 2)).toBe(20)
    expect(budget.take('10.0.0.5', 40, 3)).toBe(0)
    // Another caller has its own budget; the window frees the first.
    expect(budget.take('10.0.0.6', 40, 4)).toBe(40)
    expect(budget.take('10.0.0.5', 40, 60_001)).toBe(40)
  })

  it('is far below a Bible an hour', () => {
    expect(LAN_LICENSED_PER_HOUR).toBeLessThan(31_102 / 10)
  })
})
