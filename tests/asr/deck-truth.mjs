/**
 * Which slide of the sermon's deck the operator had up, read off the livestream.
 *
 * The stream shows the deck two ways: full screen when the producer cuts to
 * it, and on the screen behind the pulpit, partly hidden by the preacher,
 * whenever the camera is on him. Frames every two seconds of the sermon's
 * stretch are read by Windows OCR (ocr-frames.ps1, each line with its place)
 * and each frame's words are matched to the deck's slides as the app imported
 * them. A frame is a sighting of a slide only when its words are clearly that
 * slide's: several of them, far more of that slide's than any other's, and
 * at least one no other slide has.
 *
 * What is not the deck is left out before matching: a verse put up as
 * scripture (a lower third labelled "2 CHRONICLES 25:2 (KJV)" and its text,
 * which a slide quoting the same verse would otherwise match), and words on
 * nearly every frame (a ticker, the church's mark).
 *
 * Only the sermon's stretch is fetched, at 360p, in ten-minute sections that
 * are deleted as soon as their frames are cut.
 *
 *   node tests/asr/deck-truth.mjs --id <video> --deck <item.json> --from <s> --to <s> --out <truth.json>
 *     [--video <file covering the whole service>] [--frames <dir to keep the frames in>] [--reuse-ocr]
 *
 * Out: { id, from, to, deck, slides, screens: [{ at, until, deck, slide, by, frames }] } for deck-ruler.mjs
 * (slide from 0; `by` is 'full' when most of the slide was legible, else 'partial'), and beside it
 * <out>.frames.jsonl, each frame's reading and verdict.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const one = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const id = one('--id')
const deckFile = one('--deck')
const from = Number(one('--from'))
const to = Number(one('--to'))
const outFile = one('--out')
if (!id || !deckFile || !Number.isFinite(from) || !Number.isFinite(to) || !outFile) {
  console.error('usage: deck-truth.mjs --id <video> --deck <item.json> --from <s> --to <s> --out <truth.json> [--video <file>] [--frames <dir>] [--reuse-ocr]')
  process.exit(1)
}
const ocrFile = `${outFile.replace(/\.json$/, '')}.ocr.jsonl`
mkdirSync(dirname(outFile), { recursive: true })

const run = (what, cmd, cmdArgs) => {
  const t0 = Date.now()
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (r.status !== 0) {
    console.error(`${id}: ${what} failed\n${r.stderr?.slice(-2000)}\n${r.stdout?.slice(-2000)}`)
    process.exit(1)
  }
  console.error(`${id}: ${what} (${Math.round((Date.now() - t0) / 1000)} s)`)
}

/* ------------------------------------------------------------ frames and their words */

/** Frames every two seconds of `seconds` of a video from `offset`, numbered on from `first`, with a small copy of each. */
const framesOf = (video, offset, seconds, first, frames, thumbs) => {
  const r = spawnSync('ffmpeg', [
    '-v', 'error', '-ss', String(offset), '-t', String(seconds), '-i', video,
    '-filter_complex', 'fps=0.5,split=2[big][small];[big]scale=1280:720[b];[small]scale=320:180[s]',
    '-map', '[b]', '-start_number', String(first), '-q:v', '3', `${frames}/%06d.jpg`,
    '-map', '[s]', '-start_number', String(first), '-q:v', '5', `${thumbs}/%06d.jpg`
  ], { encoding: 'utf8' })
  if (r.status !== 0) console.error(`${id}: frames from ${video} failed: ${r.stderr?.slice(-300)}`)
}

/*
 * The stretch in ten-minute pieces fetched six at a time: one section comes
 * through ffmpeg at a trickle (ten minutes of 360p took three), and six side
 * by side are six trickles. Each is cut exactly where asked, so its first
 * frame is the second it starts at, and goes as soon as it is read.
 */
