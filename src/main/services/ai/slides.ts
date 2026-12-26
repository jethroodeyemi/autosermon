/**
 * Text to slides, proofreading, and schedule OCR.
 *
 * Only the `ai` template processing mode ever calls a model. `simple`,
 * `regex` and `javascript` are deterministic so a church with no provider
 * configured — or no internet on a Sunday morning — still gets its slides.
 * They, and the slides every mode ends in, are built by text-templates.ts: the
 * one engine Import text and the template editor use as well.
 */
import { tr } from '../../../shared/i18n'
import { fixed } from '../../../shared/units'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiModelInfo,
  AiProviderId,
  Id,
  Session,
  Slide,
  TextTemplate
} from '@shared/types'
import { CANVAS, builtInTemplates, makeId } from '@shared/defaults'
import type { ServiceContext } from '../../context'
import { segmentKind } from '../docs/service-plan'
import { runTemplateScript } from '../template-sandbox'
import {
  buildSlides as buildTemplateSlides,
  scriptureSourceFrom,
  templateDrafts,
  toDrafts,
  type SlideDraft
} from '../text-templates'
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

export type { SlideDraft }

export interface SlideToolDeps {
  ctx: ServiceContext
  complete: (req: AiCompletionRequest) => Promise<AiCompletionResponse>
  defaults: () => { provider: AiProviderId; model: string }
  configured: () => boolean
  listModels: (provider: AiProviderId) => Promise<AiModelInfo[]>
}

export interface SlideTools {
  /** `draft` is a template as the editor has it, unsaved; it is used in place of the one the id names. */
  slidesFromText: (text: string, templateId: Id | null, hint?: string, draft?: TextTemplate) => Promise<Slide[]>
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

  const buildSlides = (drafts: SlideDraft[], template: TextTemplate = fallbackTemplate()): Slide[] =>
    buildTemplateSlides(drafts, template, scriptureSourceFrom(ctx))

  const aiDrafts = async (text: string, template: TextTemplate, hint?: string): Promise<SlideDraft[]> => {
    const chosen = deps.defaults()
    const provider = template.aiProvider || chosen.provider
    const model = template.aiModel || (provider === chosen.provider ? chosen.model : '')

    const system = [
      'You turn plain text into church presentation slides.',
      template.aiPrompt.trim(),
      hint ? `Extra instruction from the operator: ${hint.trim()}` : '',
      'Never invent content that is not in the source text. Keep the original wording. Write anything of your own, such as a title, in the language of the source text.',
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
    if (!drafts.length) throw new AiError(provider, tr('The model did not return any slides.'))
    return drafts
  }

  const paragraphs = (source: string, template: TextTemplate): Promise<SlideDraft[]> =>
    templateDrafts(source, { ...template, processing: 'simple', simpleSplit: 'paragraph' }, runTemplateScript).then(
      (made) => made.drafts
    )

  const slidesFromText = async (
    text: string,
    templateId: Id | null,
    hint?: string,
    draft?: TextTemplate
  ): Promise<Slide[]> => {
    const source = (text ?? '').replace(/\r\n/g, '\n')
    if (!source.trim()) return []
    const template = draft ?? resolveTemplate(templateId)

    let drafts: SlideDraft[]
    if (template.processing === 'ai') {
      if (!deps.configured()) {
        ctx.toast('warn', tr('{name} needs an AI provider. Split by paragraph instead.', { name: template.name }))
        drafts = await paragraphs(source, template)
      } else {
        try {
          drafts = await aiDrafts(source, template, hint)
        } catch (error) {
          ctx.toast('warn', tr('{name}: {reason} Split by paragraph instead.', { name: template.name, reason: errorMessage(error) }))
          drafts = await paragraphs(source, template)
        }
      }
    } else {
      const made = await templateDrafts(source, template, runTemplateScript)
      if (made.warning) ctx.toast('warn', made.warning)
      drafts = made.drafts
    }

    return buildSlides(drafts, template)
  }

  const proofread = async (text: string): Promise<{ text: string; changes: string[] }> => {
    const source = text ?? ''
    if (!source.trim()) return { text: source, changes: [] }
    if (!deps.configured()) {
      ctx.toast('warn', tr('Proofreading needs an AI provider. Add one in Settings → AI providers.'))
      return { text: source, changes: [] }
    }

    const system = [
      'You are a careful copy editor for a church service.',
      'Fix spelling, grammar and punctuation only.',
      'Preserve the speaker’s voice, vocabulary, line breaks and formatting.',
      'Never rewrite for style, never shorten, never add or remove ideas.',
      'Leave quoted scripture exactly as written, including its wording and punctuation.',
      'If nothing needs changing, return the text unchanged with an empty changes array.',
      'The text stays in the language it is in; write the changes in that language too.',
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
        ctx.toast('warn', tr('Proofreading failed. The text was not changed.'))
        return { text: source, changes: [] }
      }
      // A wildly different length means the model rewrote rather than corrected.
      if (Math.abs(corrected.length - source.length) > source.length * 0.4) {
        ctx.toast('warn', tr('Proofreading changed too much. The text was not changed.'))
        return { text: source, changes: [] }
      }
      return { text: corrected, changes }
    } catch (error) {
      ctx.toast('error', tr('Proofreading failed. {reason}', { reason: errorMessage(error) }))
      return { text: source, changes: [] }
    }
  }

  const scheduleFromImage = async (path: string): Promise<Session[]> => {
    const chosen = deps.defaults()
    const mime = imageMime(path)
    if (!mime) {
      throw new AiError(
        chosen.provider,
        tr('That file is not a supported image. Use a PNG, JPEG, WebP or GIF.')
      )
    }

    let base64: string
    try {
      const buffer = await readFile(path)
      if (buffer.byteLength > 4_000_000) {
        throw new AiError(
          chosen.provider,
          tr('That image is {size} MB. Use one under 4 MB.', { size: fixed(buffer.byteLength / 1_000_000, 1) })
        )
      }
      base64 = buffer.toString('base64')
    } catch (error) {
      if (error instanceof AiError) throw error
      throw new AiError(chosen.provider, tr('Could not read that image. {reason}', { reason: errorMessage(error) }))
    }

    const models = await deps.listModels(chosen.provider).catch(() => [] as AiModelInfo[])
    const visionModel = pickVisionModel(models, chosen.model)
    if (!visionModel) {
      throw new AiError(
        chosen.provider,
        tr('{provider} has no image-capable model available. Pick a vision model or another provider in Settings → AI providers.', { provider: PROVIDER_LABELS[chosen.provider] })
      )
    }

    const system = [
      'You read a photo or screenshot of a church service run sheet.',
      'List every item in order, top to bottom.',
      'Use the times exactly as printed; convert to a 24-hour "HH:MM" clock.',
      'durationMinutes is the length of the item in minutes when it is shown or can be worked out from the next start time.',
      'minister is the person or team named against the item, if any. Keep every name in the language it is written in.',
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
      throw new AiError(chosen.provider, tr('No schedule items could be read from that image.'))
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
      'minister is the person or team named against the item, if any. Keep every name in the language it is written in.',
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
