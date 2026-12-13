/**
 * What the church's own operator put on the screens, read off the service's
 * video: the livestream carries the lyrics as a lower third (and the stage
 * screen behind the singers shows the same slide).
 *
 *   1. the video at 360p (yt-dlp), once: .cache/corpus/video/<id>.*
 *   2. the lower third, cropped, FPS frames a second (ffmpeg)
 *   3. Windows OCR on each frame (.cache/tools/ocr/ocr.ps1): .cache/corpus/ocr/<id>.jsonl
 *   4. each frame's text matched to a library slide: .cache/corpus/operator/<id>.json
 *
 * Out: { id, fps, segments: [{ from, to, itemId, name, slide, text }] } where
 * itemId is null for text that is no song slide (a scripture, a notice). A
 * human operator is a reference, not the truth: they are late, and now and then
 * put up the wrong slide (29 Nov 2026, "The smoke of my worship" for "The
 * fragrance of my worship" for eleven seconds).
 *
 *   npx vite-node --config vitest.config.ts tests/asr/operator-timeline.mjs -- <id> [--crop W:H:X:Y] [--fps 2] [--force]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'

const { lyricKeys } = await import('../../src/main/services/director/songs.ts')
const { slideLines } = await import('../../src/main/services/director/song-tracker.ts')

const args = process.argv.slice(2).filter((a) => a !== '--')
// The first word that is not an option or an option's value: a video id may begin with a digit (23wua8WK18Q).
const id = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--force'))
const opt = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : fallback
}
const FORCE = args.includes('--force')
const FPS = Number(opt('fps', 2))
// The lower third of a 640x360 frame: x 20-620, y 268-348.
const CROP = opt('crop', '600:80:20:268')
if (!id) {
  console.error('usage: operator-timeline.mjs <id> [--crop W:H:X:Y] [--fps 2] [--force]')
  process.exit(1)
}
const TOOLS = '.cache/tools'
const VIDEO_DIR = '.cache/corpus/video'
const FRAMES = `.cache/corpus/frames/${id}`
const OCR = `.cache/corpus/ocr/${id}.jsonl`
const OUT = `.cache/corpus/operator/${id}.json`
for (const dir of [VIDEO_DIR, '.cache/corpus/ocr', '.cache/corpus/operator']) mkdirSync(dir, { recursive: true })

const run = (what, cmd, cmdArgs) => {
  const t0 = Date.now()
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (r.status !== 0) {
    console.error(`${id}: ${what} failed\n${r.stderr?.slice(-2000)}\n${r.stdout?.slice(-2000)}`)
    process.exit(1)
  }
  console.error(`${id}: ${what} (${Math.round((Date.now() - t0) / 1000)} s)`)
}

// 1. The video.
let video = readdirSync(VIDEO_DIR).find((f) => f.startsWith(`${id}.`) && !f.endsWith('.log') && !f.endsWith('.part'))
if (!video) {
  run('video', `${TOOLS}/yt-dlp.exe`, ['-q', '--no-warnings', '-f', 'best[height<=360]/bestvideo[height<=360]', '-o', `${VIDEO_DIR}/${id}.%(ext)s`, '--ffmpeg-location', `${TOOLS}/ffmpeg.exe`, `https://www.youtube.com/watch?v=${id}`])
  video = readdirSync(VIDEO_DIR).find((f) => f.startsWith(`${id}.`) && !f.endsWith('.log') && !f.endsWith('.part'))
}

// 2-3. Frames and their text.
if (FORCE || !existsSync(OCR)) {
  rmSync(FRAMES, { recursive: true, force: true })
  mkdirSync(FRAMES, { recursive: true })
  run('frames', `${TOOLS}/ffmpeg.exe`, ['-loglevel', 'error', '-i', `${VIDEO_DIR}/${video}`, '-vf', `fps=${FPS},crop=${CROP},scale=iw*2:ih*2`, `${FRAMES}/f%06d.png`])
  run('ocr', 'powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `${TOOLS}/ocr/ocr.ps1`, FRAMES, OCR])
  rmSync(FRAMES, { recursive: true, force: true })
}

// 4. Each frame's text against the library's slides.
const library = JSON.parse(readFileSync('.cache/profiles/dev/library/items.json', 'utf8')).records.filter((r) => r.kind === 'song')
/** Key -> the slides that have it, as "itemId#slide". */
const index = new Map()
const slideKeys = new Map()
for (const item of library) {
  item.slides.forEach((slide, s) => {
    const keys = slideLines(slide).flatMap((t) => lyricKeys(t))
    if (!keys.length) return
    const ref = `${item.id}#${s}`
    slideKeys.set(ref, { keys, item, slide: s })
    for (const key of new Set(keys)) {
      if (!index.has(key)) index.set(key, [])
      index.get(key).push(ref)
    }
  })
}
/** The slide whose words these are: most keys shared, both ways, or null. */
const match = (keys) => {
  if (keys.length < 2) return null
  const counts = new Map()
  for (const key of new Set(keys)) for (const ref of index.get(key) ?? []) counts.set(ref, (counts.get(ref) ?? 0) + 1)
  let best = null
  let bestScore = 0
  const mine = new Set(keys)
  for (const [ref, n] of counts) {
    const theirs = new Set(slideKeys.get(ref).keys)
    // Shared distinct keys over the larger set: a slide and its near twin differ by a word.
    const score = n / Math.max(mine.size, theirs.size)
    if (score > bestScore || (score === bestScore && best && ref < best)) {
      best = ref
      bestScore = score
    }
  }
  return bestScore >= 0.6 ? { ...slideKeys.get(best), score: bestScore } : null
}

const frames = readFileSync(OCR, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .map((f) => ({ at: (Number(/(\d+)/.exec(f.file)[1]) - 1) / FPS, text: (Array.isArray(f.lines) ? f.lines : f.lines ? [f.lines] : []).join(' / ').trim() }))
  .sort((a, b) => a.at - b.at)
const segments = []
for (const f of frames) {
  const m = f.text ? match(lyricKeys(f.text)) : null
  const what = !f.text ? null : m ? { itemId: m.item.id, name: m.item.name, slide: m.slide } : { itemId: null, name: null, slide: null }
  const last = segments[segments.length - 1]
  const same = last && what && last.itemId === what.itemId && last.slide === what.slide && (what.itemId !== null || last.text === f.text)
  if (same && f.at - last.to <= 1.5 / FPS) {
    last.to = f.at + 1 / FPS
    continue
  }
  if (!what) continue
  segments.push({ from: f.at, to: f.at + 1 / FPS, ...what, text: f.text })
}
// A frame or two of a different slide inside one slide's run is a camera cut over the lower third, not a change.
const clean = segments.filter((s, i) => {
  const before = segments[i - 1]
  const after = segments[i + 1]
  return !(s.to - s.from <= 1 / FPS + 0.01 && before && after && before.itemId === after.itemId && before.slide === after.slide)
})
writeFileSync(OUT, JSON.stringify({ id, fps: FPS, crop: CROP, segments: clean }, null, 1))
const songs = new Set(clean.filter((s) => s.itemId).map((s) => s.name))
console.error(`${id}: ${clean.length} segments, ${clean.filter((s) => s.itemId).length} song slides from ${songs.size} songs: ${[...songs].join('; ')}`)
