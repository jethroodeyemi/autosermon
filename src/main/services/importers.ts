/**
 * Importers for content that did not come from AutoSermon.
 *
 * Every parser here is best-effort and total: a malformed file yields warnings
 * plus whatever could be salvaged, never an exception. `doc:import` dispatches
 * to `importForeignFile` by extension; the template splitters are also used by
 * `doc:importText`.
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import vm from 'node:vm'
import { unzipSync } from 'fflate'
import { makeId, textSlide } from '@shared/defaults'
import { themedItem } from '@shared/theming'
import type { Schedule, ServiceItem, Session, Slide, TextTemplate, Theme } from '@shared/types'
import { coerceItem, coerceSchedule, coerceSlide, isRecord, PRESENTATION_EXTENSIONS } from './formats'
import { docxText } from './docs/docx-text'
import { pdfText } from './docs/pdf-text'
import { looksLikeServicePlan, planToSessions, readServicePlans } from './docs/service-plan'
import { importPresentation } from './docs/pptx-import'
import { readPresentation, slidesFrom } from './docs/propresenter-read'
import { slidesWithMedia } from './docs/propresenter-slides'
import { mediaStore } from './media'
import { DEFAULT_LINES_PER_SLIDE, looksLikeSongSheet, songbookFromText } from './docs/songbook'

export interface TextChunk {
  text: string
  title?: string
  group?: string
}

export interface ForeignImport {
  items: ServiceItem[]
  schedules: Schedule[]
  warnings: string[]
  /**
   * The library folder the items belong in, when the file says: a
   * presentation from a ProPresenter library goes in a folder of that
   * library's name, as the workspace sync files it.
   */
  folder?: string
}

const empty = (): ForeignImport => ({ items: [], schedules: [], warnings: [] })

const nowPair = (): { createdAt: number; updatedAt: number } => {
  const now = Date.now()
  return { createdAt: now, updatedAt: now }
}

export const makeItem = (
  name: string,
  kind: ServiceItem['kind'],
  slides: Slide[],
  extra: Partial<ServiceItem> = {}
): ServiceItem => ({
  id: makeId(),
  kind,
  name: name.trim() || 'Untitled item',
  color: kind === 'song' ? '#e0407a' : '#8b9cf5',
  slides,
  tags: [],
  themeId: null,
  arrangement: null,
  folderId: null,
  ...nowPair(),
  ...extra
})

/* -------------------------------------------------------------- text util */

const normalise = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/ /g, ' ')

export const splitParagraphs = (text: string): string[] =>
  normalise(text)
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/[ \t]+$/gm, '').trim())
    .filter((p) => p.length > 0)

