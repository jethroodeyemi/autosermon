/**
 * AI sermon notes.
 *
 * Final transcript lines accumulate here and are summarised into short,
 * quotable notes every ~45 seconds or ~120 words, whichever lands first. The
 * model is asked for strict JSON so a malformed answer is dropped rather than
 * shown. With no AI provider configured the engine is a silent no-op — a
 * Sunday morning must never fill with toasts about an unconfigured optional
 * feature.
 */
import { makeId } from '../../../shared/defaults'
import { baseLanguage, sermonLanguage } from '../../../shared/languages'
import { isUnspaced, plainWords } from '../../../shared/words'
import { heardLanguage } from '../bible/spoken'
import { wordsHeard } from '../director/heard-words'
import type { ServiceContext } from '../../context'
import type { AiNote } from '../../../shared/types'

const WINDOW_MS = 45_000
const WORD_TRIGGER = 120
/** Below this there is nothing worth summarising yet. */
const MIN_WORDS = 25
const TICK_MS = 5000

const NOTE_TYPES = new Set<AiNote['type']>(['point', 'quote', 'application', 'summary'])

const NOTE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['notes'],
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'type'],
        properties: {
          text: { type: 'string' },
          type: { type: 'string', enum: ['point', 'quote', 'application', 'summary'] }
        }
      }
    }
  }
}

/** Models sometimes wrap JSON in prose or a fence; take the outermost object. */
const extractJson = (raw: string): Record<string, unknown> | null => {
  const text = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * The label a model sometimes writes into the note itself.
 *
 * It is asked for the kind in its own field and told not to repeat it in the
 * text, and mostly it does not — but over twelve recorded services two came
 * back with every note reading "Point: forgiveness must come before
 * reconciliation." That goes on a screen in front of a congregation, so it is
 * taken off here rather than left to the wording of a prompt.
 */
const LABEL = /^\s*(?:point|application|quote|summary|note|key point|takeaway)\s*[:–-]\s+/i
/** The same in the language the note was asked for in. */
const OTHER_LABEL =
  /^\s*(?:punto(?: clave)?|aplicación|cita|resumen|nota|ponto(?: principal)?|aplicação|citação|resumo|citation|résumé|punkt|anwendung|zitat|zusammenfassung|notiz|applicazione|citazione|riassunto|sintesi|punt|toepassing|citaat|samenvatting|notitie|zastosowanie|cytat|podsumowanie|notatka|punct|aplicație|citat|rezumat|notă|пункт|мысль|применение|цитата|итог|резюме|заметка|요점|적용|인용|요약|메모|要点|要點|应用|應用|引用|引言|总结|總結|小结|小結|笔记|筆記|適用|まとめ|要約|メモ|ý chính|điểm|áp dụng|trích dẫn|tóm tắt|ghi chú|poin|penerapan|kutipan|ringkasan|catatan|aplikasyon|sipi|buod|tala|hoja|matumizi|nukuu|muhtasari|dokezo)\s*(?:：\s*|[:–-]\s+)/iu

/** The sermon's language by its English name, for the prompt; null for English, which the prompt is written for. */
const otherLanguage = (code: string): string | null => {
  const base = baseLanguage(code)
  if (base === 'en') return null
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(base) ?? null
  } catch {
    return null
  }
}

/** Marks that already end a sentence; a closing quote or bracket may follow. */
const ENDS_SENTENCE = /[.!?…。！？][)"'”’\]」』]*$/

/**
 * A note as a sentence: a capital at the front, a stop at the back.
 *
 * Asked for in the prompt, and mostly given — but a note goes on a wall in
 * front of a congregation, and "forgiveness precedes reconciliation" with no
 * capital and no full stop reads as a fragment however well it was written.
 * A model that has been asked for four notes at once is exactly where that
 * slips, so the shape is made certain here rather than hoped for.
 *
 * Only the shape. Nothing is added to the words, and a note that already ends
 * in a question mark or an ellipsis keeps it.
 */
export const asSentence = (raw: string): string => {
  const text = raw.trim()
  if (!text) return ''
  // The first letter, which may sit behind an opening quote or bracket.
  const at = text.search(/\p{L}/u)
  const capitalised =
    at < 0 ? text : text.slice(0, at) + text[at].toUpperCase() + text.slice(at + 1)
  return ENDS_SENTENCE.test(capitalised) ? capitalised : `${capitalised}${isUnspaced(text.slice(-1)) ? '。' : '.'}`
}

/** How many of the transcript's own words in a row make a note a lift, and how many characters where there are no words. */
const LIFT_WORDS = 6
const LIFT_CHARACTERS = 12

/**
 * Whether a note was cut out of the transcript rather than written.
 *
 * The prompt asks for a written sentence and forbids copying a run of words,
 * and on a clean transcript the model obliges. On this church's it does not:
 * where the recogniser mangles the speech, the model quotes the mangling
 * faithfully, and a real service put "His shot. Who not thank this barrier?
 * Who made the It's possible." on the projection.
 *
 * There is no way to tell good English from bad without a dictionary, and a
 * dictionary would fail on Yoruba names and on this congregation's own idiom.
 * What can be told is where the words came from: six of the transcript's own
 * words in a row is not a sentence somebody wrote, it is a sentence somebody
 * cut. A congregation reading a wall is better served by a blank one.
 */
