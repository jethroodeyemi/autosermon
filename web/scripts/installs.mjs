/**
 * How many copies of AutoSermon are in use, signed in or not.
 *
 *   node scripts/installs.mjs --prod
 *   node scripts/installs.mjs --prod --json
 *
 * Read from the Install rows the app's daily anonymous check-in writes
 * (api/v1/installs): totals, how many checked in lately, new copies, and the
 * split by system, version, country and where they were installed from.
 * Active means a check-in within the window; a copy turned off in Settings,
 * or never connected, is not seen at all.
 *
 * Reads DATABASE_URL from web/.env, or web/.env.production with --prod, or the
 * environment (which wins). Writes nothing and prints no secret.
 */
import { databaseHost, has, loadEnv, prismaFor } from './lib/env.mjs'

const DAY = 24 * 60 * 60 * 1000
const loaded = loadEnv()
const prisma = await prismaFor(loaded)

try {
  const now = Date.now()
  const since = (days) => new Date(now - days * DAY)
  const count = (where = {}) => prisma.install.count({ where })
  const split = async (by, where = {}) =>
    (await prisma.install.groupBy({ by: [by], where, _count: { _all: true }, orderBy: { _count: { id: 'desc' } } })).map(
      (row) => [row[by] ?? 'unknown', row._count._all]
    )

  const active30 = { lastSeenAt: { gte: since(30) } }
  const report = {
    copies: await count(),
    active: { day: await count({ lastSeenAt: { gte: since(1) } }), week: await count({ lastSeenAt: { gte: since(7) } }), month: await count(active30) },
    new: { week: await count({ firstSeenAt: { gte: since(7) } }), month: await count({ firstSeenAt: { gte: since(30) } }) },
    signedIn: await count({ ...active30, signedIn: true }),
    // The rest are over the copies active this month: what is in use, not what was ever tried.
    platform: await split('platform', active30),
    version: await split('appVersion', active30),
    country: await split('country', active30),
    source: await split('source', active30)
  }

  if (has('json')) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.error(`Database: ${databaseHost(loaded)}`)
    const lines = [
      `Copies seen ever         ${report.copies}`,
      `Active today / 7 / 30 d  ${report.active.day} / ${report.active.week} / ${report.active.month}`,
      `New in 7 / 30 days       ${report.new.week} / ${report.new.month}`,
      `Signed in (active 30 d)  ${report.signedIn}`
    ]
    const table = (title, rows) => {
      lines.push('', `${title} (active 30 d)`)
      for (const [key, n] of rows.slice(0, 15)) lines.push(`  ${String(key).padEnd(22)} ${n}`)
    }
    table('System', report.platform)
    table('Version', report.version)
    table('Country', report.country)
    table('Installed from', report.source)
    console.log(lines.join('\n'))
  }
} finally {
  await prisma.$disconnect()
}
