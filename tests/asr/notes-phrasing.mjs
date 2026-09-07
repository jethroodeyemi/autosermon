/**
 * What the notes prompt actually produces, on real sermon transcript.
 *
 * The operator's report is that projected points read as verbatim cut-outs
 * rather than sentences. That is a claim about a prompt, so it is settled by
 * running the prompt — over the words a recorded service actually produced,
 * ASR errors and half-sentences included, which is the input the model gets on
 * a Sunday and the reason a lifted fragment reads so badly.
 *
 *   node tests/asr/notes-phrasing.mjs [service] [fromSeconds] [toSeconds]
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'

const KEY = (() => {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY
  const file = '.secrets/test.env'
  if (!existsSync(file)) return ''
  const line = readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith('GEMINI_API_KEY='))
  return line ? line.slice('GEMINI_API_KEY='.length).trim() : ''
})()
if (!KEY) {
  console.log('no GEMINI_API_KEY; nothing to ask')
  process.exit(0)
}

/** The guidance that ships today, and the system prompt notes.ts wraps it in. */
const CURRENT_GUIDANCE =
  'Capture concise, quotable notes as the sermon unfolds. Prefer the speaker’s own wording. ' +
  'One idea per note, at most 18 words. Skip filler, greetings and repetition.'

const CURRENT_SYSTEM = (guidance) =>
  `${guidance}\n\nYou are listening to a live sermon transcript, which may be mid-sentence ` +
  'and contain speech-recognition errors. Return between 0 and 4 notes. Use "quote" for the ' +
  "speaker's own memorable wording, \"point\" for a teaching point, \"application\" for a call to " +
  'action, and "summary" for a recap. If nothing is worth capturing, return an empty list. ' +
  'Reply with strict JSON only: {"notes":[{"text":"...","type":"point"}]}.'

/* The proposal: a note is written, not cut out, and it has to be a sentence. */
const PROPOSED_GUIDANCE =
  'Capture the teaching as it unfolds. One idea per note, written as a complete sentence in ' +
  'plain English. Skip filler, greetings and repetition.'

const PROPOSED_SYSTEM = (guidance) =>
  `${guidance}\n\nYou are listening to a live sermon transcript. It arrives mid-sentence, in ` +
  'the order it was said, and the speech recogniser makes mistakes: it mishears words, drops ' +
  'the ends of sentences and writes names and references wrongly. Read through those errors to ' +
  'what the preacher meant.\n\n' +
  'Every note is READ OFF A SCREEN BY A CONGREGATION, so write it, do not cut it out. A note ' +
  'must be a complete, grammatical sentence that stands on its own without the transcript ' +
  'beside it, in your own plain English, correctly spelled and punctuated. Never copy a run of ' +
  'words from the transcript as a note, never begin mid-clause, and never end mid-thought. If ' +
  'what was said is too garbled or too unfinished to state as a sentence, leave it out.\n\n' +
  'Return between 0 and 4 notes, at most 20 words each. Classify each one with "type": "point" ' +
  'for something taught, "application" for something the congregation is asked to do, "summary" ' +
  'for a recap, and "quote" ONLY for a sentence the preacher said in full and memorably — a ' +
  'quote is the one kind that keeps the speaker’s own words, and it must still be a whole ' +
  'sentence. The type belongs in the "type" field and NEVER in the text: a note must not begin ' +
  '"Point:", "Application:" or any other label. Do not mention the preacher or the transcript — ' +
  'write what was taught, not that somebody taught it. If nothing is worth capturing, return an ' +
  'empty list.\n' +
  'Reply with strict JSON only: {"notes":[{"text":"...","type":"point"}]}.'

const ask = async (system, transcript) => {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${KEY}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: transcript }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 900, thinkingConfig: { thinkingBudget: 0 } }
      })
    }
  )
  if (!res.ok) return { error: `${res.status} ${(await res.text()).slice(0, 200)}` }
  const body = await res.json()
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? ''
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return { error: `no JSON: ${text.slice(0, 120)}` }
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch (err) {
    return { error: String(err) }
  }
}

/** Whether a note was lifted out of the transcript rather than written. */
const flat = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const lifted = (note, transcript) => {
  const words = flat(note).split(' ').filter(Boolean)
  if (words.length < 5) return false
  const hay = flat(transcript)
  // Any run of six words appearing verbatim is a cut-out, not a sentence.
  for (let i = 0; i + 6 <= words.length; i += 1) {
    if (hay.includes(words.slice(i, i + 6).join(' '))) return true
  }
  return false
}

/** Sermon stretches from the recorded services, as the app heard them. */
const windows = () => {
  const dir = existsSync('.cache/runs/old') ? '.cache/runs/old' : '.cache/runs'
  const out = []
  for (const f of readdirSync(dir).filter((f) => /^suite-s\d+\.json$/.test(f)).sort()) {
    const run = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))
    const heard = run.heard ?? []
    if (heard.length < 40) continue
    // The middle of the service, which is where the preaching is.
    const mid = heard[Math.floor(heard.length * 0.55)]?.t ?? 0
    const text = heard.filter((l) => l.t >= mid && l.t <= mid + 120).map((l) => l.text).join(' ')
    if (text.split(/\s+/).length > 60) out.push({ svc: f.slice(6, 9), text })
  }
  return out
}

const only = process.argv[2]
const chosen = windows().filter((w) => !only || w.svc === only)
if (!chosen.length) {
  console.log('no recorded transcripts to ask about')
  process.exit(0)
}

let liftedNow = 0
let liftedNext = 0
let totalNow = 0
let totalNext = 0

for (const w of chosen) {
  console.log(`\n${'='.repeat(72)}\n${w.svc}  "${w.text.slice(0, 90)}…"\n${'='.repeat(72)}`)
  const [now, next] = await Promise.all([
    ask(CURRENT_SYSTEM(CURRENT_GUIDANCE), w.text),
    ask(PROPOSED_SYSTEM(PROPOSED_GUIDANCE), w.text)
  ])
  for (const [label, got, tally] of [
    ['SHIPPED ', now, 'now'],
    ['PROPOSED', next, 'next']
  ]) {
    if (got.error) {
      console.log(`  ${label}  error: ${got.error}`)
      continue
    }
    for (const n of got.notes ?? []) {
      const cut = lifted(n.text, w.text)
      if (tally === 'now') {
        totalNow += 1
        if (cut) liftedNow += 1
      } else {
        totalNext += 1
        if (cut) liftedNext += 1
      }
      console.log(`  ${label}  ${cut ? 'CUT-OUT ' : '        '}[${n.type}] ${n.text}`)
    }
  }
}

console.log(
  `\nlifted verbatim from the transcript:\n` +
    `  shipped prompt : ${liftedNow} of ${totalNow}\n` +
    `  proposed prompt: ${liftedNext} of ${totalNext}`
)
