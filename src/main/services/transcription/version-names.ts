/**
 * What the Bible versions a church has are called out loud.
 *
 * Two listeners read a version's name: the preacher reading from one
 * (version-named.ts) and the desk being asked for one (requests/grammar.ts).
 * Both have their own rules for English. In a service in any other language
 * they share the one here: "en la Reina-Valera", "개역한글에서는", "in der
 * Elberfelder", the words round the name being each language's own
 * (asked-words.ts `versions`).
 */
import { folded, isCommonWord, isUnspaced, unspaced } from '@shared/words'
import { namedLanguage } from '../bible/names'
import { heardLanguage } from '../bible/spoken'
import { versionWords } from './asked'

/** The spoken forms of one translation: "kjv", "k j v", "king james". */
export const spokenForms = (id: string, name: string): string[] => {
  const lower = id.toLowerCase()
  const forms = new Set<string>([lower, name.toLowerCase()])
  forms.add(lower.split('').join(' '))
  const said: Record<string, string> = { k: 'kay', j: 'jay', v: 'vee', w: 'double u' }
  forms.add(
    lower
      .split('')
      .map((c) => said[c] ?? c)
      .join(' ')
  )
  const trimmed = name.toLowerCase().replace(/\s+(version|bible|translation|testament)$/i, '').trim()
  if (trimmed) {
    forms.add(trimmed)
    forms.add(trimmed.replace(/'s\b/g, ''))
  }
  return [...forms].filter(Boolean)
}

/** A text as these names are looked for in it: its letters and digits, no accents, one space between words. */
export const asNamed = (text: string): string =>
  folded(unspaced(text))
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()

/**
 * The versions whose names are said some other way than their files have them,
 * as patterns over `asNamed` text, `~` any ending. Luther is a man as well as a
 * Bible, and the Vietnamese Bible's name is "the Bible", so those take more
 * than the name.
 */
const SAID: Record<string, string> = {
  RV1909: 'reina (?:y )?valera',
  RV1865: 'reina (?:y )?valera',
  LSG: '(?:louis )?segond',
  LUT1912: 'luther ?(?:bibel|ubersetzung|1912)',
  SVV: 'staten ?(?:vertaling|bijbel)',
  UBG: '(?:uwspolczesnion~ )?bibli~ gdansk~',
  SYNOD: 'синодальн~(?: перевод~)?',
  KRV: '개역 ?(?:한글|성경)',
  CUVS: '和合本',
  CUVT: '和合本',
  KOUGO: '口語訳',
  BUNGO: '文語訳',
  VI1934: '(?:ban )?truyen thong|(?:ban )?(?:dich )?1934',
  ADB1905: '(?:ang )?dating biblia',
  NEN: 'toleo (?:la )?neno'
}

/** Names a Bible goes by whatever its version: one called only this is not told by it. */
const ANY_BIBLE = new Set(
  folded(
    'the holy bible version translation la santa sagrada biblia bíblia escritura escrituras bibel heilige schrift bibbia sacra bijbel de het die der das święta pismo święte sfânta scriptura библия святая писание священное 성경 성서 圣经 圣经全书 聖書 kinh thánh alkitab kitab suci injil ang banal na maandiko matakatifu takatifu biblia'
  ).split(' ')
)
const ARTICLE = /^(?:the|la|le|el|il|a|o|die|der|das|de|het|ang) (?=.)/

/** Polish and Russian change the end of a name as it is used: "w Biblii Tysiąclecia". */
const INFLECTED = new Set(['pl', 'ru'])
const anyEnding = (form: string): string => form.replace(/\p{L}{5,}/gu, (word) => `${word.slice(0, -2)}\\p{L}{0,4}`)

const formsOf = (t: { id: string; name: string }): string[] => {
  const inflected = INFLECTED.has(namedLanguage(heardLanguage()) ?? '')
  const own = SAID[t.id.toUpperCase()]
  const name = asNamed(t.name.replace(/[(（][^)）]*[)）]/g, ' '))
  const forms = new Set<string>()
  for (const form of [name, name.replace(/ \d{4}$/, ''), name.replace(ARTICLE, ''), ...spokenForms(t.id, t.name).map(asNamed)]) {
    const words = form.split(' ')
    if (form.replace(/ /g, '').length < (isUnspaced(form) ? 2 : 3) || words.every((w) => ANY_BIBLE.has(w) || isCommonWord(w))) continue
    // The man, and the Bible.
    if (own && t.id.toUpperCase() === 'LUT1912' && form === 'luther') continue
    forms.add(inflected ? anyEnding(form) : form)
  }
  if (own) forms.add(folded(own).replace(/~/g, '\\p{L}*'))
  return [...forms]
}

const readers = new Map<string, Array<{ id: string; find: RegExp }>>()

/** Each installed version with where its name is read, in the service's language; null in English. */
const readersFor = (installed: ReadonlyArray<{ id: string; name: string }>): Array<{ id: string; find: RegExp }> | null => {
  const words = versionWords()
  if (!words) return null
  const key = `${words.before}\n${words.after}\n${installed.map((t) => `${t.id}\t${t.name}`).join('\n')}`
  let found = readers.get(key)
  if (!found) {
    const [before, after] = [asPattern(words.before), asPattern(words.after)]
    found = installed.flatMap((t) => {
      const forms = formsOf(t)
      if (!forms.length) return []
      const name = `(?<name>${forms.sort((a, b) => b.length - a.length).join('|')})`
      // Chinese, Japanese and Korean write what comes before and after a name onto it.
      const joined = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}]/u.test(words.after)
      const front = joined ? '' : '(?<![\\p{L}\\p{N}])'
      const back = joined ? '' : '(?![\\p{L}\\p{N}])'
      const gap = joined ? ' ?' : ' '
      const ways = [...(before ? [`${front}(?:${before})${gap}${name}${back}`] : []), `${front}${name}${gap}(?:${after})${back}`]
      return ways.map((way) => ({ id: t.id, find: new RegExp(way, 'gdu') }))
    })
    if (readers.size > 8) readers.clear()
    readers.set(key, found)
  }
  return found
}

const asPattern = (written: string): string => folded(written).replace(/[’'`]/g, '')

/**
 * The installed version named in `text`, `asNamed`, with the name ending after
 * `freshFrom`; undefined in English, which has its own rules. The last one
 * named, of two ending together the longer, and of two versions by one name
 * the one in use.
 */
export const versionNamedIn = (
  text: string,
  freshFrom: number,
  installed: ReadonlyArray<{ id: string; name: string }>,
  inUse = ''
): { id: string; said: string } | null | undefined => {
  const readers = readersFor(installed)
  if (!readers) return undefined
  let best: { id: string; said: string; end: number; length: number } | null = null
  for (const { id, find } of readers) {
    for (const m of text.matchAll(find)) {
      const [from, to] = m.indices!.groups!.name!
      if (m.index! + m[0].length <= freshFrom) continue
      const length = to - from
      const ahead = !best || to > best.end || (to === best.end && (length > best.length || (length === best.length && id.toLowerCase() === inUse.toLowerCase())))
      if (ahead) best = { id, said: m[0].trim(), end: to, length }
    }
  }
  return best && { id: best.id, said: best.said }
}

/** Whether a sentence is a version's name, read from, and nothing else: "En la Reina-Valera, por favor." */
export const onlyNamesVersion = (sentence: string, installed: ReadonlyArray<{ id: string; name: string }>): boolean => {
  const text = asNamed(sentence).replace(/(?: (?:please|now))+$/, '')
  return versionNamedIn(text, 0, installed)?.said === text
}
