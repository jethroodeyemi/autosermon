/**
 * What actually happened in a service, from Gemini, chunk by chunk.
 *
 * Three things are wanted from each recording and none of them can be got from
 * the app's own transcript without begging the question: the order the service
 * ran in, the songs the choir sang (with enough of their words to build a
 * library item), and the scripture that was read. Ten minutes at a time,
 * because absolute timestamps over ninety drift by as much as ten; within a
 * chunk they hold, and the caller adds the offset.
 *
 *   node tests/asr/service-truth.mjs <wav> <out.json> [chunk-seconds]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const [wav, out, chunkArg = '300'] = process.argv.slice(2)
if (!wav || !out) {
  console.error('usage: service-truth.mjs <wav> <out.json> [chunk-seconds]')
  process.exit(1)
}
const CHUNK = Number(chunkArg)

const env = readFileSync('.secrets/test.env', 'utf8')
const KEY = /GEMINI_API_KEY\s*=\s*(.+)/.exec(env)?.[1]?.trim()
if (!KEY) throw new Error('no GEMINI_API_KEY in .secrets/test.env')
// Pro by default; TRUTH_MODEL=gemini-2.5-flash when the key's Pro quota is spent for the day.
const MODEL = process.env.TRUTH_MODEL ?? 'gemini-2.5-pro'

const SCHEMA = {
  type: 'object',
  properties: {
    segments: {
      type: 'array',
      description: 'Where a new part of the service begins.',
      items: {
        type: 'object',
        properties: {
          at: { type: 'number' },
          kind: {
            type: 'string',
            enum: ['praise', 'prayer', 'welcome', 'offering', 'specials', 'word', 'thanksgiving', 'closing', 'other']
          },
          name: { type: 'string' }
        },
        required: ['at', 'kind', 'name']
      }
    },
    songs: {
      type: 'array',
      description: 'Every song sung, with the words as sung.',
      items: {
        type: 'object',
        properties: {
          at: { type: 'number' },
          endsAt: { type: 'number' },
          title: { type: 'string' },
          language: { type: 'string' },
          lines: { type: 'array', items: { type: 'string' } }
        },
        required: ['at', 'title', 'lines']
      }
    },
    scriptures: {
      type: 'array',
      description: 'Bible references spoken aloud.',
      items: {
        type: 'object',
        properties: {
          at: { type: 'number' },
          reference: { type: 'string' },
          spokenAs: { type: 'string' }
        },
        required: ['at', 'reference']
      }
    }
  },
  required: ['segments', 'songs', 'scriptures']
}

const PROMPT = `This is part of a Sunday service at a Nigerian Pentecostal church. Report exactly what happens, in JSON.

segments — every point where the service moves into a new part. Use "at" in seconds from the start of THIS audio. Kinds: praise (congregational/choir singing set), prayer (a prayer session), welcome (announcements, testimonies, greetings), offering, specials (baby dedication, birthdays, marriages), word (the sermon), thanksgiving (the thanksgiving celebration, usually singing and dancing with offering), closing (benediction, closing prayers). Only report a segment where it actually BEGINS.

songs — every distinct song sung. "at" is when it starts, "endsAt" when it ends. "title" is the song's usual title, or its first line if you do not know it. "lines" must be the words AS SUNG, in order, one line per array entry, including repeats — I am going to use these as the lyrics on a screen, so give me the words rather than a summary. At most 30 lines per song; if it is longer, give the first 30. "language" is english, yoruba, igbo, pidgin or mixed.

scriptures — every Bible reference SPOKEN ALOUD. "reference" normalised like "Romans 8:28"; "spokenAs" the words actually used.

Rules: be exact about seconds. Do not invent. If a stretch is instrumental with no words, do not report a song for it. Report only what is in THIS audio.`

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
  if (!url) throw new Error(`no upload url: ${(await start.text()).slice(0, 160)}`)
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
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: SCHEMA,
        temperature: 0,
        maxOutputTokens: 32768,
        /*
         * A budget for thinking, because it comes out of the same allowance as
         * the answer. Left alone, a chunk with nine songs in it spent the whole
         * fifty thousand tokens reasoning and returned nothing at all.
         */
        thinkingConfig: { thinkingBudget: 2048 }
      }
    })
  })
  const body = await res.json()
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!text) throw new Error(JSON.stringify(body).slice(0, 240))
  return JSON.parse(text)
}

const duration = Number(
  execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav]).toString().trim()
)
mkdirSync(dirname(out), { recursive: true })
const work = '.cache/truth-chunks'
mkdirSync(work, { recursive: true })

const truth = existsSync(out)
  ? JSON.parse(readFileSync(out, 'utf8'))
  : { wav, duration, segments: [], songs: [], scriptures: [], chunks: [] }

for (let at = 0; at < duration; at += CHUNK) {
  if (truth.chunks.includes(at)) continue
  const len = Math.min(CHUNK, duration - at)
  if (len < 20) break
  const clip = join(work, `c-${at}.wav`)
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(at), '-t', String(len), '-i', wav, clip])
  try {
    const got = await ask(await upload(clip))
    for (const s of got.segments ?? []) truth.segments.push({ ...s, at: Math.round(at + s.at) })
    for (const s of got.songs ?? []) {
      truth.songs.push({
        ...s,
        at: Math.round(at + s.at),
        endsAt: s.endsAt === undefined ? undefined : Math.round(at + s.endsAt)
      })
    }
    for (const s of got.scriptures ?? []) truth.scriptures.push({ ...s, at: Math.round(at + s.at) })
    truth.chunks.push(at)
    truth.segments.sort((a, b) => a.at - b.at)
    truth.songs.sort((a, b) => a.at - b.at)
    truth.scriptures.sort((a, b) => a.at - b.at)
    writeFileSync(out, JSON.stringify(truth, null, 1))
    console.log(
      `${Math.round(at)}s: ${got.segments?.length ?? 0} segments, ${got.songs?.length ?? 0} songs, ${got.scriptures?.length ?? 0} scriptures`
    )
  } catch (err) {
    console.log(`${Math.round(at)}s: FAILED ${String(err).slice(0, 180)}`)
  } finally {
    rmSync(clip, { force: true })
  }
}
console.log(
  `\n${out}: ${truth.segments.length} segments, ${truth.songs.length} songs, ${truth.scriptures.length} scriptures`
)
