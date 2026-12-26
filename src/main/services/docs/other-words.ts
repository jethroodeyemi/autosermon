/**
 * What an order of service and a song sheet say in other languages, besides
 * the names of the parts (shared/service-names.ts): clock times, dates, which
 * service of the day it is, the theme.
 *
 * English is read where it always was, in service-plan.ts and songbook.ts,
 * and what is here is only asked about what those do not know.
 */
import { APP_LANGUAGES, appLanguage } from '../../../shared/i18n'
import { folded } from '../../../shared/words'

/* ---------------------------------------------------------------- times */

const PM_BEFORE = /(?:오후|下午|晚上|午後|夜)\s*$/
const AM_BEFORE = /(?:오전|上午|早上|午前|朝)\s*$/

/**
 * A clock time: "8:20", "8.20 AM", "10h30", "10h", "10 Uhr", "오전 10시 30분",
 * "下午2点". The hour alone counts only with the word for it.
 */
const CLOCK =
  /(\d{1,2})\s*(?:[:.：]\s*(\d{2})|(?:h|g|uhr|giờ|시|時|时|點|点)\s*(\d{2})(?!\d)(?:\s*[분分])?|(?:h(?![\p{L}])|uhr(?![\p{L}])|giờ|시(?!간)|時(?!間|间)|时|點|点))(?:\s*(a\.?\s?m(?![\p{L}])\.?|p\.?\s?m(?![\p{L}])\.?|SA(?![\p{L}])|CH(?![\p{L}])))?/iu

interface Clock {
  clock: string
  from: number
  to: number
}

