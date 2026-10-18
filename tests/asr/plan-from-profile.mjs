/**
 * A replay plan from what the church actually ran: the order of service in the
 * app's own profile, its playlists with every song in them, and the
 * presentations its items followed.
 *
 * The suite normally builds a service from its recording — a printed sheet
 * template, songs from the ground truth — which is right for a recording
 * nobody set the app up for. A Sunday the app ran live was set up: that
 * morning's schedule, its three playlists and its decks are in the profile,
 * and replaying the recording against anything else measures a different
 * service. This copies them out (reading only) into a plan the suite loads
 * with PLAN=<file>.
 *
 *   node tests/asr/plan-from-profile.mjs --service s16 --schedule "Sept 27" \
 *     --wall-start 10:11:15 \
 *     --presentation "The WORD=C:\...\sermon.pptx" \
 *     --presentation "Announcement=C:\...\Announcements.pro"
 *
 * A presentation can name the library folder it belongs in after a bar:
 * --presentation "The WORD=C:\...\sermon.pptx|Sermon Notes".
 *
 * --wall-start is the room's clock at the recording's first second, which is
 * how the sheet's printed times are put on the recording.
 * --presentation names an item by any part of its name.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const many = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))

const service = one('--service')
const scheduleName = one('--schedule')
const wallStart = one('--wall-start')
if (!service || !scheduleName || !/^\d{1,2}:\d{2}:\d{2}$/.test(wallStart ?? '')) {
  console.error('usage: plan-from-profile.mjs --service <id> --schedule <name part> --wall-start HH:MM:SS [--presentation "<item>=<file>"]…')
  process.exit(1)
}

const profile = join(process.env.APPDATA ?? '', 'autosermon', 'library')
const records = (file) => {
  const json = JSON.parse(readFileSync(join(profile, file), 'utf8'))
  return json.records ?? json
}
/*
 * Saves made since the app last wrote items.json whole are lines in
 * items.journal, after a header naming the items.json they follow. As the
 * app does, they are replayed only over that very file, and a last line cut
 * off mid-save is left out.
 */
const itemRecords = () => {
  const json = JSON.parse(readFileSync(join(profile, 'items.json'), 'utf8'))
  const list = json.records ?? json
  let text
  try {
    text = readFileSync(join(profile, 'items.journal'), 'utf8')
  } catch {
    return list
  }
  const parse = (line) => {
    try {
      return JSON.parse(line)
    } catch {
      return null
    }
  }
  const lines = text.split('\n')
  lines.pop()
  const head = parse(lines[0] ?? '')
  if (head?.journal !== 1 || typeof head.base !== 'number' || head.base !== json.savedAt) return list
  const byId = new Map(list.map((item) => [item.id, item]))
  let order = list.map((item) => item.id)
  for (const entry of lines.slice(1).map(parse)) {
    for (const item of Array.isArray(entry?.put) ? entry.put : []) {
      if (!byId.has(item.id)) order.push(item.id)
      byId.set(item.id, item)
    }
    if (Array.isArray(entry?.order)) order = entry.order
  }
  return order.map((id) => byId.get(id)).filter(Boolean)
}

const schedules = records('schedules.json')
const playlists = records('playlists.json')
const items = new Map(itemRecords().map((item) => [item.id, item]))

const schedule = schedules.find((s) => s.name.toLowerCase().includes(scheduleName.toLowerCase()))
if (!schedule) throw new Error(`no schedule named like "${scheduleName}"`)

const presentations = many('--presentation').map((spec) => {
  const at = spec.indexOf('=')
  const [file = '', folder = ''] = spec.slice(at + 1).split('|').map((part) => part.trim())
  return { item: spec.slice(0, at).trim().toLowerCase(), file, folder: folder || null }
})

const used = new Map()
const sessions = schedule.sessions.map((s) => {
  const list = s.playlistId ? playlists.find((p) => p.id === s.playlistId) : undefined
  if (list && !used.has(list.id)) used.set(list.id, list)
  const deck = presentations.find((p) => s.name.toLowerCase().includes(p.item))
  return {
    name: s.name,
    kind: s.kind ?? 'other',
    start: s.start ?? null,
    minutes: Math.round(s.duration / 60),
    playlist: list?.name ?? null,
    presentation: deck?.file ?? null,
    presentationFolder: deck?.folder ?? null,
    ...(s.autoLive ? { autoLive: s.autoLive } : {})
  }
})

const lists = [...used.values()].map((list) => ({
  name: list.name,
  items: list.itemIds.map((id) => items.get(id)).filter((item) => item && item.kind === 'song')
}))

const out = `.cache/runs/plan-${service}.json`
writeFileSync(out, `${JSON.stringify({ service, wallStart, name: schedule.name, sessions, playlists: lists }, null, 1)}\n`)
console.log(`${schedule.name}: ${sessions.length} items, ${lists.length} playlists (${lists.map((l) => l.items.length).join(', ')} songs), ${sessions.filter((s) => s.presentation).length} presentations -> ${out}`)
