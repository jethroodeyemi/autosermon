/**
 * What the room asks the desk for, in any language, in the English the rules
 * read (requests/grammar.ts, voice.ts, director/deck.ts).
 *
 * "¿Podemos tener Romanos 8, por favor?" becomes "can we have Romans 8,
 * please", "다음 슬라이드로 넘겨 주세요" becomes "can we have the next slide". The
 * rules were measured on real services and are kept as they are; only what
 * they are given changes, so what makes a request in English makes one in
 * every language: a desk addressed, a screen named, no prayer, nobody quoted.
 *
 * For the rules alone. A quotation is told by its own words, which this
 * replaces, so the detector never sees it. English comes back as it is.
 */
import { simplified } from '@shared/chinese'
import { isUnspaced, plainStops, spaced } from '@shared/words'
import { BOOKS } from '../bible/books'
import { heardInEnglish, heardLanguage, numbersSaid, plain, toned, TONES } from '../bible/spoken'
import { namedLanguage } from '../bible/names'
import { ASKED, ENGLISH, type Asked, type Phrase } from './asked-words'

/** In the order they are looked for: the longer phrase before the one inside it, a target before what asks for it. */
const ORDER: Phrase[] = [
  'choir', 'singLast', 'sing', 'inJesusName', 'wePray', 'backToSlide', 'oneBack', 'firstSlide', 'clearScreen', 'bringBack', 'keepUp', 'takeDown', 'wrongVerse',
  'slideN', 'nthPoint', 'pointN', 'nextPoint', 'toNext', 'firstVerse', 'lastVerse', 'thatVerse', 'said', 'says', 'media',
  'read', 'startFrom', 'goTo', 'ask', 'show', 'askEnd', 'please', 'father', 'holySpirit', 'lord', 'god', 'jesus'
]

/** Each phrase stands as one private character until every other has been looked for, so none is read inside another. */
const MARK = 0xe100
const markOf = (phrase: Phrase): string => String.fromCharCode(MARK + ORDER.indexOf(phrase))
const marksOf = (...phrases: Phrase[]): string => phrases.map(markOf).join('')
const MARKED = new RegExp(`([${String.fromCharCode(MARK)}-${String.fromCharCode(MARK + ORDER.length - 1)}])(\\d*)`, 'g')

/** Stands for the name of a song, which is left as it was said. */
const TITLE = '\ue1ff'

const FIRST_TO_TENTH = 'first second third fourth fifth sixth seventh eighth ninth tenth'.split(' ')

/** Something that can be shown, in a text whose references are English already. */
const TARGET = `(?:(?:next|previous|verse|chapter|slide|[${marksOf('firstSlide', 'slideN', 'nextPoint', 'firstVerse', 'lastVerse', 'thatVerse')}])|(?:${BOOKS.map((b) => b.name.toLowerCase()).join('|')})\\s+(?:chapter\\s+)?\\d)`
const WORD = '[^\\s.,;:!?]+'
/** To the end of the sentence. */
const REST = '[^.?!;]'

/** Korean writes a particle onto the end of a word; its verbs and particles may follow anything, its nouns only a space. */
const KOREAN_NOUNS = new Set<Phrase>(['firstSlide', 'slideN', 'nthPoint', 'pointN', 'nextPoint', 'firstVerse', 'lastVerse', 'thatVerse', 'media', 'choir', 'father', 'holySpirit', 'lord', 'god', 'jesus'])
/** Said to God at the start or the end of a sentence. Anywhere else it is what the sermon is about. */
const VOCATIVES = new Set<Phrase>(['father', 'holySpirit', 'lord', 'god', 'jesus'])

interface Reader {
  fold: (text: string) => string
  steps: Array<{ phrase: Phrase; find: RegExp; counts: boolean }>
  number: RegExp
  numbers: Map<string, number>
  ordinals: RegExp[]
  /** The choir asked for a song, its name after the verb and, where the verb comes last, before it. */
  songs: RegExp[]
  /** Whether a phrase has its own "please" in it. */
  polite: (said: string) => boolean
}

