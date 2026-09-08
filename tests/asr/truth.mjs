/**
 * Ground truth for slices of a real service, from Gemini.
 *
 * The church's own judgement is that Gemini hears this room well, and it is
 * the only transcriber here that has not been tuned against these recordings,
 * so it is the yardstick rather than a contender. Each slice is asked for
 * verbatim, with a prompt that forbids the summarising a chat model drifts
 * into, and the answers are cached on disk: ground truth is expensive and
 * should be paid for once.
 *
 *   node tests/asr/truth.mjs <wav> <out.json> <from-seconds>:<length> ...
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const [wav, out, ...spans] = process.argv.slice(2)
if (!wav || !out || !spans.length) {
  console.error('usage: truth.mjs <wav> <out.json> <from>:<len> ...')
  process.exit(1)
}

const env = readFileSync('.secrets/test.env', 'utf8')
const KEY = /GEMINI_API_KEY\s*=\s*(.+)/.exec(env)?.[1]?.trim()
if (!KEY) throw new Error('no GEMINI_API_KEY in .secrets/test.env')
const MODEL = 'gemini-2.5-pro'

const PROMPT = `Transcribe this audio from a Nigerian Pentecostal church service word for word.

Rules:
- Verbatim. Every word actually spoken or sung, in the order spoken. No summary, no commentary, no timestamps, no speaker labels.
- Keep repetitions, false starts and filler exactly as said.
- Nigerian-accented English, Yoruba, Igbo and Nigerian Pidgin may all appear, sometimes mid-sentence. Write each in its own language and ordinary spelling.
- Where a Bible reference is spoken, write it as said ("Psalm one three six" if that is what was said).
- If a stretch is instrumental music with no words, write [music].
- If a stretch is inaudible, write [inaudible].
- Output only the transcript.`

const upload = async (file) => {
  const bytes = readFileSync(file)
  const size = statSync(file).size
  const start = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${KEY}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size),
      'X-Goog-Upload-Header-Content-Type': 'audio/wav',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: file } })
  })
  const url = start.headers.get('x-goog-upload-url')
  if (!url) throw new Error(`no upload url: ${(await start.text()).slice(0, 200)}`)
  const done = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Length': String(size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body: bytes
  })
  let f = (await done.json()).file
  while (f?.state === 'PROCESSING') {
    await new Promise((r) => setTimeout(r, 2000))
    f = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/${f.name}?key=${KEY}`)).json()
  }
  if (f?.state !== 'ACTIVE') throw new Error(`file ${f?.state}`)
  return f
}

const ask = async (f) => {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: PROMPT }, { fileData: { mimeType: f.mimeType, fileUri: f.uri } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 8192 }
    })
  })
  const body = await res.json()
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!text) throw new Error(JSON.stringify(body).slice(0, 300))
  return text.trim()
}

mkdirSync(dirname(out), { recursive: true })
const slices = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {}
const dir = '.cache/truth-slices'
mkdirSync(dir, { recursive: true })

for (const span of spans) {
  const [from, len] = span.split(':').map(Number)
  const key = `${from}:${len}`
  if (slices[key]?.text) {
    console.log(`${key}: cached (${slices[key].text.split(/\s+/).length} words)`)
    continue
  }
  /*
   * The recording is part of the name, or the cache is a trap.
   *
   * Clips were named for their span alone, so `s-3600-60.wav` cut from one
   * service was handed to Gemini as the ground truth for the same span of
   * another. Nothing failed: it returned a fluent, verbatim transcript of the
   * wrong sermon, and the engine under test scored 148% word error against it
   * — a number only large enough to notice by luck. A yardstick has to be
   * checked before anything is measured with it.
   */
  const source = basename(wav).replace(/\.[^.]+$/, '')
  const clip = join(dir, `${source}-${from}-${len}.wav`)
  if (!existsSync(clip)) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(from), '-t', String(len), '-i', wav, clip])
  }
  try {
    const text = await ask(await upload(clip))
    slices[key] = { from, len, text }
    writeFileSync(out, JSON.stringify(slices, null, 1))
    console.log(`${key}: ${text.split(/\s+/).length} words — ${text.slice(0, 90).replace(/\n/g, ' ')}…`)
  } catch (err) {
    console.log(`${key}: FAILED ${String(err).slice(0, 160)}`)
  }
}
console.log(`\n${Object.keys(slices).length} slices in ${out}`)
