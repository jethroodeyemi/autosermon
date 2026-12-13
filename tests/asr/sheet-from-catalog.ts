/**
 * A service's order of service from the church mailbox (.cache/pst/catalog.json)
 * as the app's sessions, for director-pass.test.ts (SHEET=).
 *
 * The kinds are what the app makes of each name (segmentKind), the durations
 * the sheet's minutes, and every singing item sings the service's playlist.
 * Items before the replay's audio begins (a workers' prayer meeting, Sunday
 * school) are dropped from the front with --from <item name prefix>.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/sheet-from-catalog.ts -- <video id> <out.json> [--from "Praise"]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { segmentKind } from '../../src/shared/types'

const args = process.argv.slice(2).filter((a) => a !== '--')
const fromAt = args.indexOf('--from')
const from = fromAt >= 0 ? args[fromAt + 1] : null
const [id, out] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--from'))
if (!id || !out) {
  console.error('usage: sheet-from-catalog.ts <video id> <out.json> [--from <item name prefix>]')
  process.exit(1)
}
const catalog = JSON.parse(readFileSync('.cache/pst/catalog.json', 'utf8')) as Array<{ video?: string; orderOfService?: Array<{ name: string; start?: string; minutes?: number }> }>
const service = catalog.find((s) => s.video === id)
if (!service?.orderOfService?.length) {
  console.error(`${id}: no order of service in the catalogue`)
  process.exit(1)
}
let items = service.orderOfService
if (from) {
  const first = items.findIndex((i) => i.name.toLowerCase().startsWith(from.toLowerCase()))
  if (first > 0) items = items.slice(first)
}
const sessions = items.map((item, i) => ({
  id: `s${i + 1}`,
  name: item.name,
  start: item.start,
  duration: Math.max(1, item.minutes ?? 10) * 60,
  kind: segmentKind(item.name),
  triggered: false,
  playlistId: 'worship'
}))
writeFileSync(out, JSON.stringify(sessions, null, 1))
for (const s of sessions) console.log(`${(s.start ?? '').padEnd(6)} ${String(s.duration / 60).padStart(3)} min  ${s.kind.padEnd(12)} ${s.name}`)
