/**
 * Text to the word pieces a BERT-family model reads (uncased WordPiece, as
 * Hugging Face's BertNormalizer, BertPreTokenizer and WordPiece models have
 * it): control characters dropped, accents stripped, lower case, split at
 * spaces and punctuation, and each word cut into the longest pieces the
 * vocabulary knows, "##" marking a piece that carries a word on. Checked
 * against the Python tokenizers on 1,036 slide and sermon texts (no difference).
 */

export interface Vocabulary {
  ids: Map<string, number>
  unk: number
  cls: number
  sep: number
}

/** A model's vocabulary, from its tokenizer.json. */
export const vocabularyOf = (tokenizer: { model: { vocab: Record<string, number> } }): Vocabulary => {
  const ids = new Map(Object.entries(tokenizer.model.vocab))
  return { ids, unk: ids.get('[UNK]') ?? 100, cls: ids.get('[CLS]') ?? 101, sep: ids.get('[SEP]') ?? 102 }
}

const isPunctuation = (cp: number): boolean =>
  (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /\p{P}/u.test(String.fromCodePoint(cp))

const isCjk = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) ||
  (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f)

const normalized = (text: string): string => {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || /\p{Zs}/u.test(ch)) out += ' '
    else if (cp === 0 || cp === 0xfffd || /\p{C}/u.test(ch)) continue
    else if (isCjk(cp)) out += ` ${ch} `
    else out += ch
  }
  return out.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase()
}

const words = (text: string): string[] => {
  const out: string[] = []
  let word = ''
  for (const ch of text) {
    if (ch === ' ') {
      if (word) out.push(word)
      word = ''
    } else if (isPunctuation(ch.codePointAt(0)!)) {
      if (word) out.push(word)
      out.push(ch)
      word = ''
    } else word += ch
  }
  if (word) out.push(word)
  return out
}

const pieces = (word: string, vocab: Vocabulary): number[] => {
  const chars = [...word]
  if (chars.length > 100) return [vocab.unk]
  const out: number[] = []
  let start = 0
  while (start < chars.length) {
    let end = chars.length
    let found: number | undefined
    while (start < end) {
      found = vocab.ids.get((start > 0 ? '##' : '') + chars.slice(start, end).join(''))
      if (found !== undefined) break
      end -= 1
    }
    if (found === undefined) return [vocab.unk]
    out.push(found)
    start = end
  }
  return out
}

/** The word pieces of `text`, without the [CLS] and [SEP] a model adds around them. */
export const wordPieces = (text: string, vocab: Vocabulary): number[] => words(normalized(text)).flatMap((w) => pieces(w, vocab))
