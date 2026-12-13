/**
 * What errors copies of AutoSermon are hitting, from the error reports of the
 * copies whose operators turned them on.
 *
 *   node scripts/errors.mjs --prod
 *   node scripts/errors.mjs --prod --days 7
 *   node scripts/errors.mjs --prod --exclude id1,id2   (leave your own copies out)
 *   node scripts/errors.mjs --prod --json
 *
 * Groups the ErrorReport rows (api/v1/errors) by where, message and the top
 * code location: how often, on how many copies, which versions, first and last
 * seen. Reads DATABASE_URL from web/.env, or web/.env.production with --prod,
 * or the environment (which wins). Writes nothing and prints no secret.
 */
import { databaseHost, has, loadEnv, prismaFor } from './lib/env.mjs'

const DAY = 24 * 60 * 60 * 1000
const arg = (name) => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : undefined
}
const days = Number(arg('days') ?? 30)
const exclude = (arg('exclude') ?? '').split(',').map((s) => s.trim()).filter(Boolean)

const loaded = loadEnv()
const prisma = await prismaFor(loaded)

try {
  const rows = await prisma.errorReport.findMany({
    where: { receivedAt: { gte: new Date(Date.now() - days * DAY) }, ...(exclude.length ? { installId: { notIn: exclude } } : {}) },
    orderBy: { lastAt: 'desc' }
  })
  const groups = new Map()
  for (const r of rows) {
    const top = r.stack.split('\n')[0] ?? ''
    const key = `${r.where}|${r.message.replace(/\d+/g, '#')}|${top}`
    const g = groups.get(key) ?? { where: r.where, message: r.message, top, count: 0, copies: new Set(), versions: new Set(), platforms: new Set(), firstAt: r.firstAt, lastAt: r.lastAt, stack: r.stack }
    g.count += r.count
    g.copies.add(r.installId)
    g.versions.add(r.appVersion)
    if (r.platform) g.platforms.add(r.platform)
    if (r.firstAt < g.firstAt) g.firstAt = r.firstAt
    if (r.lastAt > g.lastAt) g.lastAt = r.lastAt
    groups.set(key, g)
  }
  const list = [...groups.values()]
    .map((g) => ({ ...g, copies: g.copies.size, versions: [...g.versions].sort(), platforms: [...g.platforms].sort() }))
    .sort((a, b) => b.copies - a.copies || b.count - a.count)

  if (has('json')) {
    console.log(JSON.stringify({ days, reports: rows.length, copies: new Set(rows.map((r) => r.installId)).size, errors: list }, null, 2))
  } else {
    console.error(`Database: ${databaseHost(loaded)}`)
    console.log(`Last ${days} days: ${rows.length} rows from ${new Set(rows.map((r) => r.installId)).size} copies, ${list.length} kinds of error`)
    for (const g of list) {
      console.log('')
      console.log(`${g.copies} ${g.copies === 1 ? 'copy' : 'copies'}, ${g.count}x  [${g.where}]  ${g.message}`)
      console.log(`  versions ${g.versions.join(', ')}  ${g.platforms.join(', ')}  first ${g.firstAt.toISOString().slice(0, 16)}  last ${g.lastAt.toISOString().slice(0, 16)}`)
      if (g.stack) console.log(g.stack.split('\n').map((l) => `    ${l}`).join('\n'))
    }
  }
} finally {
  await prisma.$disconnect()
}