const splitSentences = (text: string): string[] =>
  normalise(text)
    .split(/(?<=[.!?…])\s+(?=[A-Z"'“‘(])/)
    .map((s) => s.trim())
    .filter(Boolean)

const splitLines = (text: string): string[] =>
  normalise(text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

const chunkEvery = (parts: string[], n: number): string[] => {
  const out: string[] = []
  for (let i = 0; i < parts.length; i += n) out.push(parts.slice(i, i + n).join('\n'))
  return out
}

/* ------------------------------------------------------------ song groups */

const GROUP_PATTERNS: Array<[RegExp, string]> = [
  [/^pre[\s-]?chorus$|^p$/i, 'Pre-Chorus'],
  [/^verse\s*(\d+)?$|^v\s*(\d+)?$/i, 'Verse'],
  [/^chorus\s*(\d+)?$|^c\s*(\d+)?$/i, 'Chorus'],
  [/^bridge\s*(\d+)?$|^b\s*(\d+)?$/i, 'Bridge'],
  [/^tag$|^t$/i, 'Tag'],
  [/^intro$|^i$/i, 'Intro'],
  [/^ending$|^e$/i, 'Ending'],
  [/^outro$|^o$/i, 'Outro'],
  [/^interlude$/i, 'Interlude'],
  [/^vamp$/i, 'Vamp'],
  [/^turnaround$/i, 'Turnaround'],
  [/^refrain$/i, 'Chorus']
]

/** Map a foreign section label ("V1", "Verse 2:", "c") onto our group names. */
export const canonicalGroup = (raw: string): string | null => {
  const label = raw.replace(/^\[|\]$/g, '').replace(/:$/, '').trim()
  if (!label) return null
  for (const [re, name] of GROUP_PATTERNS) {
    const m = re.exec(label)
    if (!m) continue
    const n = m[1] ?? m[2]
    return n ? `${name} ${n}` : name
  }
  return null
}

/* ------------------------------------------------------------ slide build */

export const slidesFromChunks = (chunks: TextChunk[]): Slide[] =>
  chunks
    .filter((c) => c.text.trim().length > 0)
    .map((c) => {
      const over: Partial<Slide> = {}
      if (c.title) over.title = c.title
      if (c.group) over.group = c.group
      return textSlide(c.text.trim(), over)
    })

/**
 * Paragraphs with a song's section labels read as groups.
 *
 * A label is a paragraph's first line when it names a section — "[Chorus]",
 * "Verse 2:", or a bare "Bridge" — and it is taken off the slide rather than
 * printed on it. The section carries on to the paragraphs after it until the
 * next label, because a verse two slides long is still Verse 1 on both. Only
 * section names count: a first line such as "Announcements:" is text, and a
 * paragraph with no label is exactly the slide it always was.
 */
export const sectionChunks = (paragraphs: string[]): TextChunk[] => {
  const out: TextChunk[] = []
  let group: string | undefined
  for (const block of paragraphs) {
    const lines = block.split('\n')
    // canonicalGroup takes the brackets and the colon off itself.
    const named = canonicalGroup(lines[0].trim())
    if (named) {
      group = named
      const rest = lines.slice(1).join('\n').trim()
      if (rest) out.push({ text: rest, group })
      continue
    }
    out.push(group ? { text: block, group } : { text: block })
  }
  return out
}

/**
 * The no-template fallback: one slide per blank-line separated block, with
 * section labels read as the slides' groups (see `sectionChunks`). Pasted
 * lyrics made into a song keep their Verse and Chorus that way, which is what
 * the section keys and the song follower go by.
 */
export const slidesFromText = (text: string): Slide[] => {
  const paragraphs = splitParagraphs(text)
  if (paragraphs.length > 0) return slidesFromChunks(sectionChunks(paragraphs))
  const lines = splitLines(text)
  return slidesFromChunks(lines.map((l) => ({ text: l })))
}

/* ---------------------------------------------------- template processing */

const runJavaScriptTemplate = (source: string, text: string): string[] => {
  const src = source.replace(/^\s*export\s+default\s*/m, '').trim()
  if (!src) return splitParagraphs(text)
  const context = vm.createContext({ __text: text })
  const attempts = [
    `(() => { const __f = (${src}); return typeof __f === 'function' ? __f(__text) : __f })()`,
    `(() => { const __f = function (text) { ${src} }; return __f(__text) })()`
  ]
  for (const code of attempts) {
    try {
      const result: unknown = vm.runInContext(code, context, { timeout: 1500 })
      if (typeof result === 'string') return splitParagraphs(result)
      if (Array.isArray(result)) {
        const strings = result.map((r) => (typeof r === 'string' ? r : isRecord(r) ? String(r.text ?? '') : ''))
        const kept = strings.filter((s) => s.trim().length > 0)
        if (kept.length > 0) return kept
      }
    } catch {
      // try the next shape
    }
  }
  return splitParagraphs(text)
}

const splitByRegex = (text: string, pattern: string): TextChunk[] => {
  let re: RegExp
  try {
    re = new RegExp(pattern, 'gm')
  } catch {
    return splitParagraphs(text).map((t) => ({ text: t }))
  }
  const src = normalise(text)
  const marks: Array<{ index: number; label: string; length: number }> = []
  for (const m of src.matchAll(re)) {
    if (m.index === undefined) continue
    marks.push({ index: m.index, label: m[0].trim(), length: m[0].length })
    if (marks.length > 500) break
  }
  if (marks.length === 0) return splitParagraphs(text).map((t) => ({ text: t }))

  const out: TextChunk[] = []
  const lead = src.slice(0, marks[0].index).trim()
  if (lead) out.push({ text: lead })
  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : src.length
    const body = src.slice(mark.index + mark.length, end).trim()
    if (!body) return
    const group = canonicalGroup(mark.label)
    for (const part of splitParagraphs(body)) {
      const chunk: TextChunk = { text: part }
      if (group) chunk.group = group
      else chunk.title = mark.label.slice(0, 60)
      out.push(chunk)
    }
  })
  return out
}

/** Apply a template's non-AI processing. AI templates are handled by the caller. */
export const chunksFromTemplate = (text: string, template: TextTemplate): TextChunk[] => {
  switch (template.processing) {
    case 'regex':
      return splitByRegex(text, template.regex)
    case 'javascript':
      return runJavaScriptTemplate(template.javascript, text).map((t) => ({ text: t }))
    case 'ai':
    case 'simple':
    default: {
      switch (template.simpleSplit) {
        case 'line':
          return splitLines(text).map((t) => ({ text: t }))
        case 'sentence':
          return splitSentences(text).map((t) => ({ text: t }))
        case 'everyN':
          return chunkEvery(splitLines(text), Math.max(1, template.everyN)).map((t) => ({ text: t }))
        case 'paragraph':
        default:
          return splitParagraphs(text).map((t) => ({ text: t }))
      }
    }
  }
}

export const slidesFromTemplate = (text: string, template: TextTemplate): Slide[] =>
  slidesFromChunks(chunksFromTemplate(text, template))

/* ------------------------------------------------------------- tiny XML */

export interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

const parseAttrs = (raw: string): Record<string, string> => {
  const attrs: Record<string, string> = {}
  for (const m of raw.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? '')
  }
  return attrs
}

/** Forgiving XML reader — enough for OpenSong, OpenLP and ProPresenter 5/6. */
export const parseXml = (src: string): XmlNode => {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  const top = (): XmlNode => stack[stack.length - 1]
  let i = 0
  let guard = 0
  while (i < src.length && guard++ < 500_000) {
    const lt = src.indexOf('<', i)
    if (lt < 0) {
      top().text += decodeEntities(src.slice(i))
      break
    }
    if (lt > i) top().text += decodeEntities(src.slice(i, lt))
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt)
      i = end < 0 ? src.length : end + 3
      continue
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt)
      top().text += src.slice(lt + 9, end < 0 ? src.length : end)
      i = end < 0 ? src.length : end + 3
      continue
    }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
      const end = src.indexOf('>', lt)
      i = end < 0 ? src.length : end + 1
      continue
    }
    // Find the closing angle bracket, ignoring ones inside quoted attributes.
    let j = lt + 1
    let quote = ''
    while (j < src.length) {
      const ch = src[j]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") quote = ch
      else if (ch === '>') break
      j += 1
    }
    if (j >= src.length) break
    const raw = src.slice(lt + 1, j)
    i = j + 1
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k].name === name) {
          stack.length = k
          break
        }
      }
      continue
    }
    const selfClosing = raw.endsWith('/')
    const body = selfClosing ? raw.slice(0, -1) : raw
    const space = body.search(/\s/)
    const name = (space < 0 ? body : body.slice(0, space)).trim()
    if (!name) continue
    const node: XmlNode = {
      name,
      attrs: space < 0 ? {} : parseAttrs(body.slice(space)),
      children: [],
      text: ''
    }
    top().children.push(node)
    if (!selfClosing) stack.push(node)
  }
  return root
}