const liftedFrom = (note: string, transcript: string): boolean => {
  const words = plainWords(note)
  const lift = isUnspaced(note) ? LIFT_CHARACTERS : LIFT_WORDS
  if (words.length < lift) return false
  const said = ` ${plainWords(transcript).join(' ')} `
  for (let at = 0; at + lift <= words.length; at += 1) {
    if (said.includes(` ${words.slice(at, at + lift).join(' ')} `)) return true
  }
  return false
}

/**
 * Whether a note stops in the middle of what it was saying.
 *
 * `asSentence` puts a full stop on anything without one, which turns a note
 * the model left hanging into a note that merely looks finished: "Church, last
 * week we removed the condition of this land. Say," reached the screens as
 * "…Say, \." — a comma, a stray backslash and a stop. The last clause has to
 * be a clause.
 */
const endsMidThought = (text: string): boolean => {
  const clauses = text.replace(/[)"'”’\]」』]*[.!?…。！？]\s*$/, '').split(/[,;:—，；：、]\s*/)
  // A note with no clause break is judged on its words, not on its ending:
  // "Rejoice." is short, not truncated.
  if (clauses.length < 2) return false
  // Where a verb holds its subject one word is a clause: "él nos ama, oremos", 우리를 사랑하시며, 구원하십니다.
  const least = VERB_ALONE.has(baseLanguage(heardLanguage() ?? 'en')) ? 1 : 2
  return plainWords(clauses[clauses.length - 1] ?? '').length < least
}
/** Not English, German, Dutch or French, whose verbs have a word before them, nor Vietnamese or Indonesian. */
const VERB_ALONE = new Set(['es', 'pt', 'it', 'ro', 'pl', 'ru', 'ko', 'ja', 'zh', 'tl', 'sw'])

export const readNotes = (
  payload: Record<string, unknown>,
  /** What the notes were made from, for the lift test. Absent, nothing lifts. */
  transcript = ''
): Array<{ text: string; type: AiNote['type']; screenable: boolean }> => {
  const raw = payload.notes
  if (!Array.isArray(raw)) return []
  const out: Array<{ text: string; type: AiNote['type']; screenable: boolean }> = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const bag = entry as Record<string, unknown>
    /*
     * Backslashes never belong in a note. They arrive when a model escapes a
     * quotation mark it then fails to close, and they go on the wall exactly
     * as written: "Lord in heaven has said, \." was on a real projection.
     */
    const cleaned = typeof bag.text === 'string' ? bag.text.replace(/\\/g, '').replace(LABEL, '').replace(OTHER_LABEL, '') : ''
    const text = asSentence(cleaned)
    if (!text) continue
    /*
     * Kept, but not for the wall.
     *
     * Dropping these outright was tried first and took the whole Bible study's
     * notes with them: 193 asked for, none shown, and none in the panel either.
     * The operator is reading the transcript anyway and can tell a fragment
     * from a thought; a congregation cannot, because all they get is the wall.
     */
    const screenable = !endsMidThought(text) && !(transcript && liftedFrom(text, transcript))
    const kind = typeof bag.type === 'string' ? (bag.type as AiNote['type']) : 'point'
    out.push({ text, type: NOTE_TYPES.has(kind) ? kind : 'point', screenable })
  }
  return out
}

export interface NotesEngine {
  /** Feed a finalised transcript line. */
  push: (text: string) => void
  /**
   * Summarise whatever is buffered now (used when transcription stops). It
   * settles when the notes arrive; nothing needs to wait for it, because they
   * go to the session they were said in whenever that is.
   */
  flush: () => Promise<void>
  /** Drop buffered text and recent-note memory (new session). */
  reset: () => void
  dispose: () => void
}

/** Where one summary's notes go. */
export type NoteSink = (note: AiNote) => void

/**
 * `sinkNow` is asked for a sink as each summary starts, and that summary's
 * notes all go to it however late the model answers.
 *
 * A summary is a model round trip of seconds, up to a minute when a church's
 * internet has dropped. Asked where to put the notes only once they arrived,
 * a summary of the first service that came back after "+ New session" put the
 * first sermon's notes into the second one, on its file and on its screen.
 */
