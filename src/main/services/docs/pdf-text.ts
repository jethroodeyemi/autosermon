/**
 * Reading the text out of a PDF, without a PDF library.
 *
 * The order of service a church actually has on the day is a PDF exported from
 * Word: a table of times, items and coordinators. Getting at it means doing the
 * three things a reader has to do and nothing else — find the objects, inflate
 * the streams, and run the text operators.
 *
 * Two details make or break it on real files:
 *
 *   1. Word embeds its fonts as Type0/Identity-H, so the bytes in the content
 *      stream are glyph ids, not characters. `<0003>` is not end-of-text, it is
 *      whatever glyph 3 of that font happens to be. Every one of them has to go
 *      through the font's own /ToUnicode map or the output is mojibake.
 *   2. Objects hide inside object streams, which are themselves compressed
 *      objects. A font dictionary that lives in one is invisible to a scan of
 *      the file, and its page then renders as glyph ids.
 *
 * Layout is reconstructed from the text matrix rather than guessed from the
 * order operators appear in: a table writes its cells in whatever order it
 * likes, and rows only exist because the y coordinate went down.
 */
import { inflateSync, unzlibSync } from 'fflate'

/* -------------------------------------------------------------- lexing */

const DELIM = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)))
const isSpace = (c: number): boolean => c === 32 || c === 10 || c === 13 || c === 9 || c === 0 || c === 12
const isDelim = (c: number): boolean => DELIM.has(c)
const isRegular = (c: number): boolean => !isSpace(c) && !isDelim(c)

/** A PDF value, kept only as far as this reader needs to understand it. */
type PdfValue =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; v: Uint8Array }
  | { t: 'bool'; v: boolean }
  | { t: 'null' }
  | { t: 'ref'; num: number; gen: number }
  | { t: 'array'; v: PdfValue[] }
  | { t: 'dict'; v: Map<string, PdfValue> }
  | { t: 'stream'; dict: Map<string, PdfValue>; start: number; end: number }
  | { t: 'op'; v: string }

const matchAt = (buf: Uint8Array, at: number, word: string): boolean => {
  for (let i = 0; i < word.length; i += 1) if (buf[at + i] !== word.charCodeAt(i)) return false
  return true
}

/**
 * A cursor over the raw bytes.
 *
 * The same reader serves the file itself, an object stream's payload and a page
 * content stream, so it takes a buffer rather than reaching for the document.
 */
class Lexer {
  constructor(
    readonly buf: Uint8Array,
    public pos = 0
  ) {}

  skip(): void {
    for (;;) {
      while (this.pos < this.buf.length && isSpace(this.buf[this.pos])) this.pos += 1
      // A comment runs to the end of the line.
      if (this.buf[this.pos] !== 0x25) return
      while (this.pos < this.buf.length && this.buf[this.pos] !== 10 && this.buf[this.pos] !== 13) this.pos += 1
    }
  }

  /** The next token as raw ASCII, for callers that want to peek at keywords. */
  private word(): string {
    const start = this.pos
    while (this.pos < this.buf.length && isRegular(this.buf[this.pos])) this.pos += 1
    if (this.pos === start) this.pos += 1
    let out = ''
    for (let i = start; i < this.pos; i += 1) out += String.fromCharCode(this.buf[i])
    return out
  }

  private name(): string {
    this.pos += 1
    let out = ''
    while (this.pos < this.buf.length && isRegular(this.buf[this.pos])) {
      const c = this.buf[this.pos]
      if (c === 0x23 && this.pos + 2 < this.buf.length) {
        const hex = String.fromCharCode(this.buf[this.pos + 1], this.buf[this.pos + 2])
        const code = Number.parseInt(hex, 16)
        if (Number.isFinite(code)) {
          out += String.fromCharCode(code)
          this.pos += 3
          continue
        }
      }
      out += String.fromCharCode(c)
      this.pos += 1
    }
    return out
  }