export const findAll = (node: XmlNode, name: string): XmlNode[] => {
  const out: XmlNode[] = []
  const walk = (n: XmlNode): void => {
    for (const child of n.children) {
      if (child.name === name) out.push(child)
      walk(child)
    }
  }
  walk(node)
  return out
}

export const findFirst = (node: XmlNode, name: string): XmlNode | null => findAll(node, name)[0] ?? null

export const textOf = (node: XmlNode | null): string => {
  if (!node) return ''
  let out = node.text
  for (const child of node.children) out += textOf(child)
  return out
}

/* ------------------------------------------------------------------ RTF */

/**
 * Groups holding the document's tables rather than its words.
 *
 * These are ordinary groups, not `{\*` destinations, so skipping only `{\*...}`
 * prints them: 35,908 of the 35,970 slides in this church's library imported as
 * "Montserrat-Regular;" then ";;;" and only then the line people were singing.
 */
const RTF_TABLE_GROUP = /\\(?:\*|(?:fonttbl|colortbl|stylesheet|listtable|listoverridetable|revtbl|rsidtbl|generator|info|latentstyles|datastore|themedata|colorschememapping|xmlnstbl)\b)/y

/** A control word and its optional parameter, plus the single space that ends it. */
const RTF_CONTROL_WORD = /\\([a-zA-Z]+)(-?\d+)?[ ]?/y

/**
 * cp1252's high half. `\'hh` is a byte in the document's code page, and every
 * file here declares `\ansicpg1252`; reading those bytes as latin-1 instead
 * turns the curly apostrophe in "He's" (\'92) into an invisible control
 * character. There are 1,585 such escapes in the library and they left 957
 * slides with a hole where their punctuation should be.
 */
const CP1252_HIGH: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160,
  0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153,
  0x9e: 0x017e, 0x9f: 0x0178
}

/**
 * Reduce an RTF fragment to the words a slide actually shows.
 *
 * A scanner rather than a stack of regular expressions, because the two things
 * this library's RTF does are both about position. Its line break is a
 * backslash followed by a literal newline — 28,428 of those, against not one
 * `\par` or `\line` in the whole library — while the newlines that are only the
 * writer wrapping its own source carry no backslash and mean nothing. And the
 * tables that have to go are told apart from the words only by the group they
 * sit in.
 */
