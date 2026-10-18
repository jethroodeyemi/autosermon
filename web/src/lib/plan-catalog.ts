/**
 * The plan catalogue, read from the PlanTier table. Server only.
 *
 * Reads go through a cache in this process that lives 30 seconds: the
 * pricing page, the workspace and every gateway check read the catalogue, and
 * a tier the owner switches off may take that long to leave them. Checkout
 * asks for a fresh read instead, so nobody starts paying for a tier switched
 * off a moment ago.
 *
 * Nothing here fails. A database that cannot be read (down, or the table not
 * migrated yet, so the code can deploy first) answers with the last catalogue
 * read, else the built-in tiers (lib/plan-seed.ts); a table with no rows
 * answers with the built-in tiers too, and a bad row is handled in
 * `catalogFrom`. Each problem is logged once rather than on every request.
 */
import type { Plan as DbPlan } from '@prisma/client'
import { prisma } from './db'
import { builtInCatalog, catalogFrom, planInForce, type PlanCatalog, type PlanInForce } from './plans'

/** How long a read is reused. */
export const PLAN_CACHE_MS = 30_000

let cached: { catalog: PlanCatalog; at: number } | null = null
/** The last catalogue the database answered with, problems and all. */
let lastRead: PlanCatalog | null = null
/** One read at a time: a burst of requests after the cache expires shares it. */
let reading: Promise<PlanCatalog> | null = null
let unreadable = false
const logged = new Set<string>()

async function read(): Promise<PlanCatalog> {
  try {
    const rows = await prisma.planTier.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
    if (unreadable) console.warn('plans: the plan tiers can be read again')
    unreadable = false
    /*
     * No rows at all is a table made but never seeded (`prisma db push` alone
     * does that), not an owner who means to sell nothing: Free could not be
     * missing otherwise. Offer the built-in tiers until it is seeded.
     */
    if (rows.length === 0) {
      if (!logged.has('empty')) console.error('plans: the PlanTier table is empty; showing the built-in tiers until it is seeded')
      logged.add('empty')
      return builtInCatalog()
    }
    const catalog = catalogFrom(rows, { previous: lastRead })
    // A row fixed and broken again the same way is worth saying twice.
    if (catalog.notes.length === 0) logged.clear()
    for (const note of catalog.notes) {
      if (logged.has(note)) continue
      logged.add(note)
      console.warn(`plans: ${note}`)
    }
    lastRead = catalog
    return catalog
  } catch (err) {
    if (!unreadable && (err as { code?: string }).code === 'P2021') {
      console.error('plans: the PlanTier table does not exist yet; showing the built-in tiers until the migration runs')
    } else if (!unreadable) {
      const showing = lastRead ? 'the last ones read' : 'the built-in tiers'
      console.error(`plans: could not read the plan tiers; showing ${showing}:`, err instanceof Error ? err.message : err)
    }
    unreadable = true
    return lastRead ?? builtInCatalog()
  }
}

/**
 * The catalogue. `fresh` skips the cache, for checkout: a refusal there has
 * to reflect the table as it is, not as it was half a minute ago.
 */
export async function planCatalog(options: { fresh?: boolean } = {}): Promise<PlanCatalog> {
  if (!options.fresh && cached && Date.now() - cached.at < PLAN_CACHE_MS) return cached.catalog
  reading ??= read().finally(() => {
    reading = null
  })
  const catalog = await reading
  cached = { catalog, at: Date.now() }
  return catalog
}

/** Forgets the cached read, so the next one goes to the database. */
export function invalidatePlanCatalog(): void {
  cached = null
}

/**
 * The tier a subscription pays for, the one whose limits apply, and the
 * catalogue both came from. Replaces reading a plan's limits out of code.
 */
export async function planForSubscription(
  sub: { plan: DbPlan; status: string } | null | undefined
): Promise<PlanInForce & { catalog: PlanCatalog }> {
  const catalog = await planCatalog()
  return { ...planInForce(catalog, sub), catalog }
}