  /** A literal string, with the balanced-paren and backslash rules. */
  private literal(): Uint8Array {
    this.pos += 1
    const out: number[] = []
    let depth = 1
    const simple: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }
    while (this.pos < this.buf.length) {
      const c = this.buf[this.pos++]
      if (c === 0x5c) {
        const e = this.buf[this.pos++]
        if (simple[e] !== undefined) out.push(simple[e])
        else if (e >= 0x30 && e <= 0x37) {
          let oct = e - 0x30
          for (let i = 0; i < 2; i += 1) {
            const d = this.buf[this.pos]
            if (d < 0x30 || d > 0x37) break
            oct = oct * 8 + (d - 0x30)
            this.pos += 1
          }
          out.push(oct & 0xff)
        } else if (e === 10) {
          /* a backslash before a newline continues the line */
        } else if (e === 13) {
          if (this.buf[this.pos] === 10) this.pos += 1
        } else out.push(e)
        continue
      }
      if (c === 0x28) depth += 1
      if (c === 0x29) {
        depth -= 1
        if (depth === 0) break
      }
      out.push(c)
    }
    return Uint8Array.from(out)
  }

  private hexString(): Uint8Array {
    this.pos += 1
    const digits: number[] = []
    while (this.pos < this.buf.length && this.buf[this.pos] !== 0x3e) {
      const c = this.buf[this.pos++]
      const d =
        c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 55 : c >= 0x61 && c <= 0x66 ? c - 87 : -1
      if (d >= 0) digits.push(d)
    }
    this.pos += 1
    // An odd number of digits is padded with a trailing zero, per the spec.
    if (digits.length % 2) digits.push(0)
    const out = new Uint8Array(digits.length / 2)
    for (let i = 0; i < out.length; i += 1) out[i] = digits[i * 2] * 16 + digits[i * 2 + 1]
    return out
  }

  /**
   * One value.
   *
   * `resolveStreams` is off inside content streams, where `stream` never
   * appears and the lookahead for it would only slow the hot loop down.
   */
  next(resolveStreams = true): PdfValue | null {
    this.skip()
    if (this.pos >= this.buf.length) return null
    const c = this.buf[this.pos]

    if (c === 0x2f) return { t: 'name', v: this.name() }
    if (c === 0x28) return { t: 'str', v: this.literal() }
    if (c === 0x5b) {
      this.pos += 1
      const items: PdfValue[] = []
      for (;;) {
        this.skip()
        if (this.pos >= this.buf.length) break
        if (this.buf[this.pos] === 0x5d) {
          this.pos += 1
          break
        }
        const v = this.next(resolveStreams)
        if (!v) break
        items.push(v)
      }
      return { t: 'array', v: items }
    }
    if (c === 0x5d || c === 0x7b || c === 0x7d) {
      this.pos += 1
      return { t: 'op', v: String.fromCharCode(c) }
    }
    if (c === 0x3c) {
      if (this.buf[this.pos + 1] !== 0x3c) return { t: 'str', v: this.hexString() }
      this.pos += 2
      const dict = new Map<string, PdfValue>()
      for (;;) {
        this.skip()
        if (this.pos >= this.buf.length) break
        if (this.buf[this.pos] === 0x3e && this.buf[this.pos + 1] === 0x3e) {
          this.pos += 2
          break
        }
        const key = this.next(resolveStreams)
        if (!key) break
        if (key.t !== 'name') continue
        const value = this.next(resolveStreams)
        if (!value) break
        dict.set(key.v, value)
      }
      if (resolveStreams) {
        const save = this.pos
        this.skip()
        if (this.keyword('stream')) {
          if (this.buf[this.pos] === 13) this.pos += 1
          if (this.buf[this.pos] === 10) this.pos += 1
          const start = this.pos
          const end = this.findEndstream(start, dict)
          this.pos = end
          this.skip()
          this.keyword('endstream')
          return { t: 'stream', dict, start, end }
        }
        this.pos = save
      }
      return { t: 'dict', v: dict }
    }
    if (c === 0x3e) {
      this.pos += 2
      return { t: 'op', v: '>>' }
    }

    const word = this.word()
    if (word === 'true') return { t: 'bool', v: true }
    if (word === 'false') return { t: 'bool', v: false }
    if (word === 'null') return { t: 'null' }

    if (/^[+\-.\d]/.test(word)) {
      const num = Number.parseFloat(word)
      if (!Number.isFinite(num)) return { t: 'num', v: 0 }
      // "12 0 R" — an integer only becomes a reference with both of its partners.
      if (Number.isInteger(num) && num >= 0 && !word.includes('.')) {
        const save = this.pos
        this.skip()
        const gen = this.word()
        if (/^\d+$/.test(gen)) {
          this.skip()
          if (this.buf[this.pos] === 0x52 && !isRegular(this.buf[this.pos + 1] ?? 32)) {
            this.pos += 1
            return { t: 'ref', num, gen: Number(gen) }
          }
        }
        this.pos = save
      }
      return { t: 'num', v: num }
    }
    return { t: 'op', v: word }
  }

  private keyword(word: string): boolean {
    if (!matchAt(this.buf, this.pos, word)) return false
    this.pos += word.length
    return true
  }

  /**
   * Where the stream body stops.
   *
   * /Length is right in a well-formed file and wrong often enough in the wild
   * that it is only trusted when "endstream" actually follows it. Otherwise the
   * keyword is searched for, which is what every real reader ends up doing.
   */
  private findEndstream(start: number, dict: Map<string, PdfValue>): number {
    const declared = dict.get('Length')
    if (declared?.t === 'num') {
      const end = start + declared.v
      if (end <= this.buf.length) {
        let probe = end
        while (probe < this.buf.length && isSpace(this.buf[probe])) probe += 1
        if (matchAt(this.buf, probe, 'endstream')) return end
      }
    }
    for (let i = start; i < this.buf.length - 8; i += 1) {
      if (this.buf[i] === 0x65 && matchAt(this.buf, i, 'endstream')) {
        let end = i
        if (this.buf[end - 1] === 10) end -= 1
        if (this.buf[end - 1] === 13) end -= 1
        return end
      }
    }
    return this.buf.length
  }
}