const PIECE = 600
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
/** How long a video file plays, or 0 while it cannot be read (ffmpeg writes the index last). */
const lengthOf = (file) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  return Number(r.stdout?.trim()) || 0
}
const fetchOnce = (start, end, file) =>
  new Promise((done) => {
    const child = spawn('yt-dlp', ['-q', '--no-warnings', '--js-runtimes', 'node', '-f', 'bestvideo[height<=360][protocol=https][ext=mp4]/bestvideo[height<=360][protocol=https]', '--download-sections', `*${start}-${end}`, '--force-keyframes-at-cuts', '-o', file, '--', id], { stdio: 'ignore' })
    child.on('exit', (code) => done(code))
  })
/*
 * From the DASH stream: a section of the HLS one comes back empty (ffmpeg
 * cannot seek in it), and yt-dlp says nothing. So a piece is ready only once
 * it plays for its length, and is fetched again if it does not.
 */
const fetchPiece = async (start, end, file) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    rmSync(file, { force: true })
    await fetchOnce(start, end, file)
    for (let waited = 0; waited < 20_000; waited += 2000) {
      if (existsSync(file) && lengthOf(file) >= end - start - 1) return true
      await sleep(2000)
    }
  }
  return false
}

if (!(args.includes('--reuse-ocr') && existsSync(ocrFile))) {
  const frames = one('--frames') ?? `.cache/campaign/deck/${id}/frames`
  rmSync(frames, { recursive: true, force: true })
  mkdirSync(frames, { recursive: true })
  // A small copy of each frame is kept, to look at when a sighting is in doubt.
  const thumbs = `${dirname(outFile)}/thumbs`
  rmSync(thumbs, { recursive: true, force: true })
  mkdirSync(thumbs, { recursive: true })
  const video = one('--video')
  if (video) framesOf(video, from, to - from, 0, frames, thumbs)
  else {
    mkdirSync('.cache/corpus/video', { recursive: true })
    const pieces = []
    for (let start = from; start < to; start += PIECE) pieces.push({ start, end: Math.min(to, start + PIECE), file: `.cache/corpus/video/${id}.${start}.mp4` })
    const t0 = Date.now()
    const queue = [...pieces]
    const lost = []
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let p = queue.shift(); p; p = queue.shift()) {
          if (await fetchPiece(p.start, p.end, p.file)) framesOf(p.file, 0, p.end - p.start, (p.start - from) / 2, frames, thumbs)
          else lost.push(`${p.start}-${p.end}`)
          rmSync(p.file, { force: true })
        }
      })
    )
    console.error(`${id}: ${pieces.length} pieces fetched and read into frames (${Math.round((Date.now() - t0) / 1000)} s)${lost.length ? `; not fetched: ${lost.join(', ')}` : ''}`)
  }
  rmSync(ocrFile, { force: true })
  run('ocr', 'powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/asr/ocr-frames.ps1', '-Dir', resolve(frames), '-Out', resolve(ocrFile), '-Start', String(from)])
  if (!one('--frames')) rmSync(frames, { recursive: true, force: true })
}

/* ------------------------------------------------------------ what the deck says */

