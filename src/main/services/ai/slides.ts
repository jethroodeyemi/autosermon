/**
 * Text to slides, proofreading, and schedule OCR.
 *
 * Only the `ai` template processing mode ever calls a model. `simple`,
 * `regex` and `javascript` are deterministic so a church with no provider
 * configured — or no internet on a Sunday morning — still gets its slides.
 */
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiModelInfo,
  AiProviderId,
  Id,
  Session,
  Slide,
  TextLayer,
  TextTemplate,
  Verse
} from '@shared/types'
import { CANVAS, builtInTemplates, makeId, textSlide } from '@shared/defaults'
import type { ServiceContext } from '../../context'
import { segmentKind } from '../docs/service-plan'
import {
  AiError,
  PROVIDER_LABELS,
  asArray,
  asNumber,
  asRecord,
  asString,
  errorMessage,
  imagePart,
  jsonInstruction,
  parseJsonLoose,
  pickVisionModel
} from './providers'

export interface SlideDraft {
  text: string
  group?: string
  title?: string
  highlights?: string[]
}

export interface SlideToolDeps {
  ctx: ServiceContext
  complete: (req: AiCompletionRequest) => Promise<AiCompletionResponse>
  defaults: () => { provider: AiProviderId; model: string }
  configured: () => boolean
  listModels: (provider: AiProviderId) => Promise<AiModelInfo[]>
}

export interface SlideTools {
  slidesFromText: (text: string, templateId: Id | null, hint?: string) => Promise<Slide[]>
  proofread: (text: string) => Promise<{ text: string; changes: string[] }>
  scheduleFromImage: (path: string) => Promise<Session[]>
  /**
   * Reads a run sheet that is prose rather than a table.
   *
   * The table parser is exact and is tried first; this is for the sheets it
   * cannot read — a Word file whose cells arrive as separate paragraphs, an
   * order of service written as a list, a PDF whose columns do not survive.
   */
  scheduleFromText: (text: string) => Promise<Session[]>
  buildSlides: (drafts: SlideDraft[], template?: TextTemplate) => Slide[]
}

/* ------------------------------------------------------ deterministic */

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
  const match = SONG_GROUP_RE.exec(line.trim())
  if (!match) return null
  const key = match[1].toLowerCase().replace(/[\s-]/g, '')
  const name = GROUP_NAMES[key]
  if (!name) return null
  return match[2] ? `${name} ${match[2]}` : name
}

const nonEmpty = (values: string[]): string[] => values.map((v) => v.trim()).filter(Boolean)

const splitSimple = (text: string, template: TextTemplate): SlideDraft[] => {
  const lines = text.split(/\r?\n/)
  switch (template.simpleSplit) {
    case 'line':
      return nonEmpty(lines).map((line) => ({ text: line }))
    case 'sentence':
      return nonEmpty(text.split(/(?<=[.!?…])\s+/)).map((sentence) => ({ text: sentence }))
    case 'everyN': {
      const size = Math.max(1, Math.round(template.everyN || 2))
      const kept = nonEmpty(lines)
      const drafts: SlideDraft[] = []
      for (let i = 0; i < kept.length; i += size) {
        drafts.push({ text: kept.slice(i, i + size).join('\n') })
      }
      return drafts
    }
    case 'paragraph':
    default:
      return nonEmpty(text.split(/\r?\n\s*\r?\n/)).map((block) => ({ text: block }))
  }
}

/** Accepts either a bare pattern or a "/pattern/flags" literal. */
const compilePattern = (pattern: string): RegExp | null => {
  const source = pattern.trim()
  if (!source) return null
  const literal = /^\/(.+)\/([a-z]*)$/is.exec(source)
  try {
    const flags = literal ? literal[2].replace(/[gy]/g, '') : 'i'
    return new RegExp(literal ? literal[1] : source, flags)
  } catch {
    return null
  }
}

const splitRegex = (text: string, template: TextTemplate): SlideDraft[] => {
  const pattern = compilePattern(template.regex)
  if (!pattern) return splitSimple(text, { ...template, simpleSplit: 'paragraph' })

  const drafts: SlideDraft[] = []
  let lines: string[] = []
  let group: string | undefined

  const flush = (): void => {
    const body = lines.join('\n').trim()
    if (body) drafts.push(group ? { text: body, group } : { text: body })
    lines = []
  }

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line && pattern.test(line)) {
      flush()
      const named = songGroup(line)
      group = named ?? undefined
      // A line that only names the section is a marker, not lyrics.
      if (!named) lines.push(raw)
      continue
    }
    lines.push(raw)
  }
  flush()

  return drafts.length ? drafts : splitSimple(text, { ...template, simpleSplit: 'paragraph' })
}