/* ----------------------------------------------------------- document */

/** zlib first, then raw deflate: some writers omit the two-byte header. */
const inflate = (data: Uint8Array): Uint8Array | null => {
  try {
    return unzlibSync(data)
  } catch {
    try {
      return inflateSync(data)
    } catch {
      return null
    }
  }
}

const asciiHexDecode = (data: Uint8Array): Uint8Array => {
  const digits: number[] = []
  for (const c of data) {
    if (c === 0x3e) break
    const d = c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x41 && c <= 0x46 ? c - 55 : c >= 0x61 && c <= 0x66 ? c - 87 : -1
    if (d >= 0) digits.push(d)
  }
  if (digits.length % 2) digits.push(0)
  const out = new Uint8Array(digits.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = digits[i * 2] * 16 + digits[i * 2 + 1]
  return out
}

const undoPngPredictor = (data: Uint8Array, colors: number, bits: number, columns: number): Uint8Array => {
  const bpp = Math.max(1, Math.ceil((colors * bits) / 8))
  const rowLength = Math.ceil((colors * bits * columns) / 8)
  const rows = Math.floor(data.length / (rowLength + 1))
  const out = new Uint8Array(rows * rowLength)
  let prev = new Uint8Array(rowLength)
  for (let r = 0; r < rows; r += 1) {
    const tag = data[r * (rowLength + 1)]
    const row = data.subarray(r * (rowLength + 1) + 1, (r + 1) * (rowLength + 1))
    const cur = new Uint8Array(rowLength)
    for (let i = 0; i < rowLength; i += 1) {
      const left = i >= bpp ? cur[i - bpp] : 0
      const up = prev[i]
      const upLeft = i >= bpp ? prev[i - bpp] : 0
      let value = row[i] ?? 0
      if (tag === 1) value += left
      else if (tag === 2) value += up
      else if (tag === 3) value += (left + up) >> 1
      else if (tag === 4) {
        const p = left + up - upLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - upLeft)
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
      }
      cur[i] = value & 0xff
    }
    out.set(cur, r * rowLength)
    prev = cur
  }
  return out
}

/** Objects by number, with references followed on demand. */
class PdfDocument {
  private readonly objects = new Map<number, PdfValue>()

  constructor(private readonly buf: Uint8Array) {
    this.scan()
    this.expandObjectStreams()
  }

  /**
   * Every "N G obj" in the file.
   *
   * The cross-reference table is skipped deliberately: it is the part most
   * often broken by the tools that produce these files, and a linear scan finds
   * the same objects. A later definition wins, which is what an incremental
   * update means.
   */
  private scan(): void {
    const buf = this.buf
    for (let i = 0; i < buf.length - 3; i += 1) {
      if (buf[i] !== 0x6f || !matchAt(buf, i, 'obj')) continue
      if (isRegular(buf[i + 3] ?? 32)) continue
      // Walk back over "N G " to the object number.
      let j = i - 1
      while (j >= 0 && isSpace(buf[j])) j -= 1
      const genEnd = j + 1
      while (j >= 0 && buf[j] >= 0x30 && buf[j] <= 0x39) j -= 1
      const genStart = j + 1
      if (genStart === genEnd) continue
      while (j >= 0 && isSpace(buf[j])) j -= 1
      const numEnd = j + 1
      while (j >= 0 && buf[j] >= 0x30 && buf[j] <= 0x39) j -= 1
      const numStart = j + 1
      if (numStart === numEnd) continue
      if (numStart > 0 && isRegular(buf[numStart - 1])) continue

      let digits = ''
      for (let k = numStart; k < numEnd; k += 1) digits += String.fromCharCode(buf[k])
      const num = Number(digits)
      if (!Number.isFinite(num)) continue
      const lexer = new Lexer(buf, i + 3)
      const value = lexer.next()
      if (value) this.objects.set(num, value)
      i = Math.max(i, lexer.pos - 1)
    }
  }

  /** Objects packed inside /ObjStm streams, which the linear scan cannot see. */
  private expandObjectStreams(): void {
    for (const value of [...this.objects.values()]) {
      if (value.t !== 'stream') continue
      const type = value.dict.get('Type')
      if (type?.t !== 'name' || type.v !== 'ObjStm') continue
      const data = this.streamData(value)
      if (!data) continue
      const count = this.numberOf(value.dict.get('N'))
      const first = this.numberOf(value.dict.get('First'))
      if (count === null || first === null) continue

      const head = new Lexer(data.subarray(0, first))
      const pairs: Array<[number, number]> = []
      for (let i = 0; i < count; i += 1) {
        const num = head.next(false)
        const off = head.next(false)
        if (num?.t !== 'num' || off?.t !== 'num') break
        pairs.push([num.v, off.v])
      }
      for (const [num, off] of pairs) {
        // A packed object never overrides one written out in full.
        if (this.objects.has(num)) continue
        const body = new Lexer(data, first + off)
        const parsed = body.next()
        if (parsed) this.objects.set(num, parsed)
      }
    }
  }

