/**
 * The Bible store's rules and arithmetic, with nothing running.
 *
 * What is under test is what decides money and law: whether a translation may
 * be sold at all, what a church holds after a refund, the royalty owed each
 * publisher, and the signature that keeps the text private in Spaces.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BIBLE_SEED } from '../src/lib/bible-seed'
import { bibleId, formatPrice, licenceOf, purchasable, saleProblems, type SaleFields } from '../src/lib/bible-rules'
import { money, parseRange, royaltyOwed, royaltyRows, toCsv, type RoyaltyPurchase } from '../src/lib/royalties'
import { objectUrl, presign } from '../src/lib/sigv4'

/* ----------------------------------------------------------------- sale */

const ready: SaleFields & { onSale: boolean } = {
  licensedAt: new Date('2026-11-01T00:00:00Z'),
  price: 1499,
  currency: 'usd',
  royaltyBps: 1500,
  royaltyFixed: 0,
  copyright: 'Scripture taken from the Test Translation. Used by permission.',
  storageKey: 'bibles/TST/abc.json',
  textSha256: 'abc',
  onSale: true
}

describe('what may be sold', () => {
  it('sells a translation only with a licence, a price, royalty terms, a notice and the text', () => {
    expect(saleProblems(ready)).toEqual([])
    expect(purchasable(ready)).toBe(true)
    const without: Array<[Partial<SaleFields>, string]> = [
      [{ licensedAt: null }, 'no licence is recorded'],
      [{ price: null }, 'no price'],
      [{ price: 0 }, 'no price'],
      [{ currency: 'dollars' }, 'no currency'],
      [{ royaltyBps: 0, royaltyFixed: 0 }, 'no royalty terms'],
      [{ copyright: '  ' }, 'no copyright notice'],
      [{ storageKey: null }, 'no text uploaded'],
      [{ textSha256: null }, 'no text uploaded']
    ]
    for (const [change, problem] of without) {
      const p = { ...ready, ...change }
      expect(saleProblems(p), problem).toContain(problem)
      expect(purchasable(p), problem).toBe(false)
    }
  })

  it('accepts a fixed royalty per copy in place of a percentage', () => {
    expect(saleProblems({ ...ready, royaltyBps: 0, royaltyFixed: 150 })).toEqual([])
  })

  it('never sells what the owner has not switched on, however complete', () => {
    expect(purchasable({ ...ready, onSale: false })).toBe(false)
  })

  it('reads ids the way the app does', () => {
    expect(bibleId(' niv ')).toBe('NIV')
    expect(bibleId('n.k.j.v')).toBe('NKJV')
    expect(bibleId('A'.repeat(20))).toHaveLength(12)
    expect(bibleId(undefined)).toBe('')
  })

  it('prices in the currency', () => {
    expect(formatPrice(1499, 'usd')).toBe('$14.99')
  })
})

describe('what a church holds', () => {
  it('owns while any purchase is paid, and is refunded or revoked only when none is', () => {
    expect(licenceOf([])).toBe('none')
    expect(licenceOf([{ status: 'PAID' }])).toBe('owned')
    expect(licenceOf([{ status: 'REFUNDED' }])).toBe('refunded')
    expect(licenceOf([{ status: 'REVOKED' }])).toBe('revoked')
    expect(licenceOf([{ status: 'REFUNDED' }, { status: 'PAID' }]), 'bought again after a refund').toBe('owned')
    expect(licenceOf([{ status: 'REFUNDED' }, { status: 'REVOKED' }])).toBe('revoked')
  })
})

/* ------------------------------------------------------------- royalties */

const buy = (over: Partial<RoyaltyPurchase>): RoyaltyPurchase => ({
  productId: 'TST',
  amount: 1000,
  currency: 'usd',
  amountRefunded: 0,
  status: 'PAID',
  stripeFee: 59,
  feeCurrency: 'usd',
  paidAt: new Date('2026-10-05T12:00:00Z'),
  refundedAt: null,
  ...over
})

const product = { id: 'TST', name: 'Test Translation', publisher: 'Test House', royaltyBps: 1000, royaltyFixed: 25 }