/* ------------------------------------------------- user javascript */

const SCRIPT_TIMEOUT_MS = 1000

const FORBIDDEN_GLOBALS =
  /\b(require|process|globalThis|global|module|exports|__dirname|__filename|Buffer|fetch|eval|Function|import|XMLHttpRequest|WebSocket|child_process|Deno)\b/

const SHADOWED =
  'const require=undefined,process=undefined,globalThis=undefined,global=undefined,' +
  'module=undefined,exports=undefined,__dirname=undefined,__filename=undefined,' +
  'Buffer=undefined,fetch=undefined,XMLHttpRequest=undefined,WebSocket=undefined;'

/** The worker body: `new Function` with every Node global shadowed away. */
const WORKER_SOURCE = [
  "const { parentPort, workerData } = require('node:worker_threads')",
  'try {',
  "  const fn = new Function('text', workerData.body)",
  '  parentPort.postMessage({ ok: true, value: fn(workerData.text) })',
  '} catch (err) {',
  '  parentPort.postMessage({ ok: false, error: err && err.message ? String(err.message) : String(err) })',
  '}'
].join('\n')

export const prepareScript = (source: string): string => {
  let body = source.trim()
  body = body.replace(/^export\s+default\s+/, '')
  body = body.replace(/^module\.exports\s*=\s*/, '')
  body = body.replace(/;+\s*$/, '')
  if (FORBIDDEN_GLOBALS.test(body)) {
    throw new Error('The template script uses a blocked global (require, process, fetch, eval…).')
  }
  const isExpression = /^(\(|function\b|async\b|[A-Za-z_$][\w$]*\s*=>)/.test(body)
  return `"use strict";${SHADOWED}${isExpression ? `return (${body})(text);` : body}`
}

/**
 * Runs the operator's own splitter. It is their code on their machine, but it
 * still runs in a worker so an accidental infinite loop cannot freeze the
 * booth: the worker is terminated after one second.
 */
const runScript = async (source: string, text: string): Promise<unknown> => {
  const body = prepareScript(source)

  let worker: Worker
  try {
    worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { body, text },
      execArgv: [],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 128 }
    })
  } catch {
    // Worker threads unavailable: run inline and hope the script terminates.
    const fn = new Function('text', body) as (input: string) => unknown
    return fn(text)
  }

  return await new Promise<unknown>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      fn()
    }
    const timer = setTimeout(() => {
      finish(() => reject(new Error('The template script ran longer than 1 second and was stopped.')))
    }, SCRIPT_TIMEOUT_MS)

    worker.once('message', (message: unknown) => {
      const record = asRecord(message)
      finish(() => {
        if (record?.ok === true) resolve(record.value)
        else reject(new Error(asString(record?.error) || 'The template script failed.'))
      })
    })
    worker.once('error', (error: Error) => finish(() => reject(error)))
    worker.once('exit', () => finish(() => reject(new Error('The template script exited early.'))))
  })
}

/** Coerces a model's loosely-shaped slide array into validated drafts. */
export const toDrafts = (value: unknown): SlideDraft[] => {
  const drafts: SlideDraft[] = []
  for (const entry of asArray(value)) {
    if (typeof entry === 'string') {
      if (entry.trim()) drafts.push({ text: entry.trim() })
      continue
    }
    const record = asRecord(entry)
    if (!record) continue
    const text = asString(record.text).trim()
    if (!text) continue
    const draft: SlideDraft = { text }
    const group = asString(record.group).trim()
    const title = asString(record.title).trim()
    const highlights = asArray(record.highlights).map((h) => asString(h)).filter(Boolean)
    if (group) draft.group = group
    if (title) draft.title = title
    if (highlights.length) draft.highlights = highlights
    drafts.push(draft)
  }
  return drafts
}

/* ------------------------------------------------------------ schemas */

const SLIDES_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    slides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The body text of one slide; newlines are line breaks.' },
          highlights: {
            type: 'array',
            items: { type: 'string' },
            description: 'Phrases copied verbatim from this slide text to emphasise.'
          },
          group: { type: 'string', description: 'Song section such as "Verse 1" or "Chorus".' },
          title: { type: 'string', description: 'Short label for the slide thumbnail.' }
        },
        required: ['text']
      }
    }
  },
  required: ['slides']
}

const PROOFREAD_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'The corrected text.' },
    changes: {
      type: 'array',
      items: { type: 'string' },
      description: 'One short line per correction, e.g. "recieve → receive".'
    }
  },
  required: ['text', 'changes']
}