  private numberOf(value: PdfValue | undefined): number | null {
    const v = this.resolve(value)
    return v?.t === 'num' ? v.v : null
  }

  resolve(value: PdfValue | undefined | null): PdfValue | null {
    let seen = 0
    let current = value ?? null
    while (current?.t === 'ref') {
      if (seen++ > 32) return null
      current = this.objects.get(current.num) ?? null
    }
    return current
  }

  get(dict: Map<string, PdfValue> | null | undefined, key: string): PdfValue | null {
    return dict ? this.resolve(dict.get(key)) : null
  }

  /** The decoded bytes of a stream, or null when the filter is not one we do. */
  streamData(value: PdfValue): Uint8Array | null {
    if (value.t !== 'stream') return null
    const raw = this.buf.subarray(value.start, value.end)
    const filter = this.resolve(value.dict.get('Filter'))
    const names: string[] = []
    if (filter?.t === 'name') names.push(filter.v)
    else if (filter?.t === 'array') {
      for (const entry of filter.v) {
        const one = this.resolve(entry)
        if (one?.t === 'name') names.push(one.v)
      }
    }
    if (!names.length) return raw

    let data = raw
    for (const name of names) {
      if (name === 'FlateDecode') {
        const out = inflate(data)
        if (!out) return null
        data = out
      } else if (name === 'ASCIIHexDecode') {
        data = asciiHexDecode(data)
      } else {
        // DCTDecode, JPXDecode and friends are images; there is no text there.
        return null
      }
    }

    const parms = this.resolve(value.dict.get('DecodeParms'))
    const parmDict =
      parms?.t === 'dict' ? parms.v : parms?.t === 'array' ? (this.resolve(parms.v[0])?.t === 'dict' ? (this.resolve(parms.v[0]) as { v: Map<string, PdfValue> }).v : null) : null
    const predictor = this.numberOf(parmDict?.get('Predictor'))
    if (predictor && predictor >= 10) {
      data = undoPngPredictor(
        data,
        this.numberOf(parmDict?.get('Colors')) ?? 1,
        this.numberOf(parmDict?.get('BitsPerComponent')) ?? 8,
        this.numberOf(parmDict?.get('Columns')) ?? 1
      )
    }
    return data
  }

  /** Page dictionaries in reading order, walking the page tree where there is one. */
  pages(): Array<Map<string, PdfValue>> {
    const out: Array<Map<string, PdfValue>> = []
    const root = [...this.objects.values()].find((v) => {
      if (v.t !== 'dict') return false
      const type = v.v.get('Type')
      return type?.t === 'name' && type.v === 'Pages' && !v.v.has('Parent')
    })

    const walk = (node: PdfValue | null, depth: number, inherited: Map<string, PdfValue>): void => {
      if (!node || depth > 32) return
      const dict = node.t === 'dict' ? node.v : node.t === 'stream' ? node.dict : null
      if (!dict) return
      const merged = new Map(inherited)
      for (const key of ['Resources', 'MediaBox', 'Rotate']) {
        const own = dict.get(key)
        if (own) merged.set(key, own)
      }
      const type = this.get(dict, 'Type')
      if (type?.t === 'name' && type.v === 'Page') {
        const page = new Map(dict)
        for (const [key, value] of merged) if (!page.has(key)) page.set(key, value)
        out.push(page)
        return
      }
      const kids = this.get(dict, 'Kids')
      if (kids?.t !== 'array') return
      for (const kid of kids.v) walk(this.resolve(kid), depth + 1, merged)
    }

    if (root) walk(root, 0, new Map())
    if (out.length) return out

    // No usable tree: fall back to every page object in the order they appear.
    for (const value of this.objects.values()) {
      if (value.t !== 'dict') continue
      const type = this.get(value.v, 'Type')
      if (type?.t === 'name' && type.v === 'Page') out.push(value.v)
    }
    return out
  }
}

/* --------------------------------------------------------------- fonts */

/**
 * How one font's byte codes turn into characters.
 *
 * `twoByte` is the difference between a simple font — one byte, one glyph —
 * and the Identity-H encoding Word writes, where codes are sixteen bits and
 * splitting them into bytes produces nonsense.
 */
interface FontMap {
  twoByte: boolean
  toUnicode: Map<number, string>
  /** /Differences from a simple font's /Encoding, by character code. */
  differences: Map<number, string>
  /**
   * Glyph advances in thousandths of an em, by character code.
   *
   * Estimating these instead — half an em a character, which is the obvious
   * shortcut — accumulates error across a run and eventually exceeds the width
   * of a space, at which point the reader inserts one. That is where
   * "hallelujah" comes back as "halleluj ah". The widths are in the file; the
   * only way to place text correctly is to read them.
   */
  widths: Map<number, number>
  defaultWidth: number
}

