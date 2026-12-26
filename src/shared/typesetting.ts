/**
 * How a text is set, by how its language is written: where its lines may
 * break, which of the computer's fonts it takes, where its words end. In most
 * languages words stand between spaces and there is nothing to say; Chinese
 * and Japanese have none, and Korean asks for its words whole.
 */

const HANGUL = /\p{Script=Hangul}/gu
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu
const HAN = /\p{Script=Han}/gu
/** Letters the bundled fonts have none of. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** Written with nothing between its words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
/** Of these, the ones a line may break between any two characters of. */
const BY_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

const count = (text: string, letters: RegExp): number => text.match(letters)?.length ?? 0

/**
 * The language a text shows by its letters: Japanese by its kana, Korean by
 * its own. Undefined for any other, which is set as the app's language is.
 *
 * Chinese and Japanese share characters, and without being told a browser
 * sets them in the font of the computer's language: a Japanese slide in an
 * app in English had its kanji in a Chinese font, heavier than its kana.
 */
export const textLanguage = (text: string): 'ja' | 'ko' | undefined => {
  if (!CJK.test(text)) return undefined
  const kana = count(text, KANA)
  const han = count(text, HAN)
  if (count(text, HANGUL) > kana + han) return 'ko'
  return kana * 5 > han ? 'ja' : undefined
}

/**
 * Where its lines may break, as CSS. By itself a browser breaks Korean
 * between any two letters, though it has spaces and is set with its words
 * whole, and Japanese between any two characters, in the middle of a word:
 * by phrase, it reads as it is spoken. Anything else as usual.
 */
export const wordBreak = (text: string): 'keep-all' | 'auto-phrase' | 'normal' => {
  const language = textLanguage(text)
  return language === 'ko' ? 'keep-all' : language === 'ja' ? 'auto-phrase' : 'normal'
}

/**
 * Whether a text is set at the heaviest its font comes in, whatever weight
 * is asked for. Anton is one weight, called regular and heavier than most
 * bolds: the Chinese, Japanese and Korean it has none of came from the
 * computer's own fonts at their regular, thin beside it.
 */
export const setHeavy = (text: string, family: string): boolean => /^\s*anton\s*$/i.test(family) && CJK.test(text)

/** The letters of a word as they are read, an accent or a vowel sign with the letter it is on. */
export const graphemes = (word: string): string[] => {
  if (typeof Intl.Segmenter !== 'function') return Array.from(word)
  return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word), (s) => s.segment)
}

/** What goes with the word after it: an opening bracket or quotation mark. */
const OPENS = /^[\p{Ps}\p{Pi}]+$/u
/** What goes with the word before it: a stop, a closing mark, a sign that repeats a character, and in Japanese a particle or an ending of one kana. */
const STAYS = /^(?:[^\p{L}\p{M}\p{N}]|[々ゝゞヽヾ])+$/u
const ENDING = /^\p{Script=Hiragana}$/u

let cutter: Intl.Segmenter | null = null

/**
 * A stretch without spaces, cut where a line of it may break. One word in most
 * languages; in Chinese and Japanese its words, or (`letters`) its characters,
 * each with the stop after it. Nothing is lost: joined, they are the stretch.
 */
export const lineUnits = (run: string, letters = false): string[] => {
  if (!UNSPACED.test(run) || typeof Intl.Segmenter !== 'function') return [run]
  cutter ??= new Intl.Segmenter(undefined, { granularity: 'word' })
  const out: string[] = []
  let opening = ''
  for (const { segment } of cutter.segment(run)) {
    for (const unit of letters && BY_CHARACTER.test(segment) ? graphemes(segment) : [segment]) {
      if (OPENS.test(unit)) opening += unit
      else if (!opening && out.length > 0 && (STAYS.test(unit) || (!letters && ENDING.test(unit)))) out[out.length - 1] += unit
      else {
        out.push(opening + unit)
        opening = ''
      }
    }
  }
  if (opening) out.push((out.pop() ?? '') + opening)
  return out
}
