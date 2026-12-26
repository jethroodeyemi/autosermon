/**
 * Text import templates: the one engine every caller runs.
 *
 * Import text, the template editor's preview, the assistant's
 * import_text and the AI slide builder all turn text into slides through
 * here. There used to be two engines — the splitter behind `doc:importText`
 * and a second one behind `ai:slidesFromText` — and only the second honoured
 * a template's "Available layouts" and its Scripture settings, so a Simple,
 * Regex or JavaScript template ignored half of what its editor offers.
 *
 * A template is processed in two steps. Its processing mode turns the text
 * into drafts (`templateDrafts`; an AI template's drafts come from the model
 * instead), and `buildSlides` turns drafts into slides with the template's
 * layouts and scripture rules, whichever mode made them.
 *
 * Nothing here runs a template's JavaScript itself: the caller hands in a
 * runner (template-sandbox.ts), because that code is untrusted — templates are
 * shared as files — and must run where it cannot reach the app.
 */
import { sectionInEnglish } from '../../shared/section-names'
import { tr } from '../../shared/i18n'
import { Worker } from 'node:worker_threads'
import { makeId, textSlide } from '@shared/defaults'
import type { Slide, TextLayer, TextTemplate, Verse, VerseRef } from '@shared/types'
import type { ServiceContext } from '../context'
import { formatRef, parseReferences } from './bible/parser'

export interface SlideDraft {
  text: string
  group?: string
  title?: string
  highlights?: string[]
}

/** Runs a template's script on the text and returns what it returned. */
export type ScriptRunner = (source: string, text: string) => Promise<unknown>

/** What scripture auto-load needs from the Bible service. */
export interface ScriptureSource {
  parse: (text: string) => VerseRef[]
  verses: (translation: string, ref: VerseRef) => Verse[]
  /** The translation a template with none of its own uses. */
  defaultTranslation: () => string
}

/** What auto-load needs from a service context; null when there is no Bible service. */
export const scriptureSourceFrom = (ctx: {
  services: { bible?: Pick<NonNullable<ServiceContext['services']['bible']>, 'parseWritten' | 'verses'> }
  settings: () => { bible: { defaultTranslation: string } }
}): ScriptureSource | null => {
  const bible = ctx.services.bible
  if (!bible) return null
  return {
    parse: (text) => bible.parseWritten(text),
    verses: (translation, ref) => bible.verses(translation, ref),
    defaultTranslation: () => ctx.settings().bible.defaultTranslation
  }
}

export interface TemplateResult {
  slides: Slide[]
  /** Said when the template could not be followed and a plain split was used instead. */
  warning?: string
}

/* ------------------------------------------------------------- text util */

const normalise = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/ /g, ' ')

const nonEmpty = (values: string[]): string[] => values.map((v) => v.trim()).filter(Boolean)

export const splitParagraphs = (text: string): string[] =>
  normalise(text)
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/[ \t]+$/gm, '').trim())
    .filter((p) => p.length > 0)

const splitLines = (text: string): string[] => nonEmpty(normalise(text).split('\n'))