/** The glyph names worth resolving: the ones a run sheet is actually made of. */
const GLYPH_NAMES: Record<string, string> = {
  space: ' ',
  quotesingle: "'",
  quotedbl: '"',
  quoteright: '’',
  quoteleft: '‘',
  quotedblleft: '“',
  quotedblright: '”',
  hyphen: '-',
  endash: '–',
  emdash: '—',
  period: '.',
  comma: ',',
  colon: ':',
  semicolon: ';',
  ampersand: '&',
  bullet: '•',
  slash: '/',
  parenleft: '(',
  parenright: ')'
}

const glyphNameToChar = (name: string): string | null => {
  if (GLYPH_NAMES[name]) return GLYPH_NAMES[name]
  const uni = /^uni([0-9A-Fa-f]{4})$/.exec(name)
  if (uni) return String.fromCharCode(Number.parseInt(uni[1], 16))
  if (name.length === 1) return name
  return null
}

/**
 * Parses a /ToUnicode CMap.
 *
 * Only the two constructs that carry the mapping are read — bfchar for one code
 * at a time and bfrange for a run — because the rest of the CMap grammar says
 * nothing about which character a code is.
 */
const parseToUnicode = (data: Uint8Array): Map<number, string> => {
  const map = new Map<number, string>()
  const lexer = new Lexer(data)
  const pending: PdfValue[] = []

  const utf16 = (bytes: Uint8Array): string => {
    if (bytes.length === 1) return String.fromCharCode(bytes[0])
    let out = ''
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
    return out
  }
  const code = (bytes: Uint8Array): number => {
    let out = 0
    for (const b of bytes) out = (out << 8) | b
    return out
  }

  for (;;) {
    const token = lexer.next(false)
    if (!token) break
    if (token.t !== 'op') {
      pending.push(token)
      if (pending.length > 4000) pending.splice(0, 2000)
      continue
    }
    if (token.v === 'endbfchar') {
      for (let i = pending.length - 2; i >= 0; i -= 2) {
        const src = pending[i]
        const dst = pending[i + 1]
        if (src?.t !== 'str' || dst?.t !== 'str') break
        map.set(code(src.v), utf16(dst.v))
      }
      pending.length = 0
    } else if (token.v === 'endbfrange') {
      for (let i = pending.length - 3; i >= 0; i -= 3) {
        const lo = pending[i]
        const hi = pending[i + 1]
        const dst = pending[i + 2]
        if (lo?.t !== 'str' || hi?.t !== 'str') break
        const from = code(lo.v)
        const to = code(hi.v)
        if (to < from || to - from > 65535) continue
        if (dst?.t === 'str') {
          const base = utf16(dst.v)
          const tail = base.charCodeAt(base.length - 1)
          for (let c = from; c <= to; c += 1) {
            map.set(c, base.slice(0, -1) + String.fromCharCode(tail + (c - from)))
          }
        } else if (dst?.t === 'array') {
          dst.v.forEach((entry, index) => {
            if (entry.t === 'str') map.set(from + index, utf16(entry.v))
          })
        } else break
      }
      pending.length = 0
    } else if (token.v.startsWith('begin')) {
      pending.length = 0
    }
  }
  return map
}

/** The fonts a page's resources name, keyed as the content stream names them. */
const pageFonts = (doc: PdfDocument, page: Map<string, PdfValue>): Map<string, FontMap> => {
  const out = new Map<string, FontMap>()
  const resources = doc.get(page, 'Resources')
  const fonts = resources?.t === 'dict' ? doc.get(resources.v, 'Font') : null
  if (fonts?.t !== 'dict') return out

  for (const [name, ref] of fonts.v) {
    const font = doc.resolve(ref)
    const dict = font?.t === 'dict' ? font.v : null
    if (!dict) continue

    const subtype = doc.get(dict, 'Subtype')
    const twoByte = subtype?.t === 'name' && subtype.v === 'Type0'

    let toUnicode = new Map<number, string>()
    const cmapStream = doc.get(dict, 'ToUnicode')
    if (cmapStream?.t === 'stream') {
      const data = doc.streamData(cmapStream)
      if (data) toUnicode = parseToUnicode(data)
    }

    const differences = new Map<number, string>()
    const encoding = doc.get(dict, 'Encoding')
    const diffs = encoding?.t === 'dict' ? doc.get(encoding.v, 'Differences') : null
    if (diffs?.t === 'array') {
      let next = 0
      for (const entry of diffs.v) {
        const value = doc.resolve(entry)
        if (value?.t === 'num') next = value.v
        else if (value?.t === 'name') {
          const ch = glyphNameToChar(value.v)
          if (ch) differences.set(next, ch)
          next += 1
        }
      }
    }

    const widths = new Map<number, number>()
    let defaultWidth = twoByte ? 1000 : 500
    if (twoByte) {
      const descendants = doc.get(dict, 'DescendantFonts')
      const child = descendants?.t === 'array' ? doc.resolve(descendants.v[0]) : null
      const childDict = child?.t === 'dict' ? child.v : null
      const dw = doc.get(childDict, 'DW')
      if (dw?.t === 'num') defaultWidth = dw.v
      readCidWidths(doc, doc.get(childDict, 'W'), widths)
    } else {
      const first = doc.get(dict, 'FirstChar')
      const list = doc.get(dict, 'Widths')
      if (first?.t === 'num' && list?.t === 'array') {
        list.v.forEach((entry, index) => {
          const value = doc.resolve(entry)
          if (value?.t === 'num') widths.set(first.v + index, value.v)
        })
      }
      const descriptor = doc.get(dict, 'FontDescriptor')
      const missing = descriptor?.t === 'dict' ? doc.get(descriptor.v, 'MissingWidth') : null
      if (missing?.t === 'num') defaultWidth = missing.v
    }

    out.set(name, { twoByte, toUnicode, differences, widths, defaultWidth })
  }
  return out
}