// The follower's own way of reading a word (deck.ts speechToken), without importing the app.
const STOP = new Set(
  'the a an and or but of to in on at for with by from as is are was were be been being this that these those it its his her their our your my me you we they he she him them us i not no so do does did has have had will shall can may let all any every there here what which who whom whose when where why how than then into unto upon also just very more most such only own same too out up down over under again once about'.split(' ')
)
const token = (raw) => {
  const w = raw.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]/g, '')
  if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) return ''
  return w.replace(/(?:ing|ed|es|s)$/, '')
}
const tokensOf = (text) => text.split(/[\s\-–—/|•·,.;:!?()"“”[\]]+/).map(token).filter(Boolean)

const deck = JSON.parse(readFileSync(deckFile, 'utf8'))
const slideText = (slide) => (slide.notes?.trim() || slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n')).trim()
/*
 * And what each slide's picture says, read the way the frames are. The
 * picture is what the screens showed, and it says more than the item can:
 * text in a diagram (SmartArt) is not in the file's text boxes, so the 6 May
 * deck's two "Paul's Journey" slides came in as that title alone, and the
 * frames showing them matched the third slide's words instead.
 */
const deckDir = dirname(deckFile)
const picturesFile = join(deckDir, 'pictures.ocr.jsonl')
const pictureFiles = existsSync(deckDir) ? readdirSync(deckDir).filter((f) => /^slide-\d+\.png$/.test(f)) : []
if (!existsSync(picturesFile) && pictureFiles.length) {
  const work = join(deckDir, 'pictures-work')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  for (const f of pictureFiles) writeFileSync(join(work, `${String(Number(/\d+/.exec(f)[0])).padStart(6, '0')}.png`), readFileSync(join(deckDir, f)))
  run('ocr of the slide pictures', 'powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'tests/asr/ocr-frames.ps1', '-Dir', resolve(work), '-Out', resolve(picturesFile), '-Start', '0'])
  rmSync(work, { recursive: true, force: true })
}
const pictured = new Map()
if (existsSync(picturesFile)) {
  for (const l of readFileSync(picturesFile, 'utf8').split(/\r?\n/).filter(Boolean)) {
    const r = JSON.parse(l)
    const lines = Array.isArray(r.lines) ? r.lines : r.lines ? [r.lines] : []
    pictured.set(r.at / 2 - 1, lines.map((x) => x.t).join('\n'))
  }
}
/*
 * Only where the item has much less to say than its picture: a picture's
 * decoration is read too ("PRAY WORSHIP GROW SERVE" off a church graphic),
 * and on a slide whose words the item already has it only blurs which slide
 * a frame's words are.
 */
const slides = deck.slides.map((s, i) => {
  const own = tokensOf(slideText(s))
  const seen = tokensOf(pictured.get(i) ?? '')
  return { i, words: new Set(seen.length > 2 * own.length ? [...own, ...seen] : own) }
})
const df = new Map()
for (const s of slides) for (const w of s.words) df.set(w, (df.get(w) ?? 0) + 1)
const idf = (w) => Math.log(1 + slides.length / (df.get(w) ?? slides.length))

/* ------------------------------------------------------------ reading each frame */

const frames = readFileSync(ocrFile, 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .map((f) => ({ at: f.at, lines: Array.isArray(f.lines) ? f.lines : f.lines ? [f.lines] : [] }))
  .sort((a, b) => a.at - b.at)

/*
 * A verse put up as scripture is a lower third: a label in capitals, "2
 * CHRONICLES 25:2 (KJV)", over the verse, which starts with its number run
 * into its first word, "2And he did". The label and everything under it are
 * scripture, not the deck — the reader drops the version now and then, so
 * any of the three marks it.
 */
const VERSION = /\((?:N?KJ|NIV|NLT|ESV|AMP|MSG|NASB|TPT|CSB|GNT|NRSV)/i
const CAPS_REF = /(?:^|\s)[A-Z]{3,}(?:\s+[A-Z]{2,})*\s+\d{1,3}\s*[:.]/
const VERSE_START = /^\W{0,2}\d{1,3}\s?\W{0,2}[A-Z][a-z]/
/** A verse's first line runs on; a slide's "01 Finding Him" does not. */
const verseStart = (t) => VERSE_START.test(t) && t.split(/\s+/).length >= 6
const deckLines = (lines) => {
  const label = lines.find((l) => l.y >= 420 && (VERSION.test(l.t) || CAPS_REF.test(l.t) || verseStart(l.t)))
  return label ? lines.filter((l) => l.y < label.y - 4) : lines
}

// Words on most frames are the stream's own furniture.
const onFrames = new Map()
for (const f of frames) for (const w of new Set(tokensOf(deckLines(f.lines).map((l) => l.t).join(' ')))) onFrames.set(w, (onFrames.get(w) ?? 0) + 1)
const furniture = new Set([...onFrames].filter(([, n]) => n > frames.length * 0.4).map(([w]) => w))

/*
 * A word the reader cut short at the edge of the screen behind the pulpit,
 * "(The Practic", is still the slide's "practice": a frame's word of five
 * letters or more counts for a slide word it begins.
 */
const has = (slide, w) => slide.words.has(w) || (w.length >= 5 && [...slide.words].some((s) => s.length > w.length && s.startsWith(w)))
const canonical = (w) => (df.has(w) ? w : w.length >= 5 ? ([...df.keys()].find((s) => s.length > w.length && s.startsWith(w)) ?? w) : w)

const read = frames.map((f) => {
  const words = new Set(tokensOf(deckLines(f.lines).map((l) => l.t).join(' ')).filter((w) => !furniture.has(w)).map(canonical))
  const ranked = slides
    .map((s) => {
      const shared = [...words].filter((w) => has(s, w))
      const own = shared.filter((w) => df.get(w) === 1)
      return { i: s.i, shared, own, score: shared.reduce((n, w) => n + idf(w), 0), share: s.words.size ? shared.length / s.words.size : 0 }
    })
    .sort((a, b) => b.score - a.score)
  const [best, second] = ranked
  let slide = null
  let by = null
  if (best && best.shared.length >= 3 && best.own.length >= 1 && best.score >= 1.6 * (second?.score ?? 0)) {
    slide = best.i
    by = best.share >= 0.4 || best.shared.length >= 8 ? 'full' : 'partial'
  }
  const scripture = f.lines.some((l) => VERSION.test(l.t) || CAPS_REF.test(l.t))
  return { at: f.at, slide, by, scripture, words: words.size, best: best ? { i: best.i, shared: best.shared, own: best.own, score: Math.round(best.score * 10) / 10 } : null, second: second ? { i: second.i, score: Math.round(second.score * 10) / 10 } : null, text: f.lines.map((l) => l.t).join(' / ').slice(0, 200) }
})

/* ------------------------------------------------------------ sightings */

/*
 * A frame that reads too little to name a slide by itself — the screen behind
 * the pulpit with the preacher in front of it, "practice … grace" — still
 * says the slide last seen is up when its few words are that slide's and
 * clearly not another's. Without it the operator's change looks to have come
 * anywhere in a minute of such frames, and a move by the app forty seconds
 * early in it was scored on time.
 */
const CONTINUES_WITHIN = 60
let lastSeen = null
for (const r of read) {
  if (r.slide !== null) {
    lastSeen = r
    continue
  }
  // Not while a verse is up as scripture: its label, "Matthew (NKJV)", is a slide's reference too.
  if (!lastSeen || !r.best || r.scripture || r.at - lastSeen.at > CONTINUES_WITHIN) continue
  if (r.best.i === lastSeen.slide && r.best.shared.length >= 2 && r.best.score >= 1.6 * (r.second?.score ?? 0)) {
    r.slide = r.best.i
    r.by = 'partial'
    r.continues = true
    lastSeen = r
  }
}

const screens = []
for (const r of read) {
  if (r.slide === null) continue
  const last = screens.at(-1)
  if (last && last.slide === r.slide && r.at - last.until <= 6) {
    last.until = r.at
    last.frames += 1
    if (r.by === 'full') last.by = 'full'
    continue
  }
  screens.push({ at: r.at, until: r.at, deck: deck.name, slide: r.slide, by: r.by, frames: 1 })
}

writeFileSync(`${outFile.replace(/\.json$/, '')}.frames.jsonl`, read.map((r) => JSON.stringify(r)).join('\n') + '\n')
writeFileSync(outFile, `${JSON.stringify({ id, from, to, deck: deck.name, slides: deck.slides.length, frames: frames.length, furniture: [...furniture], screens }, null, 1)}\n`)
console.log(`${id}: ${frames.length} frames, ${read.filter((r) => r.slide !== null).length} on a slide; ${screens.length} sightings -> ${outFile}`)
for (const s of screens) console.log(`  ${Math.round(s.at)}-${Math.round(s.until)} slide ${s.slide + 1} (${s.by}, ${s.frames} frames)`)