export const stripRtf = (rtf: string): string => {
  const out: string[] = []
  // One entry per open group: the \uc fallback length and whether this group's
  // text is being thrown away. Both are restored when the group closes.
  const stack: Array<{ uc: number; drop: boolean }> = []
  let uc = 1
  let drop = false
  // Characters still owed to the last \uN: its plain-text stand-in for readers
  // that cannot show the character, which would otherwise print twice.
  let skip = 0

  const put = (s: string): void => {
    if (skip > 0) {
      skip -= 1
      return
    }
    if (!drop) out.push(s)
  }
  const putCode = (code: number): void => {
    // U+2028/U+2029 are the line breaks Cocoa writes inside a paragraph; the
    // zero-width characters are invisible and only confuse a search later.
    if (code === 0x2028 || code === 0x2029) put('\n')
    else if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0xfeff) put('')
    else put(String.fromCharCode(code))
  }

  let i = 0
  while (i < rtf.length) {
    const ch = rtf[i]
    if (ch === '{') {
      stack.push({ uc, drop })
      RTF_TABLE_GROUP.lastIndex = i + 1
      if (RTF_TABLE_GROUP.test(rtf)) drop = true
      skip = 0
      i += 1
      continue
    }
    if (ch === '}') {
      const outer = stack.pop()
      if (outer) {
        uc = outer.uc
        drop = outer.drop
      }
      skip = 0
      i += 1
      continue
    }
    if (ch !== '\\') {
      // A bare newline is the writer wrapping its own source line, not a break.
      // There are 285,995 of them; the 164 that land between two characters of
      // text land inside a word Cocoa split where the formatting changed —
      // "CHECK-" then "IN", "Post" then "ure" — so joining restores the word.
      if (ch !== '\n' && ch !== '\r') put(ch)
      i += 1
      continue
    }

    const next = rtf[i + 1] ?? ''
    if (next === '\n' || next === '\r') {
      skip = 0
      if (!drop) out.push('\n')
      i += next === '\r' && rtf[i + 2] === '\n' ? 3 : 2
      continue
    }
    if (next === '\\' || next === '{' || next === '}') {
      put(next)
      i += 2
      continue
    }
    if (next === "'") {
      const code = parseInt(rtf.slice(i + 2, i + 4), 16)
      i += 4
      if (!Number.isNaN(code)) putCode(CP1252_HIGH[code] ?? code)
      continue
    }
    RTF_CONTROL_WORD.lastIndex = i
    const word = RTF_CONTROL_WORD.exec(rtf)
    if (!word) {
      // \~ \- \_ and the like: spacing hints, never text.
      i += 2
      continue
    }
    i += word[0].length
    const value = word[2] === undefined ? null : Number(word[2])
    switch (word[1]) {
      case 'uc':
        if (value !== null) uc = Math.max(0, value)
        break
      case 'u':
        if (value === null) break
        putCode(value < 0 ? value + 65536 : value)
        skip = uc
        break
      case 'par':
      case 'line':
      case 'row':
        skip = 0
        if (!drop) out.push('\n')
        break
      case 'tab':
        put('\t')
        break
      default:
        break
    }
  }

  return out
    .join('')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const decodeBase64Rtf = (value: string): string => {
  try {
    return stripRtf(Buffer.from(value, 'base64').toString('utf8'))
  } catch {
    return ''
  }
}

/** Pull `{\rtf ... }` blocks straight out of a binary ProPresenter payload. */
export const extractRtfBlocks = (buf: Uint8Array): string[] => {
  const text = Buffer.from(buf).toString('latin1')
  const out: string[] = []
  let from = 0
  while (out.length < 500) {
    const start = text.indexOf('{\\rtf', from)
    if (start < 0) break
    let depth = 0
    let end = -1
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i]
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    if (end < 0) break
    const plain = stripRtf(text.slice(start, end + 1))
    if (plain) out.push(plain)
    from = end + 1
  }
  return out
}

/* --------------------------------------------------------- ProPresenter */

const proSlidesFromXml = (root: XmlNode): TextChunk[] => {
  const chunks: TextChunk[] = []
  const groupings = findAll(root, 'RVSlideGrouping')
  const containers = groupings.length > 0 ? groupings : [root]
  for (const container of containers) {
    const rawName = container.attrs.name ?? container.attrs.Name ?? ''
    const group = canonicalGroup(rawName)
    for (const slide of findAll(container, 'RVDisplaySlide')) {
      const parts: string[] = []
      for (const el of findAll(slide, 'RVTextElement')) {
        const rtf = el.attrs.RTFData ?? ''
        if (rtf) {
          const plain = decodeBase64Rtf(rtf)
          if (plain) parts.push(plain)
          continue
        }
        // ProPresenter 5 keeps the payload in a child NSString.
        for (const ns of findAll(el, 'NSString')) {
          if (ns.attrs.rvXMLIvarName !== 'RTFData') continue
          const plain = decodeBase64Rtf(textOf(ns).trim())
          if (plain) parts.push(plain)
        }
      }
      const text = parts.join('\n').trim()
      if (!text) continue
      const chunk: TextChunk = { text }
      if (group) chunk.group = group
      else if (rawName) chunk.title = rawName.slice(0, 60)
      else {
        const label = slide.attrs.label ?? ''
        if (label) chunk.title = label.slice(0, 60)
      }
      chunks.push(chunk)
    }
  }
  return chunks
}

const parseProPresenter = (buf: Uint8Array, name: string): ForeignImport => {
  const result = empty()
  const head = Buffer.from(buf.subarray(0, 4)).toString('latin1')
  let chunks: TextChunk[] = []

  if (head.startsWith('PK')) {
    try {
      const entries = unzipSync(buf)
      for (const [entry, data] of Object.entries(entries)) {
        if (data.byteLength === 0) continue
        const asText = Buffer.from(data).toString('utf8')
        if (asText.trimStart().startsWith('<')) {
          chunks = chunks.concat(proSlidesFromXml(parseXml(asText)))
        } else if (entry.toLowerCase().endsWith('.rtf')) {
          const plain = stripRtf(asText)
          if (plain) chunks.push({ text: plain })
        }
      }
      if (chunks.length === 0) {
        for (const data of Object.values(entries)) {
          for (const block of extractRtfBlocks(data)) chunks.push({ text: block })
        }
      }
    } catch {
      result.warnings.push(`${name}: the ProPresenter bundle could not be unpacked.`)
    }
  } else {
    const asText = Buffer.from(buf).toString('utf8')
    if (asText.trimStart().startsWith('<')) {
      chunks = proSlidesFromXml(parseXml(asText))
    }
    if (chunks.length === 0) {
      chunks = extractRtfBlocks(buf).map((text) => ({ text }))
    }
  }

  if (chunks.length === 0) {
    result.warnings.push(
      `${name}: no slide text could be read.`
    )
    return result
  }
  const title = basename(name, extname(name))
  const hasGroups = chunks.some((c) => c.group)
  result.items.push(makeItem(title, hasGroups ? 'song' : 'presentation', slidesFromChunks(chunks)))
  return result
}