/**
 * The /W array of a CID font: runs of `code [w w w]` and `first last w`.
 *
 * Both forms appear in the same array, told apart by whether the third entry is
 * an array or a number.
 */
const readCidWidths = (doc: PdfDocument, value: PdfValue | null, into: Map<number, number>): void => {
  if (value?.t !== 'array') return
  const items = value.v.map((entry) => doc.resolve(entry))
  let i = 0
  while (i < items.length) {
    const first = items[i]
    if (first?.t !== 'num') {
      i += 1
      continue
    }
    const second = items[i + 1]
    if (second?.t === 'array') {
      second.v.forEach((entry, index) => {
        const width = doc.resolve(entry)
        if (width?.t === 'num') into.set(first.v + index, width.v)
      })
      i += 2
      continue
    }
    const third = items[i + 2]
    if (second?.t === 'num' && third?.t === 'num') {
      // A run of identical widths; capped so a corrupt pair cannot hang this.
      const last = Math.min(second.v, first.v + 65535)
      for (let code = first.v; code <= last; code += 1) into.set(code, third.v)
      i += 3
      continue
    }
    i += 1
  }
}

/* ------------------------------------------------------- content stream */

/** One run of text with where it landed on the page. */
interface Piece {
  x: number
  /** Where the pen finished, so the next run knows whether a space fell between. */
  endX: number
  y: number
  text: string
  /** Width of a space in this run, used to decide where words break. */
  space: number
  /** Rendered type size, which sets how far a baseline may drift and still be one line. */
  size: number
}

const latin1 = (bytes: Uint8Array): string => {
  let out = ''
  for (const b of bytes) out += String.fromCharCode(b)
  return out
}

/**
 * One shown string, decoded to characters and measured in glyph space.
 *
 * The two travel together because they come from the same walk over the codes:
 * a Type0 font consumes two bytes per glyph, and measuring separately would
 * mean deciding that twice.
 */
const decodeShown = (
  bytes: Uint8Array,
  font: FontMap | undefined
): { text: string; width: number; spaces: number } => {
  if (!font) {
    const text = latin1(bytes)
    return { text, width: text.length * 500, spaces: 0 }
  }

  let text = ''
  let width = 0
  let spaces = 0

  if (font.twoByte) {
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1]
      // Without a map there is nothing sane to show: a glyph id is not a
      // character, and printing it as one is how PDFs turn into mojibake.
      text += font.toUnicode.get(code) ?? ''
      width += font.widths.get(code) ?? font.defaultWidth
    }
    return { text, width, spaces }
  }

  for (const b of bytes) {
    const diff = font.differences.get(b)
    text += diff ?? font.toUnicode.get(b) ?? String.fromCharCode(b)
    width += font.widths.get(b) ?? font.defaultWidth
    if (b === 32) spaces += 1
  }
  return { text, width, spaces }
}

const multiply = (a: number[], b: number[]): number[] => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5]
]