export const createNotes = (ctx: ServiceContext, sinkNow: () => NoteSink): NotesEngine => {
  let buffer: string[] = []
  let words = 0
  let lastRunAt = Date.now()
  /** Summaries out now, counting one a flush has queued behind them. */
  let active = 0
  /** The last of them to finish, which a flush queues behind. */
  let inflight: Promise<void> = Promise.resolve()
  /**
   * This session's notes so far, so the model does not repeat them. `reset`
   * starts a new list rather than emptying this one, so a summary still out
   * for the last session goes on adding to its own.
   */
  let recent: string[] = []

  const enabled = (): boolean => ctx.settings().bible.aiNotes.enabled

  /** One summary: the words, where its notes go, and the session's notes so far. */
  interface Job {
    transcript: string
    deliver: NoteSink
    memory: string[]
  }

  /** Takes what is buffered, with the session it was said in. */
  const take = (): Job | null => {
    const transcript = buffer.join(' ').trim()
    buffer = []
    words = 0
    lastRunAt = Date.now()
    if (!transcript) return null
    // Before anything is awaited: the session these words were said in.
    return { transcript, deliver: sinkNow(), memory: recent }
  }

  const track = (work: Promise<void>): Promise<void> => {
    active += 1
    inflight = work.finally(() => {
      active -= 1
    })
    return inflight
  }

  const summarise = async ({ transcript, deliver, memory }: Job): Promise<void> => {
    const ai = ctx.services.ai
    if (!enabled() || !ai || !ai.configured()) return
    try {
      const guidance = ctx.settings().bible.aiNotes.guidance
      const already = memory.length
        ? `\n\nAlready captured (do not repeat these):\n- ${memory.slice(-6).join('\n- ')}`
        : ''
      const language = otherLanguage(sermonLanguage(ctx.settings()))
      const defaults = ai.defaults()
      const res = await ai.complete({
        provider: defaults.provider,
        model: defaults.model,
        temperature: 0.2,
        maxTokens: 500,
        json: NOTE_SCHEMA,
        messages: [
          {
            role: 'system',
            content:
              `${guidance}\n\nYou are listening to a live sermon transcript. It arrives mid-sentence, in ` +
              'the order it was said, and the speech recogniser makes mistakes: it mishears words, drops ' +
              'the ends of sentences and writes names and references wrongly. Read through those errors to ' +
              'what the preacher meant.\n\n' +
              'Every note is READ OFF A SCREEN BY A CONGREGATION, so write it, do not cut it out. A note ' +
              'must be a complete, grammatical sentence that stands on its own without the transcript ' +
              `beside it, in your own plain ${language ?? 'English'}, correctly spelled and punctuated. Never copy a run of ` +
              'words from the transcript as a note, never begin mid-clause, and never end mid-thought. If ' +
              'what was said is too garbled or too unfinished to state as a sentence, leave it out.\n\n' +
              'Return between 0 and 4 notes, at most 20 words each. Classify each one with "type": "point" ' +
              'for something taught, "application" for something the congregation is asked to do, "summary" ' +
              'for a recap, and "quote" ONLY for a sentence the preacher said in full and memorably — a ' +
              "quote is the one kind that keeps the speaker's own words, and it must still be a whole " +
              'sentence. The type belongs in the "type" field and NEVER in the text: a note must not begin ' +
              '"Point:", "Application:" or any other label. Every note begins with a capital letter and ends with a full stop, question mark or exclamation mark. Do not mention the preacher or the transcript — ' +
              'write what was taught, not that somebody taught it. If nothing is worth capturing, return an ' +
              'empty list.\n' +
              (language ? `The sermon is in ${language}: write every note in ${language}.\n` : '') +
              'Reply with strict JSON only: {"notes":[{"text":"...","type":"point"}]}.' +
              already
          },
          { role: 'user', content: transcript }
        ]
      })
      const payload = extractJson(res.text)
      if (!payload) return
      for (const entry of readNotes(payload, transcript)) {
        const note: AiNote = {
          id: makeId(),
          text: entry.text,
          type: entry.type,
          at: Date.now(),
          starred: false,
          shared: false,
          screenable: entry.screenable
        }
        memory.push(note.text)
        if (memory.length > 12) memory.splice(0, memory.length - 12)
        deliver(note)
      }
    } catch {
      // A failed notes call must not interrupt transcription; try again next window.
    }
  }

  const run = async (): Promise<void> => {
    if (active) return
    const ai = ctx.services.ai
    // Silently skip: notes are a bonus, not something to nag about mid-service.
    if (!enabled() || !ai || !ai.configured()) {
      buffer = []
      words = 0
      lastRunAt = Date.now()
      return
    }
    const job = take()
    if (job) await track(summarise(job))
  }

  const maybeRun = (): void => {
    if (!enabled() || active || words < MIN_WORDS) return
    if (words >= WORD_TRIGGER || Date.now() - lastRunAt >= WINDOW_MS) void run()
  }

  const ticker = setInterval(maybeRun, TICK_MS)

  return {
    push(text: string): void {
      const line = text.trim()
      if (!line || !enabled()) return
      buffer.push(line)
      words += wordsHeard(line)
      maybeRun()
    },

    async flush(): Promise<void> {
      if (!enabled() || words < MIN_WORDS) {
        buffer = []
        words = 0
        return
      }
      if (!active) return run()
      /*
       * A summary is already out: what was said since goes after it, to the
       * same session. Left in the buffer, "+ New session" threw it away
       * unsummarised.
       */
      const job = take()
      if (!job) return
      const behind = inflight
      await track(behind.then(() => summarise(job)))
    },

    reset(): void {
      buffer = []
      words = 0
      recent = []
      lastRunAt = Date.now()
    },

    dispose(): void {
      clearInterval(ticker)
    }
  }
}