/* --------------------------------------------------- OpenSong / OpenLP */

const sectionsToChunks = (sections: Array<{ label: string; lines: string[] }>): TextChunk[] => {
  const chunks: TextChunk[] = []
  for (const section of sections) {
    const group = canonicalGroup(section.label)
    const blocks: string[][] = [[]]
    for (const line of section.lines) {
      if (line.trim() === '') blocks.push([])
      else blocks[blocks.length - 1].push(line.trim())
    }
    for (const block of blocks) {
      if (block.length === 0) continue
      for (let i = 0; i < block.length; i += 4) {
        const text = block.slice(i, i + 4).join('\n')
        const chunk: TextChunk = { text }
        if (group) chunk.group = group
        else if (section.label) chunk.title = section.label.slice(0, 60)
        chunks.push(chunk)
      }
    }
  }
  return chunks
}

const parseOpenSongLyrics = (lyrics: string): Array<{ label: string; lines: string[] }> => {
  const sections: Array<{ label: string; lines: string[] }> = []
  let current: { label: string; lines: string[] } = { label: '', lines: [] }
  for (const raw of normalise(lyrics).split('\n')) {
    const line = raw.replace(/\t/g, ' ')
    const trimmed = line.trim()
    if (trimmed.startsWith('.') || trimmed.startsWith(';')) continue
    const marker = /^\[([^\]]+)\]/.exec(trimmed)
    if (marker) {
      if (current.lines.length > 0) sections.push(current)
      current = { label: marker[1], lines: [] }
      continue
    }
    current.lines.push(trimmed.replace(/^\d+\s?/, ''))
  }
  if (current.lines.length > 0) sections.push(current)
  return sections
}

/** OpenLP and OpenSong songs are words only and take `theme`; a ProPresenter document keeps its own. */
const parseSongXml = (xml: string, name: string, theme: Theme | null = null): ForeignImport => {
  const result = empty()
  const root = parseXml(xml)
  const dressed = (item: ServiceItem): ServiceItem => (theme ? themedItem(item, theme) : item)

  // OpenLP: <song><properties><titles><title>, <lyrics><verse type="v" label="1">
  const openLpVerses = findAll(root, 'verse')
  const lyricsNode = findFirst(root, 'lyrics')
  if (openLpVerses.length > 0 && lyricsNode) {
    const title =
      textOf(findFirst(root, 'title')).trim() || basename(name, extname(name)) || 'Imported song'
    const author = findAll(root, 'author')
      .map((a) => textOf(a).trim())
      .filter(Boolean)
      .join(', ')
    const sections = openLpVerses.map((verse) => {
      const type = verse.attrs.type ?? ''
      const label = verse.attrs.label ?? ''
      const linesNode = findFirst(verse, 'lines')
      const body = textOf(linesNode ?? verse)
      return { label: `${type}${label}`, lines: normalise(body).split('\n') }
    })
    const chunks = sectionsToChunks(sections)
    if (chunks.length > 0) {
      const extra: Partial<ServiceItem> = {}
      if (author) extra.artist = author
      const ccli = textOf(findFirst(root, 'ccliNo')).trim()
      if (ccli) extra.ccli = ccli
      result.items.push(dressed(makeItem(title, 'song', slidesFromChunks(chunks), extra)))
      return result
    }
  }

  // OpenSong: <song><title/><author/><lyrics>[V1] ...
  const songNode = findFirst(root, 'song') ?? root
  const lyrics = textOf(findFirst(songNode, 'lyrics'))
  if (lyrics.trim()) {
    const title =
      textOf(findFirst(songNode, 'title')).trim() || basename(name, extname(name)) || 'Imported song'
    const author = textOf(findFirst(songNode, 'author')).trim()
    const copyright = textOf(findFirst(songNode, 'copyright')).trim()
    const ccli = textOf(findFirst(songNode, 'ccli')).trim()
    const chunks = sectionsToChunks(parseOpenSongLyrics(lyrics))
    if (chunks.length > 0) {
      const extra: Partial<ServiceItem> = {}
      if (author) extra.artist = author
      if (copyright) extra.copyright = copyright
      if (ccli) extra.ccli = ccli
      result.items.push(dressed(makeItem(title, 'song', slidesFromChunks(chunks), extra)))
      return result
    }
  }

  // ProPresenter documents also arrive as .xml.
  const proChunks = proSlidesFromXml(root)
  if (proChunks.length > 0) {
    result.items.push(
      makeItem(basename(name, extname(name)), 'presentation', slidesFromChunks(proChunks))
    )
    return result
  }

  result.warnings.push(`${name}: no song or slide data was found in this XML file.`)
  return result
}

/* ------------------------------------------------------------------ JSON */