/** Runs the text operators of one content stream. */
const runContent = (data: Uint8Array, fonts: Map<string, FontMap>, pieces: Piece[]): void => {
  const lexer = new Lexer(data)
  const stack: PdfValue[] = []

  // Text state, in the same terms the spec uses.
  let tm = [1, 0, 0, 1, 0, 0]
  let tlm = tm.slice()
  let leading = 0
  let fontSize = 12
  let charSpace = 0
  let wordSpace = 0
  let horizontal = 1
  let font: FontMap | undefined
  const graphics: number[][] = []
  let ctm = [1, 0, 0, 1, 0, 0]

  const num = (value: PdfValue | undefined): number => (value?.t === 'num' ? value.v : 0)

  /** Places a shown string and moves the pen by its real width. */
  const emit = (shown: { text: string; width: number; spaces: number }): void => {
    const start = multiply(tm, ctm)
    const scale = Math.hypot(start[0], start[1]) || 1
    // The advance the spec defines: glyph widths, plus the per-character and
    // per-space adjustments, all scaled horizontally.
    const advance =
      ((shown.width / 1000) * fontSize + shown.text.length * charSpace + shown.spaces * wordSpace) * horizontal
    tm = multiply([1, 0, 0, 1, advance, 0], tm)
    if (!shown.text) return
    const end = multiply(tm, ctm)
    pieces.push({
      x: start[4],
      endX: end[4],
      y: start[5],
      text: shown.text,
      space: Math.max(0.5, fontSize * scale * 0.22),
      size: Math.max(1, fontSize * scale)
    })
  }

  const nextLine = (dx: number, dy: number): void => {
    tlm = multiply([1, 0, 0, 1, dx, dy], tlm)
    tm = tlm.slice()
  }

  for (;;) {
    const token = lexer.next(false)
    if (!token) break
    if (token.t !== 'op') {
      stack.push(token)
      if (stack.length > 64) stack.shift()
      continue
    }

    switch (token.v) {
      case 'BT':
        tm = [1, 0, 0, 1, 0, 0]
        tlm = tm.slice()
        break
      case 'q':
        graphics.push(ctm.slice())
        break
      case 'Q':
        ctm = graphics.pop() ?? [1, 0, 0, 1, 0, 0]
        break
      case 'cm':
        ctm = multiply(
          [
            num(stack[stack.length - 6]),
            num(stack[stack.length - 5]),
            num(stack[stack.length - 4]),
            num(stack[stack.length - 3]),
            num(stack[stack.length - 2]),
            num(stack[stack.length - 1])
          ],
          ctm
        )
        break
      case 'Tf': {
        const name = stack[stack.length - 2]
        fontSize = num(stack[stack.length - 1])
        font = name?.t === 'name' ? fonts.get(name.v) : undefined
        break
      }
      case 'TL':
        leading = num(stack[stack.length - 1])
        break
      case 'Tc':
        charSpace = num(stack[stack.length - 1])
        break
      case 'Tw':
        wordSpace = num(stack[stack.length - 1])
        break
      case 'Tz':
        horizontal = num(stack[stack.length - 1]) / 100
        break
      case 'Td':
        nextLine(num(stack[stack.length - 2]), num(stack[stack.length - 1]))
        break
      case 'TD':
        leading = -num(stack[stack.length - 1])
        nextLine(num(stack[stack.length - 2]), num(stack[stack.length - 1]))
        break
      case 'Tm':
        tlm = [
          num(stack[stack.length - 6]),
          num(stack[stack.length - 5]),
          num(stack[stack.length - 4]),
          num(stack[stack.length - 3]),
          num(stack[stack.length - 2]),
          num(stack[stack.length - 1])
        ]
        tm = tlm.slice()
        break
      case 'T*':
        nextLine(0, -leading)
        break
      case 'Tj':
      case "'":
      case '"': {
        if (token.v !== 'Tj') nextLine(0, -leading)
        if (token.v === '"') {
          wordSpace = num(stack[stack.length - 3])
          charSpace = num(stack[stack.length - 2])
        }
        const str = stack[stack.length - 1]
        if (str?.t === 'str') emit(decodeShown(str.v, font))
        break
      }
      case 'TJ': {
        const arr = stack[stack.length - 1]
        if (arr?.t !== 'array') break
        for (const entry of arr.v) {
          if (entry.t === 'str') emit(decodeShown(entry.v, font))
          else if (entry.t === 'num') {
            // A positive number moves the pen back — kerning, mostly. Only the
            // gap itself decides whether a space belongs there, and that is
            // settled once in piecesToText from the real pen positions rather
            // than guessed at here.
            const shift = (-entry.v / 1000) * fontSize * horizontal
            tm = multiply([1, 0, 0, 1, shift, 0], tm)
          }
        }
        break
      }
      default:
        break
    }
    stack.length = 0
  }
}

/**
 * Runs sharing a baseline, as cells.
 *
 * A gap of one space is a word break; a gap several spaces wide is a column.
 * Keeping the distinction is what lets a run sheet be read as a table — the
 * item, the person leading it and their back-up are three cells that a joined
 * line turns into one indivisible sentence.
 */
const lineCells = (line: Piece[]): string[] => {
  const ordered = line.slice().sort((a, b) => a.x - b.x)
  const cells: string[] = []
  let text = ''
  let cursor = -Infinity
  for (const piece of ordered) {
    const gap = piece.x - cursor
    if (text && gap > piece.space * 3.5) {
      cells.push(text.replace(/\s+/g, ' ').trim())
      text = ''
    } else if (text && gap > piece.space * 0.6 && !/\s$/.test(text)) text += ' '
    text += piece.text
    cursor = Math.max(cursor, piece.endX)
  }
  if (text.trim()) cells.push(text.replace(/\s+/g, ' ').trim())
  return cells.filter(Boolean)
}

/** Groups runs into baselines, top to bottom. */
const toLines = (pieces: Piece[]): Piece[][] => {
  if (!pieces.length) return []
  const sorted = pieces.slice().sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Piece[][] = []
  let current: Piece[] = [sorted[0]]
  for (let i = 1; i < sorted.length; i += 1) {
    const piece = sorted[i]
    /*
     * Baselines drift within one line and it is still one line.
     *
     * The tolerance is a fraction of the type size because that is what sets
     * the scale of both effects: a superscript sits about a third of its size
     * above the baseline it belongs to, while a genuine new line is a whole
     * size away. Under half, "1" and "st" stay together and "1st Service" does
     * not arrive as two rows.
     */
    const size = Math.max(piece.size, ...current.map((p) => p.size))
    if (Math.abs(piece.y - current[0].y) <= size * 0.45) current.push(piece)
    else {
      lines.push(current)
      current = [piece]
    }
  }
  lines.push(current)
  return lines
}