const keyOf = (said: string): string => said.replace(/[\s.-]+/g, ' ').trim()
const longestFirst = (words: Iterable<string>): string => [...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+')).join('|')

const readerOf = (language: string, words: Asked, fold: (text: string) => string): Reader => {
  const joined = language === 'zh' || language === 'ja' || language === 'ko'
  const verbLast = language === 'ja' || language === 'ko'
  const gap = joined ? '\\s*' : '\\s+'
  const numbers = new Map(numbersSaid(language, 20).map(([said, n]) => [keyOf(fold(said)), n]))
  const number = `(?:\\d{1,3}(?!\\d)|${longestFirst(numbers.keys()) || '(?!)'})`
  const ordinals = words.ordinals.map((forms) => fold(forms))
  /** A pattern as it is written in asked-words.ts, as a regular expression's source. */
  const source = (written: string): string =>
    fold(written)
      .replace(/ /g, gap)
      .replace(/\{n\}/g, number)
      .replace(/\{o\}/g, `(?:${ordinals.join('|').replace(/ /g, gap) || '(?!)'})`)
      .replace(/\{t\}/g, TARGET)
      .replace(/\{w\}/g, WORD)
  const front = joined ? '' : '(?<![\\p{L}\\p{N}])'
  const back = joined ? '' : '(?![\\p{L}\\p{N}])'
  const near = (count: number): string => `(?=${joined ? '\\s*' : `(?:\\s+${WORD}){0,${count}}\\s*`}${TARGET})`
  const choir = markOf('choir')
  const steps: Reader['steps'] = []
  const songs: RegExp[] = []
  const please = `${front}(?:${source(words.please)})${back}`
  for (const phrase of ORDER) {
    const written = words[phrase]
    if (!written) continue
    const before = language === 'ko' && KOREAN_NOUNS.has(phrase) ? '(?<!\\p{L})' : front
    let find = `${before}(?:${source(written)})${back}`
    if (phrase === 'singLast') {
      songs.push(new RegExp(`${choir}\\s*(?:(?:이|가|께서|는|은)(?=\\s)|が|は|に)?\\s*(${REST}{2,80}?)\\s*${find}`, 'gu'))
      continue
    }
    if (phrase === 'sing') {
      const title = `\\s*(${REST}{2,80}?)(?=\\s*(?:${please}\\s*)?(?:[.?!;]|$))`
      songs.push(new RegExp(`${choir}(?:${REST}{0,40}?)${find}${title}`, 'gu'), new RegExp(`${find}(?:${REST}{0,30}?)${choir}${title}`, 'gu'))
      continue
    }
    // Asked of whatever is named after it. In Korean and Japanese the verb follows what it is about, and says it asks by itself.
    if (!verbLast && (phrase === 'show' || ((phrase === 'read' || phrase === 'startFrom') && language !== 'zh'))) find += near(3)
    else if (!verbLast && phrase === 'goTo') find += near(1)
    else if (phrase === 'says') find = `(?<=verse \\d{1,3}\\s*[,:]?\\s*)(?:${source(written)})${back}`
    // The verb a German or Dutch question ends in is part of the asking.
    else if (phrase === 'askEnd') find = `(?<=[${marksOf('ask', 'show', 'goTo', 'read', 'startFrom')}]${REST}{0,90}?)${find}(?=\\s*(?:[.?!;,]|$|${please}))`
    else if (VOCATIVES.has(phrase)) find = `(?:(?<=(?:^|[.?!;,])\\s*)${find}|${find}(?=\\s*(?:[.?!;,]|$)))`
    steps.push({ phrase, find: new RegExp(find, 'gu'), counts: /\{[no]\}/.test(written) && ENGLISH[phrase].includes('$') })
  }
  const asks = new RegExp(please, 'u')
  return {
    fold,
    steps,
    number: new RegExp(number, 'gu'),
    numbers,
    ordinals: ordinals.map((forms) => new RegExp(`(?:${forms.replace(/ /g, gap)})`, 'u')),
    songs,
    // Tagalog asks with the front of the verb: "pakibalik".
    polite: (said) => asks.test(said) || (language === 'tl' && /paki|\bpo\b/.test(said))
  }
}

const readers = new Map<string, Reader | null>()
const readerFor = (language: string, text: string): Reader | null => {
  const base = language === 'zh-hant' ? 'zh' : language
  // Vietnamese typed without its accents is read without them, as its references are.
  const tones = base === 'vi' && TONES.test(text)
  const name = tones ? 'vi, toned' : base
  if (!readers.has(name)) {
    const words = ASKED[base]
    readers.set(name, words ? readerOf(base, words, tones ? toned : base === 'zh' ? (s) => simplified(plain(s)) : plain) : null)
  }
  return readers.get(name) ?? null
}

/** The number in a phrase that names one: "diapositiva cinco", 第三点, "zweiter Punkt". */
const numberIn = (r: Reader, said: string): number | null => {
  const nth = r.ordinals.findIndex((forms) => forms.test(said))
  if (nth >= 0) return nth + 1
  let found: number | null = null
  for (const [hit] of said.matchAll(r.number)) found = /^\d/.test(hit) ? Number(hit) : (r.numbers.get(keyOf(hit)) ?? found)
  return found
}

const ASK = '(can we have|go to|let us read|start from)'
/** Put the way round English says it. */
const TURNED: Array<[RegExp, string]> = [
  // "next slide can we have": the verb comes last in Korean and Japanese.
  [new RegExp(`\\b((?:next|previous|first|last) (?:verse|slide|chapter)|that scripture|slide \\d+)\\s+${ASK}\\b`, 'g'), '$2 $1'],
  // Not a reference's own verse, which stays with its chapter.
  [new RegExp(`(?<=(?:^|[.?!;,])\\s*)(verse \\d+(?: to \\d+)?)\\s+${ASK}\\b`, 'g'), '$2 $1'],
  [/\b(can we have|go to|let us read|start from|back to) (?=(?:next|first|last) (?:verse|slide|chapter)\b)/g, '$1 the '],
  [/\bplease\s+bring it back\b/g, 'bring it back please']
]

/** `text`, whose references are in English, with what it asks for in English too. */
export const phrasesInEnglish = (text: string, language: string | undefined): string => {
  const named = namedLanguage(language)
  const r = named && text ? readerFor(named, text) : null
  if (!r) return text
  let raw = plainStops(text.replace(/[¿¡]/g, ''))
  const titles: string[] = []
  let said = r.fold(raw)
  const put = (find: RegExp, as: (hit: RegExpMatchArray) => string): void => {
    let out = ''
    let from = 0
    for (const hit of said.matchAll(find)) {
      out += raw.slice(from, hit.index) + as(hit)
      from = hit.index! + hit[0].length
    }
    if (!from) return
    raw = out + raw.slice(from)
    said = r.fold(raw)
  }
  for (const { phrase, find, counts } of r.steps) {
    put(find, (hit) => {
      if (phrase === 'askEnd') return ' '
      if (phrase === 'bringBack' && r.polite(hit[0])) return ` ${markOf(phrase)} ${markOf('please')} `
      if (!counts) return ` ${markOf(phrase)} `
      const n = numberIn(r, hit[0])
      return n === null ? hit[0] : ` ${markOf(phrase)}${n} `
    })
    // "Kann der Chor Großer Gott singen": the song's name goes after the verb, where the rule looks for it.
    if (phrase === 'choir' && raw.includes(markOf('choir'))) {
      for (const song of r.songs) {
        const at = raw
        put(song, (hit) => {
          const from = hit.index! + hit[0].lastIndexOf(hit[1]!)
          titles.push(at.slice(from, from + hit[1]!.length))
          return ` ${markOf('choir')} ${markOf('sing')} ${TITLE}${titles.length - 1} `
        })
      }
    }
  }
  let out = raw.replace(MARKED, (_, mark: string, n: string) => {
    const phrase = ORDER[mark.charCodeAt(0) - MARK]!
    if (phrase === 'nthPoint') return Number(n) <= 10 ? `my ${FIRST_TO_TENTH[Number(n) - 1]} point` : `point ${n}`
    return ENGLISH[phrase].replace('$', n)
  })
  out = out.replace(new RegExp(`${TITLE}(\\d+)`, 'g'), (_, n: string) => titles[Number(n)]!)
  out = out.replace(/\s+/g, ' ').replace(/ (?=[.?!;,])/g, '').trim()
  for (const [find, as] of TURNED) out = out.replace(find, as)
  return isUnspaced(out) ? spaced(out) : out
}

const lately = new Map<string, string>()
/** What was heard in the service, with its references and what it asks for in English. The same words are asked for several times over. */
export const asAsked = (text: string): string => {
  const language = heardLanguage()
  if (!namedLanguage(language)) return text
  const key = `${language}:${text}`
  let asked = lately.get(key)
  if (asked === undefined) {
    asked = phrasesInEnglish(heardInEnglish(text), language)
    if (lately.size >= 12) lately.delete(lately.keys().next().value!)
    lately.set(key, asked)
  }
  return asked
}

/** What stands before a Bible version's name where it is read from, and after it, in the service's language: patterns over folded text. */
export const versionWords = (): Asked['versions'] | null => {
  const named = namedLanguage(heardLanguage())
  return named ? (ASKED[named === 'zh-hant' ? 'zh' : named]?.versions ?? null) : null
}