const SCHEDULE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    sessions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          start: { type: 'string', description: '24-hour clock time, "HH:MM". Omit if not shown.' },
          durationMinutes: { type: 'number' },
          minister: { type: 'string' }
        },
        required: ['name']
      }
    }
  },
  required: ['sessions']
}

/* --------------------------------------------------------- scripture */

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

/* ------------------------------------------------------------ layout */

const chooseLayout = (layouts: number[], lineCount: number): number => {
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
      name: text.split('\n')[0]?.slice(0, 40) || `Text ${index + 1}`,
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
    // Keep the phrase exactly as it appears in the slide so the renderer can
    // find it when it paints the highlight colour.
    .map((phrase) => {
      const at = haystack.indexOf(phrase.toLowerCase())
      return layer.text.slice(at, at + phrase.length)
    })
}

/* ------------------------------------------------------------ factory */

export const createSlideTools = (deps: SlideToolDeps): SlideTools => {
  const { ctx } = deps

  const fallbackTemplate = (): TextTemplate => builtInTemplates()[0]

  const resolveTemplate = (templateId: Id | null): TextTemplate => {
    if (!templateId) return fallbackTemplate()
    const fromLibrary = ctx.services.library?.getTemplate(templateId)
    if (fromLibrary) return fromLibrary
    return builtInTemplates().find((tpl) => tpl.id === templateId) ?? fallbackTemplate()
  }

  const scriptureSlideFor = (draft: SlideDraft, template: TextTemplate): Slide | null => {
    if (!template.scripture.autoLoad) return null
    const bible = ctx.services.bible
    if (!bible) return null
    const line = draft.text.trim()
    if (!line || line.includes('\n') || line.length > 60) return null

    try {
      const refs = bible.parse(line)
      if (refs.length !== 1) return null
      const translation = template.scripture.translation || ctx.settings().bible.defaultTranslation
      const verses = bible.verses(translation, refs[0])
      if (!verses.length) return null
      const body = formatVerses(verses, template.scripture.verseNumbers)
      if (!body) return null
      return textSlide(body, {
        kind: 'scripture',
        title: line,
        scripture: { ref: line, translation }
      })
    } catch {
      // A bad reference just means "not scripture"; fall back to a text slide.
      return null
    }
  }

  const buildSlides = (drafts: SlideDraft[], template: TextTemplate = fallbackTemplate()): Slide[] => {
    const slides: Slide[] = []
    for (const draft of drafts) {
      const body = draft.text.trim()
      if (!body) continue

      const scripture = scriptureSlideFor(draft, template)
      const slide =
        scripture ??
        textSlide(body, {
          ...(draft.group ? { group: draft.group } : {}),
          ...(draft.title ? { title: draft.title } : {})
        })

      if (scripture && draft.group) slide.group = draft.group
      if (draft.highlights?.length) applyHighlights(slide, draft.highlights)
      if (!scripture) {
        applyLayout(slide, chooseLayout(template.layouts, nonEmpty(body.split(/\r?\n/)).length))
      }
      slides.push(slide)
    }
    return slides
  }

  const aiDrafts = async (text: string, template: TextTemplate, hint?: string): Promise<SlideDraft[]> => {
    const chosen = deps.defaults()
    const provider = template.aiProvider || chosen.provider
    const model = template.aiModel || (provider === chosen.provider ? chosen.model : '')

    const system = [
      'You turn plain text into church presentation slides.',
      template.aiPrompt.trim(),
      hint ? `Extra instruction from the operator: ${hint.trim()}` : '',
      'Never invent content that is not in the source text. Keep the original wording.',
      'Every phrase in "highlights" must appear character-for-character in that slide’s text.',
      jsonInstruction(SLIDES_SCHEMA)
    ]
      .filter(Boolean)
      .join('\n\n')

    const res = await deps.complete({
      provider,
      model,
      temperature: 0.2,
      maxTokens: 4000,
      json: SLIDES_SCHEMA,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text }
      ]
    })

    const parsed = asRecord(parseJsonLoose(res.text))
    const drafts = toDrafts(parsed?.slides)
    if (!drafts.length) throw new AiError(provider, 'The model did not return any slides.')
    return drafts
  }

  const slidesFromText = async (text: string, templateId: Id | null, hint?: string): Promise<Slide[]> => {
    const source = (text ?? '').replace(/\r\n/g, '\n')
    if (!source.trim()) return []
    const template = resolveTemplate(templateId)

    let drafts: SlideDraft[]
    switch (template.processing) {
      case 'regex':
        drafts = splitRegex(source, template)
        break

      case 'javascript':
        try {
          drafts = toDrafts(await runScript(template.javascript, source))
          if (!drafts.length) throw new Error('The template script returned no slides.')
        } catch (error) {
          ctx.toast('warn', `${template.name}: ${errorMessage(error)} Falling back to paragraphs.`)
          drafts = splitSimple(source, { ...template, simpleSplit: 'paragraph' })
        }
        break

      case 'ai':
        if (!deps.configured()) {
          ctx.toast(
            'warn',
            `${template.name} needs an AI provider. Connect one in Settings → Bible & AI — splitting by paragraph for now.`
          )
          drafts = splitSimple(source, { ...template, simpleSplit: 'paragraph' })
          break
        }
        try {
          drafts = await aiDrafts(source, template, hint)
        } catch (error) {
          ctx.toast('warn', `${template.name}: ${errorMessage(error)} Splitting by paragraph instead.`)
          drafts = splitSimple(source, { ...template, simpleSplit: 'paragraph' })
        }
        break

      case 'simple':
      default:
        drafts = splitSimple(source, template)
        break
    }

    return buildSlides(drafts, template)
  }

  const proofread = async (text: string): Promise<{ text: string; changes: string[] }> => {
    const source = text ?? ''
    if (!source.trim()) return { text: source, changes: [] }
    if (!deps.configured()) {
      ctx.toast('warn', 'Proofreading needs an AI provider. Connect one in Settings → Bible & AI.')
      return { text: source, changes: [] }
    }

    const system = [
      'You are a careful copy editor for a church service.',
      'Fix spelling, grammar and punctuation only.',
      'Preserve the speaker’s voice, vocabulary, line breaks and formatting.',
      'Never rewrite for style, never shorten, never add or remove ideas.',
      'Leave quoted scripture exactly as written, including its wording and punctuation.',
      'If nothing needs changing, return the text unchanged with an empty changes array.',
      jsonInstruction(PROOFREAD_SCHEMA)
    ].join('\n')

    try {
      const chosen = deps.defaults()
      const res = await deps.complete({
        provider: chosen.provider,
        model: chosen.model,
        temperature: 0,
        maxTokens: Math.min(8000, Math.max(2000, Math.ceil(source.length / 2))),
        json: PROOFREAD_SCHEMA,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: source }
        ]
      })

      const parsed = asRecord(parseJsonLoose(res.text))
      const corrected = asString(parsed?.text)
      const changes = asArray(parsed?.changes)
        .map((change) => asString(change).trim())
        .filter(Boolean)

      if (!corrected.trim()) {
        ctx.toast('warn', 'The proofreader returned an unreadable reply, so the original text was kept.')
        return { text: source, changes: [] }
      }
      // A wildly different length means the model rewrote rather than corrected.
      if (Math.abs(corrected.length - source.length) > source.length * 0.4) {
        ctx.toast('warn', 'The proofreader changed too much, so the original text was kept.')
        return { text: source, changes: [] }
      }
      return { text: corrected, changes }
    } catch (error) {
      ctx.toast('error', `Proofreading failed. ${errorMessage(error)}`)
      return { text: source, changes: [] }
    }
  }

  const scheduleFromImage = async (path: string): Promise<Session[]> => {
    const chosen = deps.defaults()
    const mime = imageMime(path)
    if (!mime) {
      throw new AiError(
        chosen.provider,
        'That file is not a readable image. Use a PNG, JPEG, WebP or GIF screenshot of the run sheet.'
      )
    }

    let base64: string
    try {
      const buffer = await readFile(path)
      if (buffer.byteLength > 4_000_000) {
        throw new AiError(
          chosen.provider,
          `That image is ${(buffer.byteLength / 1_000_000).toFixed(1)} MB. Use one under 4 MB.`
        )
      }
      base64 = buffer.toString('base64')
    } catch (error) {
      if (error instanceof AiError) throw error
      throw new AiError(chosen.provider, `Could not read that image. ${errorMessage(error)}`)
    }

    const models = await deps.listModels(chosen.provider).catch(() => [] as AiModelInfo[])
    const visionModel = pickVisionModel(models, chosen.model)
    if (!visionModel) {
      throw new AiError(
        chosen.provider,
        `${PROVIDER_LABELS[chosen.provider]} has no image-capable model available. Pick a vision model in Settings → Bible & AI, or switch provider.`
      )
    }

    const system = [
      'You read a photo or screenshot of a church service run sheet.',
      'List every item in order, top to bottom.',
      'Use the times exactly as printed; convert to a 24-hour "HH:MM" clock.',
      'durationMinutes is the length of the item in minutes when it is shown or can be worked out from the next start time.',
      'minister is the person or team named against the item, if any.',
      jsonInstruction(SCHEDULE_SCHEMA)
    ].join('\n')

    const res = await deps.complete({
      provider: chosen.provider,
      model: visionModel,
      temperature: 0,
      maxTokens: 2000,
      json: SCHEDULE_SCHEMA,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: `Read this service schedule.${imagePart(mime, base64)}`
        }
      ]
    })

    const parsed = asRecord(parseJsonLoose(res.text))
    const sessions = toSessions(asArray(parsed?.sessions))
    if (!sessions.length) {
      throw new AiError(chosen.provider, 'No schedule items could be read from that image.')
    }
    return sessions
  }

  const scheduleFromText = async (text: string): Promise<Session[]> => {
    const chosen = deps.defaults()
    const body = text.trim().slice(0, 12_000)
    if (!body) return []

    const system = [
      'You are reading a church order of service.',
      'List every item of the programme in order, top to bottom.',
      'Use the times exactly as written; convert to a 24-hour "HH:MM" clock.',
      'durationMinutes is the length of the item in minutes when it is shown, or can be',
      'worked out from the next start time.',
      'minister is the person or team named against the item, if any.',
      'Ignore headings, page furniture and anything that is not an item of the programme.',
      'If the document is not an order of service, return an empty list.',
      jsonInstruction(SCHEDULE_SCHEMA)
    ].join('\n')

    const res = await deps.complete({
      provider: chosen.provider,
      model: chosen.model,
      temperature: 0,
      maxTokens: 2000,
      json: SCHEDULE_SCHEMA,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: body }
      ]
    })

    const parsed = asRecord(parseJsonLoose(res.text))
    return toSessions(asArray(parsed?.sessions))
  }

  return { slidesFromText, proofread, scheduleFromImage, scheduleFromText, buildSlides }
}

