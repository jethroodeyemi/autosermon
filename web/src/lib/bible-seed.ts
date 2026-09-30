/**
 * The licensed translations the app lists under Official translations.
 *
 * Seeded not on sale, with no price, no copyright notice and no text
 * (prisma/migrations/20260930120000_bible_store and prisma/seed.ts): until a
 * publisher has signed a licence, none of these may be sold. The desktop keeps
 * the same six in src/main/services/bible/licensed.ts, and a test holds the
 * two lists equal. No imports, so the seed script can read it on its own.
 */
export const BIBLE_SEED: ReadonlyArray<{ id: string; name: string; publisher: string }> = [
  { id: 'NKJV', name: 'New King James Version', publisher: 'Thomas Nelson (HarperCollins Christian Publishing)' },
  { id: 'NIV', name: 'New International Version', publisher: 'Biblica' },
  { id: 'NLT', name: 'New Living Translation', publisher: 'Tyndale House Publishers' },
  { id: 'MSG', name: 'The Message', publisher: 'NavPress' },
  { id: 'AMP', name: 'Amplified Bible', publisher: 'The Lockman Foundation' },
  { id: 'AMPC', name: 'Amplified Bible, Classic Edition', publisher: 'The Lockman Foundation' }
]
