/**
 * Seeds what the site needs to exist before anyone signs in: the licensed
 * Bible translations the app lists, NOT on sale.
 *
 *   npx prisma db seed           # DATABASE_URL from web/.env, or the environment
 *
 * Existing rows are never touched, so re-running it cannot take a configured
 * translation off sale or change its price: scripts/bible-product.mjs owns
 * every field after the first insert. The bible_store migration seeds the same
 * rows; this is for a database made with `prisma db push`.
 */
import { PrismaClient } from '@prisma/client'
import { BIBLE_SEED } from '../src/lib/bible-seed'

const prisma = new PrismaClient()

async function main(): Promise<void> {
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