/**
 * Our own payloads keep the design and theme they were exported with. A bare
 * list of slides takes the default theme when it is only words.
 */
const parseJsonImport = (text: string, name: string, theme: Theme | null = null): ForeignImport => {
  const result = empty()
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch (err) {
    result.warnings.push(`${name}: not a valid JSON file.`)
    return result
  }
  if (!isRecord(raw)) {
    result.warnings.push(`${name}: not a supported JSON file.`)
    return result
  }

  // Our own payload shapes first.
  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      const item = coerceItem(entry)
      if (item && item.slides.length > 0) result.items.push(item)
    }
  }
  const single = coerceItem(raw.item)
  if (single && single.slides.length > 0) result.items.push(single)
  const schedule = coerceSchedule(raw.schedule)
  if (schedule && schedule.sessions.length > 0) result.schedules.push(schedule)

  if (result.items.length === 0 && Array.isArray(raw.slides)) {
    const slides: Slide[] = []
    // Whether any entry was a whole slide, with a look of its own to keep.
    let designed = false
    for (const entry of raw.slides) {
      if (typeof entry === 'string') {
        slides.push(textSlide(entry))
        continue
      }
      const coerced = coerceSlide(entry)
      if (coerced && coerced.layers.length > 0) {
        slides.push(coerced)
        designed = true
        continue
      }
      if (isRecord(entry)) {
        const body = typeof entry.text === 'string' ? entry.text : ''
        if (!body) continue
        const over: Partial<Slide> = {}
        if (typeof entry.title === 'string') over.title = entry.title
        if (typeof entry.group === 'string') {
          over.group = canonicalGroup(entry.group) ?? entry.group
        }
        slides.push(textSlide(body, over))
      }
    }
    if (slides.length > 0) {
      const title = typeof raw.title === 'string' ? raw.title : basename(name, extname(name))
      const extra: Partial<ServiceItem> = {}
      if (typeof raw.artist === 'string') extra.artist = raw.artist
      const kind = slides.some((s) => s.group) ? 'song' : 'presentation'
      const item = makeItem(title, kind, slides, extra)
      result.items.push(theme && !designed ? themedItem(item, theme) : item)
    }
  }

  if (result.items.length === 0 && result.schedules.length === 0) {
    result.warnings.push(`${name}: no items or schedule rows were recognised in this JSON file.`)
  }
  return result
}

/* ------------------------------------------------------------------- CSV */

export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const src = normalise(text)
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 1
        } else quoted = false
      } else field += ch
      continue
    }
    if (ch === '"') quoted = true
    else if (ch === ',' || ch === ';' || ch === '\t') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0))
}

/** "5", "5 min", "5:00", "00:05:00", "90s" -> seconds. */
export const parseDuration = (raw: string): number => {
  const value = raw.trim().toLowerCase()
  if (!value) return 300
  if (value.includes(':')) {
    const parts = value.split(':').map((p) => Number(p.replace(/[^\d.]/g, '')) || 0)
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + Math.round(parts[2])
    if (parts.length === 2) return parts[0] * 60 + Math.round(parts[1])
  }
  const n = Number(value.replace(/[^\d.]/g, ''))
  if (!Number.isFinite(n) || n <= 0) return 300
  if (/\bh(our)?s?\b/.test(value)) return Math.round(n * 3600)
  if (/\bs(ec(ond)?s?)?\b/.test(value)) return Math.round(n)
  return Math.round(n * 60)
}