/** A sentence ends at . ! ? or … followed by a capital, a quote or a bracket: "St. john" stays whole. */
const splitSentences = (text: string): string[] =>
  nonEmpty(normalise(text).split(/(?<=[.!?…])\s+(?=[A-Z"'“‘(])/))

/* ------------------------------------------------------------ song groups */

const SONG_GROUP_RE =
  /^[[({]?\s*(pre[\s-]?chorus|verse|chorus|bridge|tag|intro|outro|ending|interlude|vamp|turnaround|refrain|hook)\s*([0-9]{1,2})?\s*[\])}]?\s*:?\s*$/i

const GROUP_NAMES: Record<string, string> = {
  verse: 'Verse',
  chorus: 'Chorus',
  prechorus: 'Pre-Chorus',
  bridge: 'Bridge',
  tag: 'Tag',
  intro: 'Intro',
  outro: 'Outro',
  ending: 'Ending',
  interlude: 'Interlude',
  vamp: 'Vamp',
  turnaround: 'Turnaround',
  refrain: 'Chorus',
  hook: 'Chorus'
}

/** "Chorus 2", "[Verse 1]", "PRE-CHORUS:" all name a song section. */
export const songGroup = (line: string): string | null => {
  const match = SONG_GROUP_RE.exec(sectionInEnglish(line).trim())
  if (!match) return null
  const key = match[1].toLowerCase().replace(/[\s-]/g, '')
  const name = GROUP_NAMES[key]
  if (!name) return null
  return match[2] ? `${name} ${match[2]}` : name
}

/* -------------------------------------------------------------- splitters */

export const paragraphDrafts = (text: string): SlideDraft[] => splitParagraphs(text).map((t) => ({ text: t }))

const splitSimple = (text: string, template: TextTemplate): SlideDraft[] => {
  switch (template.simpleSplit) {
    case 'line':
      return splitLines(text).map((t) => ({ text: t }))
    case 'sentence':
      return splitSentences(text).map((t) => ({ text: t }))
    case 'everyN': {
      const size = Math.max(1, Math.round(template.everyN || 2))
      const lines = splitLines(text)
      const drafts: SlideDraft[] = []
      for (let i = 0; i < lines.length; i += size) drafts.push({ text: lines.slice(i, i + size).join('\n') })
      return drafts
    }
    case 'paragraph':
    default:
      return paragraphDrafts(text)
  }
}

/** Accepts a bare pattern or a "/pattern/flags" literal; a bare one ignores case. */
export const compilePattern = (pattern: string): RegExp | null => {
  const source = (pattern ?? '').trim()
  if (!source) return null
  const literal = /^\/(.+)\/([a-z]*)$/is.exec(source)
  try {
    const flags = literal ? literal[2].replace(/[gy]/g, '') : 'i'
    return new RegExp(literal ? literal[1] : source, flags)
  } catch {
    return null
  }
}

/** Where a pattern matched one line, as [index, length]; null where it did not. */
export type LineMatch = [number, number] | null

/** How long a template's pattern may take over the whole text. */
export const PATTERN_TIMEOUT_MS = 1000
/** The matcher's thread is ended after this long unused. */
const MATCHER_IDLE_MS = 30_000

/**
 * The thread a pattern runs in. A pattern is the template's to choose, and
 * one such as ^(\w+\s?)+:$ takes seconds on one line of a song and minutes
 * on a longer one; run here, on the main thread, that stopped every window
 * and every screen. In a thread of its own it can be ended when it overruns.
 */
const MATCHER_SOURCE = `
const { parentPort } = require('node:worker_threads');
parentPort.on('message', ({ source, flags, lines }) => {
  try {
    const pattern = new RegExp(source, flags);
    const matches = lines.map((line) => {
      if (!line) return null;
      const match = pattern.exec(line);
      return match ? [match.index, match[0].length] : null;
    });
    parentPort.postMessage({ ok: true, matches });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
});
`

let matcher: Worker | null = null
let matcherIdle: NodeJS.Timeout | null = null
/** One pattern at a time: a pattern that overruns ends the thread, and must not take another's run with it. */
let matching: Promise<unknown> = Promise.resolve()

const endMatcher = (): void => {
  if (matcherIdle) clearTimeout(matcherIdle)
  matcherIdle = null
  const worker = matcher
  matcher = null
  void worker?.terminate().catch(() => undefined)
}

const runMatch = (pattern: RegExp, lines: string[]): Promise<LineMatch[]> =>
  new Promise((resolve, reject) => {
    if (matcherIdle) clearTimeout(matcherIdle)
    matcherIdle = null
    let worker: Worker
    try {
      worker = matcher ??= new Worker(MATCHER_SOURCE, { eval: true })
      // Never what keeps a quitting app, or a test run, alive.
      worker.unref()
    } catch {
      reject(new Error(tr('The pattern could not be run.')))
      return
    }
    const finish = (): void => {
      clearTimeout(timer)
      worker.off('message', onMessage)
      worker.off('error', onError)
      worker.off('exit', onExit)
    }
    const onMessage = (data: { ok?: boolean; matches?: LineMatch[]; error?: string }): void => {
      finish()
      matcherIdle = setTimeout(endMatcher, MATCHER_IDLE_MS)
      matcherIdle.unref?.()
      if (data?.ok && Array.isArray(data.matches)) resolve(data.matches)
      else reject(new Error(data?.error ? tr('The pattern failed: {reason}', { reason: data.error }) : tr('The pattern failed.')))
    }
    const onError = (): void => {
      finish()
      if (matcher === worker) matcher = null
      reject(new Error(tr('The pattern could not be run.')))
    }
    const onExit = onError
    const timer = setTimeout(() => {
      finish()
      if (matcher === worker) endMatcher()
      reject(new Error(tr('The pattern ran longer than 1 second and was stopped.')))
    }, PATTERN_TIMEOUT_MS)
    worker.on('message', onMessage)
    worker.on('error', onError)
    worker.on('exit', onExit)
    worker.postMessage({ source: pattern.source, flags: pattern.flags, lines })
  })

/**
 * Where the pattern matches each line, worked out off the main thread and
 * given up after PATTERN_TIMEOUT_MS. Rejects with a message for the operator.
 */
export const matchLines = (pattern: RegExp, lines: string[]): Promise<LineMatch[]> => {
  const run = matching.then(() => runMatch(pattern, lines))
  matching = run.catch(() => undefined)
  return run
}

/**
 * A new slide starts at every line the pattern matches.
 *
 * A line the match takes up whole is a marker, not words for the screen: one
 * that names a song section ("Verse 2", "[Chorus]") becomes the group of the
 * slides after it, any other ("---", "Point 1:") their title. A matching line
 * with more words on it keeps them, as the first line of its slide. Within a
 * section, blank lines still separate slides, so a verse two slides long is
 * the same verse on both.
 *
 * `matches` is where the pattern matched each line of the text, trimmed
 * (matchLines); this stays a plain function of the two.
 */
export const splitRegex = (text: string, matches: LineMatch[]): SlideDraft[] => {
  const drafts: SlideDraft[] = []
  let lines: string[] = []
  let group: string | undefined
  let title: string | undefined
  let marks = 0

  const flush = (): void => {
    for (const part of splitParagraphs(lines.join('\n'))) {
      const draft: SlideDraft = { text: part }
      if (group) draft.group = group
      else if (title) draft.title = title
      drafts.push(draft)
    }
    lines = []
  }

  for (const [at, raw] of normalise(text).split('\n').entries()) {
    const line = raw.trim()
    const match = line ? matches[at] : null
    if (!match) {
      lines.push(raw)
      continue
    }
    flush()
    marks += 1
    const [index, length] = match
    const rest = (line.slice(0, index) + line.slice(index + length)).replace(/^[\s:.\-–—]+$/, '').trim()
    if (rest) {
      // Words beside the match are words for the screen.
      group = songGroup(line.slice(index, index + length)) ?? undefined
      title = undefined
      lines.push(raw)
    } else {
      group = songGroup(line) ?? undefined
      // A bare rule such as "---" divides slides; it has no words to title one with.
      title = group || !/[\p{L}\p{N}]/u.test(line) ? undefined : line.replace(/:$/, '').slice(0, 60) || undefined
    }
  }
  flush()

  return marks > 0 && drafts.length ? drafts : paragraphDrafts(text)
}

/* ----------------------------------------------------------- javascript */

/** Coerces whatever a script or a model returned into drafts. */
export const toDrafts = (value: unknown): SlideDraft[] => {
  if (typeof value === 'string') return paragraphDrafts(value)
  if (!Array.isArray(value)) return []
  const drafts: SlideDraft[] = []
  for (const entry of value) {
    if (typeof entry === 'string') {
      if (entry.trim()) drafts.push({ text: entry.trim() })
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (!text) continue
    const draft: SlideDraft = { text }
    const group = typeof record.group === 'string' ? record.group.trim() : ''
    const title = typeof record.title === 'string' ? record.title.trim() : ''
    const highlights = Array.isArray(record.highlights)
      ? record.highlights.filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
      : []
    if (group) draft.group = group
    if (title) draft.title = title
    if (highlights.length) draft.highlights = highlights
    drafts.push(draft)
  }
  return drafts
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/**
 * Drafts from a template's own processing: Simple, Regex or JavaScript.
 *
 * An AI template is the caller's to run; asked here, it splits by paragraph,
 * which is what an AI template falls back to when there is no model.
 */
export const templateDrafts = async (
  text: string,
  template: TextTemplate,
  runScript: ScriptRunner
): Promise<{ drafts: SlideDraft[]; warning?: string }> => {
  const source = normalise(text ?? '')
  if (!source.trim()) return { drafts: [] }
  switch (template.processing) {
    case 'regex': {
      const pattern = compilePattern(template.regex)
      if (!pattern) return { drafts: paragraphDrafts(source) }
      try {
        const matches = await matchLines(pattern, source.split('\n').map((line) => line.trim()))
        return { drafts: splitRegex(source, matches) }
      } catch (err) {
        // As for a script that fails: the church still gets slides, and is told why they are plain.
        const reason = errorText(err).replace(/\.?$/, '.')
        return {
          drafts: paragraphDrafts(source),
          warning: tr('{name}: {reason} Split by paragraph instead.', { name: template.name, reason })
        }
      }
    }
    case 'javascript': {
      try {
        const drafts = toDrafts(await runScript(template.javascript, source))
        if (!drafts.length) throw new Error(tr('The template script returned no slides.'))
        return { drafts }
      } catch (err) {
        const reason = errorText(err).replace(/\.?$/, '.')
        return {
          drafts: paragraphDrafts(source),
          warning: tr('{name}: {reason} Split by paragraph instead.', { name: template.name, reason })
        }
      }
    }
    case 'ai':
      return { drafts: paragraphDrafts(source) }
    case 'simple':
    default:
      return { drafts: splitSimple(source, template) }
  }
}

/* --------------------------------------------------------------- scripture */

const SUPERSCRIPT = ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹']

const superscript = (value: number): string =>
  String(value)
    .split('')
    .map((digit) => SUPERSCRIPT[Number(digit)] ?? digit)
    .join('')

const formatVerses = (verses: Verse[], style: TextTemplate['scripture']['verseNumbers']): string =>
  verses
    .map((verse) => {
      if (style === 'hidden') return verse.text
      if (style === 'inline') return `${verse.verse} ${verse.text}`
      return `${superscript(verse.verse)}${verse.text}`
    })
    .join(' ')
    .trim()

/** A draft that is only a reference ("John 3:16") becomes that passage, when the template says so. */
const scriptureSlideFor = (draft: SlideDraft, template: TextTemplate, bible: ScriptureSource | null): Slide | null => {
  if (!template.scripture?.autoLoad || !bible) return null
  const line = draft.text.trim()
  if (!line || line.includes('\n') || line.length > 60) return null
  try {
    const refs = bible.parse(line)
    if (refs.length !== 1) return null
    const translation = template.scripture.translation || bible.defaultTranslation()
    const verses = bible.verses(translation, refs[0])
    if (!verses.length) return null
    const body = formatVerses(verses, template.scripture.verseNumbers)
    if (!body) return null
    // Kept in English, as every reference is; the title is as it was typed.
    const ref = parseReferences(line).length === 1 ? line : formatRef(refs[0]!)
    return textSlide(body, { kind: 'scripture', title: line, scripture: { ref, translation } })
  } catch {
    // A bad reference only means "not scripture": it stays a text slide.
    return null
  }
}

/* ----------------------------------------------------------------- layout */

/** The most boxes the template allows that the slide has lines for. */
export const chooseLayout = (layouts: number[], lineCount: number): number => {
  const valid = (layouts ?? []).filter((n) => Number.isFinite(n) && n >= 1 && n <= 6).sort((a, b) => a - b)
  if (!valid.length) return 1
  let chosen = valid[0]
  for (const option of valid) if (option <= lineCount) chosen = option
  return chosen
}

/** Splits a slide's single text box into `boxes` stacked boxes. */
const applyLayout = (slide: Slide, boxes: number): void => {
  if (boxes <= 1) return
  const layer = slide.layers[0]
  if (!layer || layer.kind !== 'text') return
  const lines = nonEmpty(layer.text.split(/\r?\n/))
  if (lines.length < boxes) return

  const perBox = Math.ceil(lines.length / boxes)
  const chunks: string[] = []
  for (let i = 0; i < lines.length; i += perBox) chunks.push(lines.slice(i, i + perBox).join('\n'))

  const gap = 24
  const top = layer.rect.y
  const total = layer.rect.h
  const height = (total - gap * (chunks.length - 1)) / chunks.length

  slide.layers = chunks.map((text, index) => {
    const box: TextLayer = {
      ...layer,
      id: makeId(),
      // Text, Text 2, Text 3: the names a theme's main box styles (shared/text-slots.ts).
      name: index === 0 ? 'Text' : `Text ${index + 1}`,
      text,
      rect: { x: layer.rect.x, y: top + index * (height + gap), w: layer.rect.w, h: height },
      highlights: layer.highlights.filter((phrase) => text.includes(phrase))
    }
    return box
  })
}

const applyHighlights = (slide: Slide, highlights: string[]): void => {
  const layer = slide.layers[0]
  if (!layer || layer.kind !== 'text') return
  const haystack = layer.text.toLowerCase()
  layer.highlights = highlights
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase.length > 1 && haystack.includes(phrase.toLowerCase()))
    // Kept exactly as the slide has it, so the renderer finds it to colour.
    .map((phrase) => {
      const at = haystack.indexOf(phrase.toLowerCase())
      return layer.text.slice(at, at + phrase.length)
    })
}

/** Drafts to slides, with the template's scripture rule and its available layouts. */
export const buildSlides = (drafts: SlideDraft[], template: TextTemplate, bible: ScriptureSource | null): Slide[] => {
  const slides: Slide[] = []
  for (const draft of drafts) {
    const body = draft.text.trim()
    if (!body) continue

    const scripture = scriptureSlideFor(draft, template, bible)
    const slide =
      scripture ??
      textSlide(body, {
        ...(draft.group ? { group: draft.group } : {}),
        ...(draft.title ? { title: draft.title } : {})
      })

    if (scripture && draft.group) slide.group = draft.group
    if (draft.highlights?.length) applyHighlights(slide, draft.highlights)
    if (!scripture) applyLayout(slide, chooseLayout(template.layouts, nonEmpty(body.split(/\r?\n/)).length))
    slides.push(slide)
  }
  return slides
}

/** A Simple, Regex or JavaScript template, start to finish. */
export const slidesFromTemplate = async (
  text: string,
  template: TextTemplate,
  deps: { runScript: ScriptRunner; bible: ScriptureSource | null }
): Promise<TemplateResult> => {
  const { drafts, warning } = await templateDrafts(text, template, deps.runScript)
  const slides = buildSlides(drafts, template, deps.bible)
  return warning ? { slides, warning } : { slides }
}