describe('royalties', () => {
  it('reads months and dates, both ends inclusive', () => {
    const q4 = parseRange('2026-10', '2026-12')
    expect(q4.start.toISOString()).toBe('2026-10-01T00:00:00.000Z')
    expect(q4.end.toISOString()).toBe('2027-01-01T00:00:00.000Z')
    const day = parseRange('2026-10-01', '2026-10-31')
    expect(day.end.toISOString()).toBe('2026-11-01T00:00:00.000Z')
    expect(() => parseRange('2026-12', '2026-10')).toThrow()
    expect(() => parseRange('October', '2026-10')).toThrow()
  })

  it('owes a percentage of net and a fixed amount per copy', () => {
    // 10% of 1000 − 59 fees = 94.1 -> 94, plus 25 per copy.
    expect(royaltyOwed(941, 1, product)).toBe(94 + 25)
  })

  it('counts a refund in the month it happened, and credits it back', () => {
    const purchases = [
      buy({}),
      buy({ paidAt: new Date('2026-10-20T00:00:00Z') }),
      // Sold in October, refunded in November.
      buy({ paidAt: new Date('2026-10-25T00:00:00Z'), status: 'REFUNDED', amountRefunded: 1000, refundedAt: new Date('2026-11-02T00:00:00Z') })
    ]
    const rows = royaltyRows([product], purchases, [], parseRange('2026-10', '2026-11'))
    const oct = rows.find((r) => r.month === '2026-10')!
    const nov = rows.find((r) => r.month === '2026-11')!
    expect(oct).toMatchObject({ copiesSold: 3, copiesRefunded: 0, gross: 3000, refunds: 0, stripeFees: 177, net: 2823 })
    expect(oct.royalty).toBe(Math.round(2823 * 0.1) + 3 * 25)
    expect(nov).toMatchObject({ copiesSold: 0, copiesRefunded: 1, gross: 0, refunds: 1000, net: -1000 })
    expect(nov.royalty, 'a refund after remittance is a credit').toBe(-100 - 25)
  })

  it('leaves the fees in when the licence defines net that way, and says when a fee is unknown', () => {
    const purchases = [buy({}), buy({ stripeFee: null, feeCurrency: null })]
    const [row] = royaltyRows([product], purchases, [], parseRange('2026-10', '2026-10'), { netOfFees: false })
    expect(row.net).toBe(2000)
    expect(row.feesComplete).toBe(false)
  })

  it('keeps currencies apart, and reports new installs', () => {
    const purchases = [buy({}), buy({ currency: 'gbp', feeCurrency: 'gbp' })]
    const installs = [{ productId: 'TST', firstAt: new Date('2026-10-06T00:00:00Z') }]
    const rows = royaltyRows([product], purchases, installs, parseRange('2026-10', '2026-10'))
    expect(rows.map((r) => r.currency).sort()).toEqual(['gbp', 'usd'])
    expect(rows.reduce((n, r) => n + r.newInstalls, 0)).toBe(1)
  })

  it('writes CSV with a total per translation', () => {
    const rows = royaltyRows([product], [buy({})], [], parseRange('2026-10', '2026-10'))
    const lines = toCsv(rows).trim().split('\n')
    expect(lines[0]).toContain('royalty_owed')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('2026-10')
    expect(lines[2]).toContain('total')
    expect(money(1299)).toBe('12.99')
    expect(money(-50)).toBe('-0.50')
  })

  it('quotes a name with a comma', () => {
    const rows = royaltyRows([{ ...product, name: 'Amplified Bible, Classic Edition' }], [buy({})], [], parseRange('2026-10', '2026-10'))
    expect(toCsv(rows)).toContain('"Amplified Bible, Classic Edition"')
  })
})

/* ---------------------------------------------------------------- Spaces */

describe('the signature that keeps the text private', () => {
  it('matches the worked example in AWS’s query-string authentication docs', () => {
    const url = presign({
      method: 'GET',
      url: 'https://examplebucket.s3.amazonaws.com/test.txt',
      region: 'us-east-1',
      accessKey: 'AKIAIOSFODNN7EXAMPLE',
      secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      expires: 86_400,
      now: new Date('2013-05-24T00:00:00Z')
    })
    expect(url).toContain('X-Amz-Expires=86400')
    expect(url.endsWith('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404')).toBe(true)
  })

  it('addresses objects path-style, every segment encoded', () => {
    expect(objectUrl('https://nyc3.digitaloceanspaces.com/', 'autosermon-releases', 'bibles/NIV/a b.json')).toBe(
      'https://nyc3.digitaloceanspaces.com/autosermon-releases/bibles/NIV/a%20b.json'
    )
  })
})

/* --------------------------------------------------------- app agreement */

describe('the site and the app list the same licensed translations', () => {
  it('seeds exactly the six the translations window lists', () => {
    const source = readFileSync(resolve(process.cwd(), '..', 'src', 'main', 'services', 'bible', 'licensed.ts'), 'utf8')
    const block = source.slice(source.indexOf('export const LICENSED_CATALOG'), source.indexOf('\n]', source.indexOf('export const LICENSED_CATALOG')))
    const app = [...block.matchAll(/id: '([^']+)', name: '([^']+)', publisher: '([^']+)'/g)].map((m) => ({
      id: m[1],
      name: m[2],
      publisher: m[3]
    }))
    expect(app).toEqual([...BIBLE_SEED])
    expect(BIBLE_SEED.map((t) => t.id)).toEqual(['NKJV', 'NIV', 'NLT', 'MSG', 'AMP', 'AMPC'])
  })

  it('seeds them, in the migration, not on sale', () => {
    const sql = readFileSync(resolve(process.cwd(), 'prisma', 'migrations', '20260930120000_bible_store', 'migration.sql'), 'utf8')
    for (const t of BIBLE_SEED) expect(sql).toContain(`('${t.id}', '${t.name}', '${t.publisher}', 'en', false,`)
    expect(sql).not.toMatch(/,\s*true,\s*CURRENT_TIMESTAMP/)
  })
})