const normaliseStart = (raw: string): string | null => {
  const m = /^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i.exec(raw.trim())
  if (!m) return null
  let hour = Number(m[1])
  const min = Number(m[2])
  const suffix = m[3]?.toLowerCase()
  if (suffix === 'pm' && hour < 12) hour += 12
  if (suffix === 'am' && hour === 12) hour = 0
  if (hour > 23 || min > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

const parseScheduleCsv = (text: string, name: string): ForeignImport => {
  const result = empty()
  const rows = parseCsv(text)
  if (rows.length === 0) {
    result.warnings.push(`${name}: the file had no rows.`)
    return result
  }
  const header = rows[0].map((c) => c.trim().toLowerCase())
  const looksLikeHeader = header.some((c) => /name|title|start|time|duration|length|minister|speaker/.test(c))
  const indexOf = (...names: string[]): number => {
    for (const n of names) {
      const at = header.findIndex((h) => h === n || h.includes(n))
      if (at >= 0) return at
    }
    return -1
  }
  const cols = looksLikeHeader
    ? {
        name: indexOf('name', 'title', 'item'),
        start: indexOf('start', 'time'),
        duration: indexOf('duration', 'length', 'mins', 'minutes'),
        minister: indexOf('minister', 'speaker', 'leader', 'who')
      }
    : { name: 0, start: 1, duration: 2, minister: 3 }

  const sessions: Session[] = []
  for (const row of rows.slice(looksLikeHeader ? 1 : 0)) {
    const cell = (i: number): string => (i >= 0 && i < row.length ? row[i].trim() : '')
    const sessionName = cell(cols.name)
    if (!sessionName) continue
    const session: Session = {
      id: makeId(),
      name: sessionName,
      duration: parseDuration(cell(cols.duration)),
      triggerItemId: null,
      triggerSlideIndex: null,
      triggered: false
    }
    const start = normaliseStart(cell(cols.start))
    if (start) session.start = start
    const minister = cell(cols.minister)
    if (minister) session.minister = minister
    sessions.push(session)
  }
  if (sessions.length === 0) {
    result.warnings.push(`${name}: no schedule rows could be read (expected name, start, duration, minister).`)
    return result
  }
  result.schedules.push({
    id: makeId(),
    name: basename(name, extname(name)) || 'Imported schedule',
    sessions,
    ...nowPair()
  })
  return result
}

/* -------------------------------------------------------- text / markdown */

const parsePlainText = (text: string, name: string, markdown: boolean): ForeignImport => {
  const result = empty()
  const title = basename(name, extname(name)) || 'Imported text'
  const chunks: TextChunk[] = []
  let pendingTitle: string | undefined
  let pendingGroup: string | undefined

  for (const block of splitParagraphs(text)) {
    const lines = block.split('\n')
    const first = lines[0].trim()

    const heading = markdown ? /^#{1,6}\s+(.*)$/.exec(first) : null
    const bracket = /^\[([^\]]+)\]$/.exec(first)
    const labelled = /^([A-Za-z][A-Za-z -]{0,18}\s*\d{0,2})\s*:$/.exec(first)
    const label = heading?.[1] ?? bracket?.[1] ?? labelled?.[1]

    if (label && lines.length === 1) {
      const group = canonicalGroup(label)
      if (group) {
        pendingGroup = group
        pendingTitle = undefined
      } else {
        pendingTitle = label.trim()
        pendingGroup = undefined
      }
      continue
    }

    let body = block
    let chunkTitle = pendingTitle
    let chunkGroup = pendingGroup
    if (label && lines.length > 1) {
      body = lines.slice(1).join('\n').trim()
      const group = canonicalGroup(label)
      if (group) chunkGroup = group
      else chunkTitle = label.trim()
    }
    if (markdown) {
      body = body
        .replace(/^\s{0,3}[-*+]\s+/gm, '• ')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/(^|\W)[*_](\S[^*_]*?)[*_](\W|$)/g, '$1$2$3')
        .replace(/^>\s?/gm, '')
    }
    if (!body.trim()) continue
    const chunk: TextChunk = { text: body }
    if (chunkTitle) chunk.title = chunkTitle
    if (chunkGroup) chunk.group = chunkGroup
    chunks.push(chunk)
    pendingTitle = undefined
    pendingGroup = undefined
  }

  if (chunks.length === 0) {
    result.warnings.push(`${name}: the file contained no readable text.`)
    return result
  }
  const kind = chunks.some((c) => c.group) ? 'song' : 'presentation'
  result.items.push(makeItem(title, kind, slidesFromChunks(chunks)))
  return result
}

/* --------------------------------------------------- PDF / Word documents */

/**
 * A PDF or Word file, read as whatever it turns out to be.
 *
 * These two formats carry both of the documents a church sends before a
 * Sunday — the run sheet and the choir's song list — and which one is in the
 * file is decided by looking, not by the extension. A sheet of songs becomes
 * one item per song; anything else falls back to the plain-text reader, which
 * already knows how to find sections and slides.
 */
const parseDocument = (buf: Buffer, name: string, ext: string): ForeignImport => {
  const bytes = new Uint8Array(buf)
  const read = ext === 'pdf' ? pdfText(bytes) : null
  const text = read ? read.text : docxText(bytes).text
  if (!text.trim()) {
    const failed = empty()
    failed.warnings.push(
      ext === 'pdf'
        ? `${name}: the PDF has no text. Import scanned pages as images.`
        : `${name}: the document contained no readable text.`
    )
    return failed
  }

  /*
   * A run sheet first, because it is the one that can be read exactly.
   *
   * Only a PDF gets this: the parser works off the table's columns, and those
   * survive in a PDF's geometry but not in a Word paragraph, where the cells
   * arrive as separate lines with nothing saying which row they belonged to.
   */
  const rows = read ? read.rows.flat() : []
  if (rows.length && looksLikeServicePlan(rows)) {
    const result = empty()
    for (const plan of readServicePlans(rows)) {
      result.schedules.push({
        id: makeId(),
        name: plan.date ? `${plan.name} — ${plan.date}` : plan.name,
        sessions: planToSessions(plan),
        ...nowPair()
      })
    }
    if (result.schedules.length) return result
  }

  if (looksLikeSongSheet(text)) {
    const title = basename(name, extname(name))
    const book = songbookFromText(text, name, DEFAULT_LINES_PER_SLIDE, [title])
    if (book.items.length) return { items: book.items, schedules: [], warnings: book.warnings }
  }
  return parsePlainText(text, name, false)
}

/* -------------------------------------------------------------- dispatch */