/** The first clock time from `at` on, as "HH:MM". */
const clockAt = (raw: string, at = 0): Clock | null => {
  const match = CLOCK.exec(raw.slice(at))
  if (!match) return null
  const from = at + match.index
  let hours = Number(match[1])
  const minutes = Number(match[2] ?? match[3] ?? 0)
  if (!Number.isFinite(hours) || minutes > 59) return null
  const suffix = match[4]?.replace(/[.\s]/g, '').toLowerCase()
  const before = raw.slice(Math.max(0, from - 4), from)
  const pm = suffix === 'pm' || suffix === 'ch' || PM_BEFORE.test(before)
  const am = suffix === 'am' || suffix === 'sa' || AM_BEFORE.test(before)
  if (pm && hours < 12) hours += 12
  if (am && hours === 12) hours = 0
  if (hours > 23) return null
  return { clock: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`, from, to: from + match[0].length }
}

/** "08:20AM" as "08:20", or null when the text holds no clock time. */
export const readClock = (raw: string): string | null => clockAt(raw)?.clock ?? null

/** What stands between the two ends of a time: a dash, or the word for "to". */
const TO =
  /^\s*(?:[-–—~〜～]|to|till|until|a|a las|hasta|hasta las|as|ate|ate as|à|jusqu'a|bis|alle|fino alle|tot|do|la|pana la|до|по|부터|에서|到|至|から|den|sampai|sampai dengan|s\/d|hanggang|hadi|mpaka)\s*(?:오전|오후|上午|下午|早上|晚上|午前|午後)?\s*$/u

/** Both ends of "07:45AM - 08:00AM" or "de 10h à 10h15", if the text is a time range. */
export const readRange = (raw: string): { start: string; end: string } | null => {
  const start = clockAt(raw)
  const end = start && clockAt(raw, start.to)
  return start && end && TO.test(folded(raw.slice(start.to, end.from))) ? { start: start.clock, end: end.clock } : null
}

/** "20", "20 min", "20분": a length in minutes, with nothing else beside it. */
const MINUTES = /^(\d{1,3})\s*(?:min(?:s|n|utes?|utos|uti|uten|uta|ut|uty|uto)?|мин(?:ут[аы]?)?|분|分(?:钟|鐘|間)?|phut|menit|dakika|['’′])?\.?$/u
export const readMinutes = (raw: string): number | null => {
  const match = MINUTES.exec(folded(raw.trim()))
  return match ? Number(match[1]) : null
}

/* ---------------------------------------------------------------- dates */

let months: { language: string; of: Map<string, number> } | null = null

/** Every language's months, whole and short, the app's own language last so that it has the last word. */
const monthNames = (): Map<string, number> => {
  const own = appLanguage()
  if (months?.language === own) return months.of
  const of = new Map<string, number>()
  const languages = APP_LANGUAGES.map((l) => l.value as string).filter((l) => l !== own)
  for (const language of [...languages, own]) {
    for (let month = 0; month < 12; month++) {
      const day = new Date(Date.UTC(2026, month, 15))
      for (const style of ['long', 'short'] as const) {
        // On its own and beside a day: "декабрь" and "27 декабря".
        for (const options of [{ month: style }, { month: style, day: 'numeric' }] as const) {
          const part = new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' }).formatToParts(day).find((p) => p.type === 'month')
          const name = part && folded(part.value).replace(/\.$/, '')
          if (name && /^\p{L}{3,}$/u.test(name)) of.set(name, month + 1)
        }
      }
    }
  }
  months = { language: own, of }
  return of
}

const iso = (year: string, month: number, day: string): string | null =>
  month >= 1 && month <= 12 && Number(day) >= 1 && Number(day) <= 31 ? `${year}-${String(month).padStart(2, '0')}-${String(Number(day)).padStart(2, '0')}` : null

const DAY_FIRST = /(?<!\d)(\d{1,2})(?:º|ª|\.|er|e|-?(?:го|е))?\s*(?:de\s+|di\s+|ng\s+)?(\p{L}{3,})\.?,?(?:\s+(?:de|del|di|ng))?\s*(\d{4})?/gu
const MONTH_FIRST = /(?<!\p{L})(\p{L}{3,})\.?\s+(\d{1,2})(?!\d)(?:,?\s+(\d{4}))?/gu

/** The date a text gives with a month's name or in characters: "27 de diciembre de 2026", "2026年12月27日". */
export const readDateIn = (raw: string): string | null => {
  const text = folded(raw)
  const inCharacters = /(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일号]/.exec(text)
  if (inCharacters) return iso(inCharacters[1]!, Number(inCharacters[2]), inCharacters[3]!)
  const vietnamese = /(\d{1,2})\s+thang\s+(\d{1,2})(?:,?\s+nam)?,?\s+(\d{4})/.exec(text)
  if (vietnamese) return iso(vietnamese[3]!, Number(vietnamese[2]), vietnamese[1]!)
  const names = monthNames()
  for (const m of text.matchAll(DAY_FIRST)) if (names.has(m[2]!) && m[3]) return iso(m[3], names.get(m[2]!)!, m[1]!)
  for (const m of text.matchAll(MONTH_FIRST)) if (names.has(m[1]!) && m[3]) return iso(m[3], names.get(m[1]!)!, m[2]!)
  return null
}

const SUNDAY =
  /(?<!\p{L})(?:domingo|dimanche|sonntag|domenica|zondag|niedziela|duminica|воскресенье|chua nhat|chu nhat|minggu|linggo|jumapili)\s+\d{1,2}(?!\d)|(?:주일|主日|日曜)/u

/** Whether a line gives a day, with the year or without: the date at the head of a song sheet. */
export const namesADay = (raw: string): boolean => {
  const text = folded(raw)
  if (readDateIn(raw) || SUNDAY.test(text) || /\d{1,2}\s*[月월]\s*\d{1,2}|\d{1,2}\s+thang\s+\d{1,2}/.test(text)) return true
  const names = monthNames()
  return [...text.matchAll(DAY_FIRST)].some((m) => names.has(m[2]!)) || [...text.matchAll(MONTH_FIRST)].some((m) => names.has(m[1]!))
}

/* -------------------------------------------------- the service and theme */

const all = (words: string): string => words.replace(/ /g, '|')

/** A meeting of the church, as its papers call it. */
const SERVICE = all(
  'servicio culto reunion reuniao celebracao celebracion culte service celebration gottesdienst servizio riunione dienst samenkomst nabozenstwo msza serviciul serviciu slujba служение богослужение собрание ibadah kebaktian gawain pagsamba serbisyo ibada le'
)
const FIRST = all('primer primero primera primeiro primeira premier premiere erster erste erstes primo prima eerste pierwsze pierwszy pierwsza primul первое первая unang kwanza pertama')
const SECOND = all('segundo segunda deuxieme second seconde zweiter zweite zweites secondo seconda tweede drugie drugi druga doilea doua второе вторая ikalawang pangalawang pili kedua')
const THIRD = all('tercer tercero tercera terceiro terceira troisieme dritter dritte drittes terzo terza derde trzecie trzeci trzecia treilea treia третье третья ikatlong pangatlong tatu ketiga')

const edge = (body: string): string => `(?<![\\p{L}\\p{N}])(?:${body})(?![\\p{L}\\p{N}])`
const NTH = `(?:([1-3])(?:º|°|ª|er|ere|e|eme|re|de|ste|a|o|\\.|-?(?:е|я))?|(${FIRST})|(${SECOND})|(${THIRD}))`
const BEFORE_IT = new RegExp(`(?<![\\p{L}\\p{N}:.])${NTH}\\s+${edge(SERVICE)}`, 'u')
const AFTER_IT = new RegExp(`${edge(SERVICE)}\\s+(?:n[.º°o]*\\s*|al\\s+|a\\s+|ya\\s+|ang\\s+)?${NTH}(?![\\p{L}\\p{N}:.])`, 'u')
const DIGIT: Record<string, number> = { 일: 1, 이: 2, 삼: 3, 一: 1, 二: 2, 三: 3 }

/** Which service of the day a text names, "Segundo culto" or "주일 2부 예배"; 0 when it names none. */
export const serviceNumber = (raw: string): number => {
  const text = folded(raw)
  const joined = /(?:제\s*)?([1-3일이삼])\s*부(?=\s*(?:예배|주일|$|\s))|第\s*([一二三1-3])\s*(?:堂|场|次|部|礼拝|聚会|礼拜|崇拜)/u.exec(text)
  if (joined) {
    const n = joined[1] ?? joined[2]!
    return DIGIT[n] ?? Number(n)
  }
  const m = BEFORE_IT.exec(text) ?? AFTER_IT.exec(text)
  if (!m) return 0
  return m[1] ? Number(m[1]) : m[2] ? 1 : m[3] ? 2 : 3
}

const TIME_OF_DAY = new RegExp(
  `${edge(SERVICE)}.*${edge(all('manana noche tarde manha noite matin soir mattina sera ochtend avond rano poranne wieczorne dimineata seara de dimineata утреннее вечернее sang toi chieu pagi sore malam umaga gabi hapon asubuhi jioni'))}|${edge('утреннее|вечернее|poranne|wieczorne|morgen|abend')}.*${edge(SERVICE)}|${edge('morgengottesdienst|abendgottesdienst|ochtenddienst|avonddienst|morgendienst')}|(?:주일|수요|금요|새벽|저녁|오전|오후|낮)\\s*예배|(?:早|午|晚)堂|(?:朝|夕|夜)の?礼拝`,
  'u'
)

/** The service a heading of a sheet names, as it names it; null for a line that names none. */
export const serviceHeadingIn = (raw: string): string | null => {
  const text = raw.trim()
  if (!text || text.length > 60 || readClock(text)) return null
  return serviceNumber(text) || TIME_OF_DAY.test(folded(text)) ? text : null
}

const THEME = /(?:(?<!\p{L})(?:tema|theme|thema|motto|temat|haslo|тема|девиз|mada|kaulimbiu|chu de|lema)(?!\p{L})|주제|표어|主题|标题|テーマ)[^:：]{0,20}[:：]\s*(.+)$/u

/** The theme printed on a sheet: "Tema: …", "主题：…". */
export const themeIn = (raw: string): string | null => {
  const text = raw.trim()
  const match = THEME.exec(folded(text))
  // Folding keeps the length of what follows only for some letters, so what is kept is cut at the colon.
  return match ? text.slice(text.search(/[:：]/) + 1).trim() || null : null
}
