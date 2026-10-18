/**
 * Seeds what the site needs to exist before anyone signs in: the plan tiers,
 * and the licensed Bible translations the app lists, NOT on sale.
 *
 *   npx prisma db seed           # DATABASE_URL from web/.env, or the environment
 *
 * Existing rows are never touched, so re-running it cannot switch a tier back
 * on, undo a price the owner set, or take a configured translation off sale:
 * after the first insert, the owner edits plan tiers by hand and
 * scripts/bible-product.mjs owns every translation field. The plan_tier_guards
 * and bible_store migrations seed the same rows; this is for a database made
 * with `prisma db push`, which applies neither the rows nor the CHECK
 * constraints. Such a database still needs plan_tier_guards for those, and
 * this says so when it finds none.
 */
import { PrismaClient } from '@prisma/client'
import { BIBLE_SEED } from '../src/lib/bible-seed'
import { PLAN_SEED } from '../src/lib/plan-seed'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  for (const tier of PLAN_SEED) {
    const row = await prisma.planTier.upsert({
      where: { id: tier.id },
      update: {},
      create: { ...tier, bullets: tier.bullets.map((b) => ({ ...b })) }
    })
    console.log(`${row.id.padEnd(9)} ${row.active ? 'on' : 'off'}  ${row.name}`)
  }
  // Without them a hand edit can switch Free off or sell a tier no subscription can record.
  const guards = await prisma.$queryRaw<Array<{ conname: string }>>`
    SELECT conname FROM pg_constraint WHERE conrelid = '"PlanTier"'::regclass AND contype = 'c'`
  if (guards.length === 0) {
    console.warn(
      'PlanTier has no CHECK constraints. Add them with:\n' +
        '  npx prisma db execute --file prisma/migrations/20261018120100_plan_tier_guards/migration.sql --url <this database>'
    )
  }
  for (const t of BIBLE_SEED) {
    const row = await prisma.bibleProduct.upsert({
      where: { id: t.id },
      update: {},
      create: { id: t.id, name: t.name, publisher: t.publisher, language: 'en', onSale: false }
    })
    console.log(`${row.id.padEnd(5)} ${row.onSale ? 'on sale' : 'not on sale'}  ${row.name}`)
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
