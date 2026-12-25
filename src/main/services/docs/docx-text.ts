/**
 * Reading the text out of a Word document.
 *
 * A .docx is a zip of XML, so this is a short job compared with a PDF: unzip
 * `word/document.xml` and walk the paragraphs. What matters is preserving the
 * empty ones. A song sheet is separated by blank lines, and a reader that
 * discards them turns nine songs into one.
 */
import { tr } from '../../../shared/i18n'
import { unzipSync } from 'fflate'
import { findAll, parseXml, type XmlNode } from '../importers'

/** The text of one paragraph, with its line breaks kept. */
const runText = (node: XmlNode): string => {
  let out = ''
  const walk = (current: XmlNode): void => {
    for (const child of current.children) {
      if (child.name === 'w:t') out += child.text
      else if (child.name === 'w:tab') out += '\t'
      // A soft line break inside a paragraph is a line, exactly like a new
      // paragraph — choir sheets use both interchangeably.
      else if (child.name === 'w:br' || child.name === 'w:cr') out += '\n'
      // Deleted text lives in w:delText and must not come back.
      else if (child.name !== 'w:delText') walk(child)
    }
  }
  walk(node)
  return out
}

export interface DocxText {
  /** One entry per paragraph, blank ones included. */
  paragraphs: string[]
  text: string
}

/**
 * The text of a .docx, paragraph by paragraph.
 *
 * Throws when the archive has no document part, because that is not a Word file
 * and a caller passing one has been misled about what it holds.
 */
export const docxText = (bytes: Uint8Array): DocxText => {
  const entries = unzipSync(bytes)
  const part = entries['word/document.xml']
  if (!part) throw new Error(tr('That file is not a Word document.'))

  const root = parseXml(Buffer.from(part).toString('utf8'))
  const paragraphs: string[] = []
  for (const p of findAll(root, 'w:p')) {
    for (const line of runText(p).split('\n')) paragraphs.push(line.replace(/\s+$/, ''))
  }

  return { paragraphs, text: paragraphs.join('\n') }
}

/** True when the bytes are a zip whose first entry names a Word part. */
export const looksLikeDocx = (bytes: Uint8Array): boolean =>
  bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