/**
 * The x of a gutter running the height of the page, if there is one.
 *
 * A choir sheet is typeset in two columns, and reading it by baseline splices
 * the two together: the second line of a song ends up next to a line from a
 * different song entirely. A real gutter is a vertical band that no text ever
 * crosses, which is exactly what this looks for — and finding none is the
 * ordinary case, so the caller falls back to reading straight across.
 */
const findGutter = (pieces: Piece[], lines: Piece[][]): number | null => {
  if (lines.length < 8) return null
  const left = Math.min(...pieces.map((p) => p.x))
  const right = Math.max(...pieces.map((p) => p.endX))
  const span = right - left
  if (span <= 0) return null

  // Occupancy in fiftieths of the width; a gutter shows up as empty columns.
  const BINS = 50
  const occupied = new Array<number>(BINS).fill(0)
  for (const piece of pieces) {
    const from = Math.max(0, Math.floor(((piece.x - left) / span) * BINS))
    const to = Math.min(BINS - 1, Math.ceil(((piece.endX - left) / span) * BINS))
    for (let i = from; i <= to; i += 1) occupied[i] += 1
  }

  let best: { at: number; width: number } | null = null
  let run = 0
  for (let i = 0; i < BINS; i += 1) {
    if (occupied[i] === 0) {
      run += 1
      continue
    }
    if (run > 0) {
      const start = i - run
      // Only a gutter near the middle: margins are empty too, and the space
      // around a centred heading is not a column break.
      if (start > BINS * 0.25 && i < BINS * 0.75 && (!best || run > best.width)) {
        best = { at: start + run / 2, width: run }
      }
    }
    run = 0
  }
  if (!best || best.width < 2) return null

  const at = left + (best.at / BINS) * span
  // Both sides have to carry real text, or this is one column with a ragged
  // right edge rather than two columns.
  const leftLines = lines.filter((line) => line.some((p) => p.endX <= at)).length
  const rightLines = lines.filter((line) => line.some((p) => p.x >= at)).length
  if (leftLines < 4 || rightLines < 4) return null
  return at
}

/**
 * Turns positioned runs back into lines.
 *
 * Runs are grouped by baseline and then read left to right, which is what makes
 * a table come out row by row instead of column by column. Where the page is
 * genuinely in two columns, each is read to the bottom before the next begins.
 */
const piecesToRows = (pieces: Piece[]): string[][] => {
  if (!pieces.length) return []
  const lines = toLines(pieces)
  const gutter = findGutter(pieces, lines)

  if (gutter === null) return lines.map(lineCells).filter((cells) => cells.length > 0)

  const side = (want: 'left' | 'right'): string[][] =>
    toLines(pieces.filter((p) => (want === 'left' ? p.x < gutter : p.x >= gutter)))
      .map(lineCells)
      .filter((cells) => cells.length > 0)

  return [...side('left'), ...side('right')]
}

/* ---------------------------------------------------------------- api */

export interface PdfText {
  /** One entry per page, in reading order. */
  pages: string[]
  /**
   * Every line as its cells, page by page.
   *
   * A run sheet is a table, and the columns are the only thing that says where
   * the item's name stops and the person leading it starts. `text` joins them
   * back up for readers that just want prose.
   */
  rows: string[][][]
  text: string
}

/**
 * The readable text of a PDF.
 *
 * Returns empty pages rather than throwing when a page is a scan: a caller that
 * wanted text has to be told there is none, and there is nothing exceptional
 * about a photograph of a run sheet.
 */
export const pdfText = (bytes: Uint8Array): PdfText => {
  const doc = new PdfDocument(bytes)
  const rows: string[][][] = []

  for (const page of doc.pages()) {
    const fonts = pageFonts(doc, page)
    const contents = doc.get(page, 'Contents')
    const streams = contents?.t === 'array' ? contents.v.map((c) => doc.resolve(c)) : [contents]
    const pieces: Piece[] = []
    for (const stream of streams) {
      if (stream?.t !== 'stream') continue
      const data = doc.streamData(stream)
      if (!data) continue
      try {
        runContent(data, fonts, pieces)
      } catch {
        // One malformed stream must not cost the other pages.
      }
    }
    rows.push(piecesToRows(pieces))
  }

  const pages = rows.map((page) => page.map((cells) => cells.join(' ')).join('\n'))
  return { pages, rows, text: pages.filter(Boolean).join('\n\n') }
}

/** True when the bytes begin with a PDF header. */
export const looksLikePdf = (bytes: Uint8Array): boolean => matchAt(bytes, 0, '%PDF-')