/* ------------------------------------------------------------ helpers */

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

const imageMime = (path: string): string | null => IMAGE_MIME[extname(path).toLowerCase()] ?? null

/** Accepts "10:30", "10.30", "1030", "10:30 AM" and normalises to "HH:MM". */
export const normalizeClock = (value: string): string | undefined => {
  const raw = value.trim()
  if (!raw) return undefined
  const match = /^(\d{1,2})[:.\s]?(\d{2})?\s*(am|pm)?$/i.exec(raw)
  if (!match) return undefined
  let hours = Number(match[1])
  const minutes = Number(match[2] ?? '0')
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes > 59) return undefined
  const suffix = match[3]?.toLowerCase()
  if (suffix === 'pm' && hours < 12) hours += 12
  if (suffix === 'am' && hours === 12) hours = 0
  if (hours > 23) return undefined
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

const clockToMinutes = (clock: string): number => {
  const [hours, minutes] = clock.split(':').map(Number)
  return hours * 60 + minutes
}

export const toSessions = (entries: unknown[]): Session[] => {
  const rows: Array<{ name: string; start?: string; minutes: number | null; minister: string }> = []

  for (const entry of entries) {
    const record = asRecord(entry)
    const name = asString(record?.name).trim()
    if (!name) continue
    rows.push({
      name,
      start: normalizeClock(asString(record?.start)),
      minutes: asNumber(record?.durationMinutes),
      minister: asString(record?.minister).trim()
    })
  }

  return rows.map((row, index) => {
    let minutes = row.minutes && row.minutes > 0 ? Math.round(row.minutes) : null
    if (!minutes && row.start) {
      // Fill a missing duration from the gap to the next printed start time.
      const next = rows.slice(index + 1).find((candidate) => candidate.start)
      if (next?.start) {
        const gap = clockToMinutes(next.start) - clockToMinutes(row.start)
        if (gap > 0 && gap < 24 * 60) minutes = gap
      }
    }
    const session: Session = {
      id: makeId(),
      name: row.name,
      duration: Math.max(60, (minutes ?? 5) * 60),
      /*
       * Classified here rather than asked of the model.
       *
       * The name is what says whether an item is praise or the sermon, and the
       * same reading of it has to serve a photographed run sheet and a parsed
       * one — otherwise a church that imported its order of service as an
       * image would get a service the director could time and not run.
       */
      kind: segmentKind(row.name),
      triggerItemId: null,
      triggerSlideIndex: null,
      triggered: false
    }
    if (row.start) session.start = row.start
    if (row.minister) session.minister = row.minister
    return session
  })
}

/** Exposed so the assistant can size a generated deck the same way. */
export const canvasSize = CANVAS
