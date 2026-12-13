/**
 * The session model's windows as the app's director made them (RoomWindows in
 * src/main/services/director/session-model.ts), taken from a director-pass
 * replay's follow log (AUTOSERMON_FOLLOW_LOG, written by
 * .cache/campaign/sessions-pass.sh), so the study can learn from and be
 * scored on exactly what the app hears: train = runtime.
 *
 *   node tests/asr/sessions/room.mjs <follow.jsonl> <out.jsonl>
 *
 * One JSON line per window, in the study's feature shape (common.mjs load with
 * SESSION_FEATURES=room): { t, at, voiced, speech, flat, words, text, refs,
 * lyric, shift, voice, voiceSum, turn, songRun, nextSong } where `refs` is the count of references and
 * `at` is when the director closed the window, in seconds of the service (the
 * follow log's `at` is milliseconds).
 * Only numbers and the words heard: it stays under .cache like the transcripts.
 */
import { createReadStream, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [input, output] = process.argv.slice(2)
if (!input || !output) {
  console.error('usage: room.mjs <follow.jsonl> <out.jsonl>')
  process.exit(1)
}
const rows = []
for await (const line of createInterface({ input: createReadStream(input) })) {
  if (!line.includes('"k":"window"')) continue
  const r = JSON.parse(line)
  if (r.k !== 'window') continue
  rows.push(
    JSON.stringify({
      t: r.t,
      at: r.at / 1000,
      voiced: r.voiced,
      speech: r.speech,
      flat: r.flat,
      words: r.words,
      text: r.text ?? '',
      refs: r.refs ?? 0,
      lyric: r.lyric ?? 0,
      shift: r.shift ?? null,
      voice: r.voice ?? null,
      voiceSum: r.voiceSum ?? null,
      // Who is speaking against who spoke last; absent from replays made before RoomWindows measured it.
      ...(r.turn !== undefined && { turn: r.turn }),
      // What the tagger heard (sound-tags.ts tagWindow); absent from replays made before RoomWindows gathered it, null without TAGS.
      ...(r.tags !== undefined && { tags: r.tags }),
      // The service's own songs as the song side heard them: only in the replays made with the director's songEvidence reads (8 Dec night, tag song1; refuted, not in the app).
      ...(r.songRun !== undefined && { songRun: r.songRun }),
      ...(r.nextSong !== undefined && { nextSong: r.nextSong })
    })
  )
}
writeFileSync(output, rows.length ? `${rows.join('\n')}\n` : '')
console.log(`${rows.length} windows -> ${output}`)
