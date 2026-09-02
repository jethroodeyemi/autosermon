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

const readNotes = (payload: Record<string, unknown>): Array<{ text: string; type: AiNote['type'] }> => {
  const raw = payload.notes
  if (!Array.isArray(raw)) return []
  const out: Array<{ text: string; type: AiNote['type'] }> = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const bag = entry as Record<string, unknown>
    const text = typeof bag.text === 'string' ? bag.text.trim() : ''
    if (!text) continue
    const kind = typeof bag.type === 'string' ? (bag.type as AiNote['type']) : 'point'
    out.push({ text, type: NOTE_TYPES.has(kind) ? kind : 'point' })
  }
  return out
}

export interface NotesEngine {
  /** Feed a finalised transcript line. */
  push: (text: string) => void
  /** Summarise whatever is buffered now (used when transcription stops). */
  flush: () => Promise<void>
  /** Drop buffered text and recent-note memory (new session). */
  reset: () => void
  dispose: () => void
}

export const createNotes = (
  ctx: ServiceContext,
  onNote: (note: AiNote) => void
): NotesEngine => {
  let buffer: string[] = []
  let words = 0
  let lastRunAt = Date.now()
  let running = false
  let recent: string[] = []

  const enabled = (): boolean => ctx.settings().bible.aiNotes.enabled

  const run = async (): Promise<void> => {
    if (running) return
    const ai = ctx.services.ai
    // Silently skip: notes are a bonus, not something to nag about mid-service.
    if (!enabled() || !ai || !ai.configured()) {
      buffer = []
      words = 0
      lastRunAt = Date.now()
      return
    }
    const transcript = buffer.join(' ').trim()
    buffer = []
    words = 0
    lastRunAt = Date.now()
    if (!transcript) return

    running = true
    try {
      const guidance = ctx.settings().bible.aiNotes.guidance
      const already = recent.length
        ? `\n\nAlready captured (do not repeat these):\n- ${recent.slice(-6).join('\n- ')}`
        : ''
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
              `${guidance}\n\nYou are listening to a live sermon transcript, which may be mid-sentence ` +
              'and contain speech-recognition errors. Return between 0 and 4 notes. Use "quote" for the ' +
              "speaker's own memorable wording, \"point\" for a teaching point, \"application\" for a call to " +
              'action, and "summary" for a recap. If nothing is worth capturing, return an empty list. ' +
              'Reply with strict JSON only: {"notes":[{"text":"...","type":"point"}]}.' +
              already
          },
          { role: 'user', content: transcript }
        ]
      })
      const payload = extractJson(res.text)
      if (!payload) return
      for (const entry of readNotes(payload)) {
        const note: AiNote = {
          id: makeId(),
          text: entry.text,
          type: entry.type,
          at: Date.now(),
          starred: false,
          shared: false
        }
        recent.push(note.text)
        if (recent.length > 12) recent = recent.slice(-12)
        onNote(note)
        ctx.emit({ type: 'transcription:note', note })
      }
    } catch {
      // A failed notes call must not interrupt transcription; try again next window.
    } finally {
      running = false
    }
  }

  const maybeRun = (): void => {
    if (!enabled() || running || words < MIN_WORDS) return
    if (words >= WORD_TRIGGER || Date.now() - lastRunAt >= WINDOW_MS) void run()
  }

  const ticker = setInterval(maybeRun, TICK_MS)

  return {
    push(text: string): void {
      const line = text.trim()
      if (!line || !enabled()) return
      buffer.push(line)
      words += line.split(/\s+/).length
      maybeRun()
    },

    async flush(): Promise<void> {
      if (!enabled() || words < MIN_WORDS) {
        buffer = []
        words = 0
        return
      }
      await run()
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