/** The ProPresenter workspace a file sits in: the folder holding both Libraries and Media. */
const workspaceOf = async (file: string): Promise<string | null> => {
  let dir = dirname(file)
  for (let up = 0; up < 4; up += 1) {
    try {
      if ((await stat(join(dir, 'Libraries'))).isDirectory() && (await stat(join(dir, 'Media'))).isDirectory()) return dir
    } catch {
      /* not this one */
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/** A ProPresenter 7 file through the proper reader; null when it is not one. */
const readProPresenter7 = async (file: string): Promise<ForeignImport | null> => {
  let parsed: ReturnType<typeof readPresentation> = null
  try {
    parsed = readPresentation(new Uint8Array(await readFile(file)))
  } catch {
    return null
  }
  if (!parsed || parsed.slides.length === 0) return null
  const result = empty()
  const song = basename(dirname(file)).toLowerCase() === 'songs'
  const workspace = await workspaceOf(file)
  // Inside a workspace, the folder it sits in is its ProPresenter library: "Announcements".
  const library = workspace ? basename(dirname(file)) : null
  if (library) result.folder = library
  let slides: Slide[]
  if (song) {
    slides = slidesFrom(parsed)
  } else {
    const store = mediaStore()
    const withMedia = await slidesWithMedia(parsed, workspace, async (paths) => {
      const assets = (await store?.importPaths(paths)) ?? []
      // Filed on a shelf of the library's name, as the sync files them, not loose in the dock.
      if (store && library) {
        const shelf =
          store.folders().find((f) => f.parentId === null && f.name.toLowerCase() === library.toLowerCase()) ??
          store.saveFolder({ id: makeId(), name: library, parentId: null })
        for (const asset of assets) if (asset.folderId !== shelf.id) store.update(asset.id, { folderId: shelf.id })
      }
      return assets
    })
    slides = withMedia.slides
    if (withMedia.missing.length) {
      result.warnings.push(
        `${basename(file)}: ${withMedia.missing.length} picture${withMedia.missing.length === 1 ? '' : 's'} could not be found (${withMedia.missing.slice(0, 3).join(', ')}).`
      )
    }
  }
  if (slides.length === 0) return null
  result.items.push(makeItem(parsed.name, song ? 'song' : 'presentation', slides))
  return result
}

/**
 * Items read from words alone, in the church's default theme.
 *
 * A lyrics file, a song sheet or a page of text carries no design, so the
 * item is given the one the church chose for everything it makes rather than
 * the factory gradient. PowerPoint and ProPresenter are designed imports and
 * are left alone, even where the reader keeps only the words (a ProPresenter
 * song, a file from before version 7).
 */
const inTheme = (read: ForeignImport, theme: Theme | null): ForeignImport =>
  theme ? { ...read, items: read.items.map((item) => themedItem(item, theme)) } : read

/**
 * Read one foreign file. Warnings explain anything that could not be parsed.
 *
 * `theme` is the default theme, worn by whatever the file gives only words for.
 */
export const importForeignFile = async (file: string, theme: Theme | null = null): Promise<ForeignImport> => {
  const name = basename(file)
  const ext = extname(file).replace(/^\./, '').toLowerCase()
  /*
   * A presentation is pictures as much as words, and one with a video in it
   * is well past the size a text import stops at — so it is read on its own.
   */
  /*
   * A ProPresenter 7 presentation, read as the workspace sync reads one: in
   * playing order, a slide's text boxes together, and — outside a Songs
   * library — with the pictures its cues show, which is most of an
   * announcement. Reading RTF blocks out of the bytes instead split every
   * two-box announcement into two slides and lost every flyer.
   */
  if (ext === 'pro') {
    const read = await readProPresenter7(file)
    if (read) return read
  }
  if (PRESENTATION_EXTENSIONS.includes(ext)) {
    try {
      const deck = await importPresentation(file)
      return { items: deck.item ? [deck.item] : [], schedules: [], warnings: deck.warnings }
    } catch (err) {
      const failed = empty()
      failed.warnings.push(`${name}: import failed (${(err as Error).message}).`)
      return failed
    }
  }
  let buf: Buffer
  try {
    buf = await readFile(file)
  } catch (err) {
    const failed = empty()
    failed.warnings.push(`${name}: could not be read (${(err as Error).message}).`)
    return failed
  }
  if (buf.byteLength > 80_000_000) {
    const failed = empty()
    failed.warnings.push(`${name}: too large to import as text.`)
    return failed
  }

  try {
    switch (ext) {
      // ProPresenter counts as a designed import, and is left as it comes, as a ProPresenter 7 file is.
      case 'pro':
      case 'pro4':
      case 'pro5':
      case 'pro6':
        return parseProPresenter(buf, name)
      case 'xml':
        return parseSongXml(buf.toString('utf8'), name, theme)
      case 'json':
        return parseJsonImport(buf.toString('utf8'), name, theme)
      case 'csv':
        return parseScheduleCsv(buf.toString('utf8'), name)
      case 'md':
      case 'markdown':
        return inTheme(parsePlainText(buf.toString('utf8'), name, true), theme)
      case 'pdf':
      case 'docx':
        return inTheme(parseDocument(buf, name, ext), theme)
      default:
        return inTheme(parsePlainText(buf.toString('utf8'), name, false), theme)
    }
  } catch (err) {
    const failed = empty()
    failed.warnings.push(`${name}: import failed (${(err as Error).message}).`)
    return failed
  }
}
