/**
 * The plan_tiers and plan_tier_guards migrations against the seed and the schema.
 *
 * Production gets its tiers from this SQL, not from lib/plan-seed.ts, so the
 * two copies of today's tiers must be the same down to the last bullet: a
 * figure that differed would change what churches are charged or allowed the
 * day the migration runs. The table the first creates must be exactly the one
 * schema.prisma describes, or the client would read columns that are not
 * there, and a database made with `prisma db push` would not be one file away
 * from a migrated one. Nothing here needs a database.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BILLABLE_IDS } from '../src/lib/plan-rules'
import { PLAN_SEED } from '../src/lib/plan-seed'

const WEB = process.cwd()
const read = (name: string): string => readFileSync(resolve(WEB, 'prisma', 'migrations', name, 'migration.sql'), 'utf8')
/** The table, as Prisma writes it. */
const table = read('20261018120000_plan_tiers')
/** The CHECK constraints and the rows, which `prisma db push` leaves out. */
const sql = read('20261018120100_plan_tier_guards')

/** The SQL statements in a file, comments dropped and spaces collapsed. */
const statements = (text: string): string[] =>
  text
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

type Value = string | number | boolean | null | string[]

/** The INSERT's column names and value tuples, read with a small literal reader. */
function seedRows(): Array<Record<string, Value>> {
  const insert = sql.indexOf('INSERT INTO "PlanTier"')
  const values = sql.indexOf('VALUES', insert)
  const columns = [...sql.slice(insert, values).matchAll(/"(\w+)"/g)].map((m) => m[1]).slice(1)
  const body = sql.slice(values + 'VALUES'.length, sql.indexOf('ON CONFLICT', values))

  let i = 0
  const blank = (): void => {
    while (i < body.length && /[\s,]/.test(body[i])) i++
  }
  const text = (): string => {
    let out = ''
    i++
    for (;;) {
      if (body[i] === "'" && body[i + 1] === "'") {
        out += "'"
        i += 2
      } else if (body[i] === "'") {
        i++
        return out
      } else {
        out += body[i++]
      }
    }
  }
  const value = (): Value => {
    if (body[i] === "'") return text()
    if (body.startsWith('ARRAY[', i)) {
      i += 'ARRAY['.length
      const items: string[] = []
      for (blank(); body[i] !== ']'; blank()) items.push(text())
      i++
      return items
    }
    const word = /^(NULL|true|false|CURRENT_TIMESTAMP|\d+)/.exec(body.slice(i))
    if (!word) throw new Error(`cannot read the seed at: ${body.slice(i, i + 40)}`)
    i += word[0].length
    if (word[0] === 'NULL') return null
    if (word[0] === 'true' || word[0] === 'false') return word[0] === 'true'
    if (word[0] === 'CURRENT_TIMESTAMP') return word[0]
    return Number(word[0])
  }

  const rows: Array<Record<string, Value>> = []
  for (blank(); i < body.length; blank()) {
    if (body[i] !== '(') throw new Error(`expected a row at: ${body.slice(i, i + 40)}`)
    i++
    const row: Value[] = []
    for (blank(); body[i] !== ')'; blank()) row.push(value())
    i++
    expect(row, `row ${rows.length + 1} has ${row.length} values for ${columns.length} columns`).toHaveLength(columns.length)
    rows.push(Object.fromEntries(columns.map((c, n) => [c, row[n]])))
  }
  return rows
}

describe('the plan_tier_guards migration', () => {
  const rows = seedRows()

  it('seeds exactly the tiers lib/plan-seed.ts holds, in order', () => {
    expect(rows.map((r) => r.id)).toEqual(PLAN_SEED.map((t) => t.id))
  })

  it.each(PLAN_SEED.map((t) => [t.id, t] as const))('seeds %s field for field, every bullet included', (id, tier) => {
    const row = rows.find((r) => r.id === id)!
    const { bullets, ...fields } = tier
    for (const [key, want] of Object.entries(fields)) expect(row[key], `${id}.${key}`).toEqual(want)
    expect(JSON.parse(String(row.bullets)), `${id}.bullets`).toEqual(bullets)
    expect(row.updatedAt).toBe('CURRENT_TIMESTAMP')
  })

  it('quotes only Scale, and gives no quoted or free tier a Stripe key', () => {
    expect(rows.filter((r) => r.quoted).map((r) => r.id)).toEqual(['scale'])
    for (const r of rows.filter((row) => row.quoted || row.id === 'free')) {
      expect(r.stripeLookupMonthly, String(r.id)).toBeNull()
      expect(r.stripeLookupYearly, String(r.id)).toBeNull()
    }
  })

  it('never overwrites a row the owner has edited', () => {
    expect(sql).toMatch(/ON CONFLICT \("id"\) DO NOTHING;\s*$/)
  })

  it('guards hand edits with CHECK constraints', () => {
    for (const name of ['id', 'free', 'quoted', 'billable', 'amounts', 'currency', 'content']) {
      expect(sql, name).toContain(`ADD CONSTRAINT "PlanTier_${name}_check" CHECK`)
    }
  })

  it('lets only the tiers a subscription can record go unquoted', () => {
    const billable = statements(sql).find((s) => s.includes('"PlanTier_billable_check"'))
    expect(billable).toContain(`CHECK ( "quoted" OR "id" IN (${BILLABLE_IDS.map((id) => `'${id}'`).join(', ')}) )`)
  })

  it('creates nothing, so a database made with db push can run it as it is', () => {
    const guard = /^ALTER TABLE "PlanTier" ADD CONSTRAINT "PlanTier_\w+_check" CHECK /
    expect(statements(sql).filter((s) => !guard.test(s) && !s.startsWith('INSERT INTO "PlanTier"'))).toEqual([])
  })
})

describe('the plan_tiers migration', () => {
  it(
    'creates exactly the table schema.prisma describes, and nothing else',
    () => {
      // What Prisma itself would write for the model, from an empty database.
      const prisma = resolve(WEB, 'node_modules', 'prisma', 'build', 'index.js')
      const expected = execFileSync(
        process.execPath,
        [prisma, 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
        { cwd: WEB, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      )
      const ours = (text: string): string[] => statements(text).filter((s) => /"PlanTier"|"AllowancePeriod"/.test(s))
      expect(statements(table)).toEqual(ours(expected))
    },
    60_000
  )
})
