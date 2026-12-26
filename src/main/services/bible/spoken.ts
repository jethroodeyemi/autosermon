/**
 * Scripture references in other languages, put into the English form the
 * parser and the verse detector read.
 *
 * "Juan capítulo tres, versículo dieciséis" becomes "John chapter 3, verse
 * 16"; "요한복음 3장 16절" becomes "John chapter 3 verse 16". Only the
 * reference changes: the words around it are left alone, because the detector
 * matches those against the Bible's own text.
 *
 * So everything the detector has learnt about English references (a verse that
 * follows its chapter a breath later, a range, a correction) holds for every
 * language, and English itself never comes through here.
 */
import { folded, isCommonIn, setServiceWords } from '@shared/words'
import { BOOKS, aliasKeys } from './books'
import { NAMED_LANGUAGES, namedLanguage, namesIn, shortNamesIn } from './names'

/* ------------------------------------------------------------- numbers */

type Numbers = (n: number) => string[]

const HIGHEST = 176

/** Numbers made of a word up to nineteen, a tens word, and a rule for joining them. */
const counted = (rule: {
  low: string[]
  tens: string[]
  join: (tens: string, unit: string, t: number, u: number) => string
  hundred: string
  over: (rest: string) => string
}): Numbers => {
  const small = (n: number): string[] => {
    const listed = rule.low[n - 1]
    if (listed) return listed.split('/')
    const t = Math.floor(n / 10)
    const u = n % 10
    const tens = rule.tens[t - 2] ?? ''
    return u === 0 ? tens.split('/') : (rule.low[u - 1] ?? '').split('/').map((unit) => rule.join(tens.split('/')[0]!, unit, t, u))
  }
  return (n) => (n < 100 ? small(n) : n === 100 ? rule.hundred.split('/') : small(n - 100).map(rule.over))
}

const FRENCH: Numbers = (n) => {
  const low = 'un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|dix-sept|dix-huit|dix-neuf'.split('|')
  const small = (m: number): string[] => {
    if (m < 20) return [low[m - 1]!]
    const t = Math.floor(m / 10)
    const u = m % 10
    if (t < 7) {
      const tens = ['vingt', 'trente', 'quarante', 'cinquante', 'soixante'][t - 2]!
      return [u === 0 ? tens : u === 1 ? `${tens} et un` : `${tens}-${low[u - 1]}`]
    }
    // Seventy and ninety both ways: France's, and Belgium's and Switzerland's.
    if (t === 7) {
      const swiss = u === 0 ? 'septante' : u === 1 ? 'septante et un' : `septante-${low[u - 1]}`
      return [u === 1 ? 'soixante et onze' : `soixante-${low[9 + u]}`, swiss]
    }
    if (t === 8) return u === 0 ? ['quatre-vingts', 'quatre-vingt'] : [`quatre-vingt-${low[u - 1]}`]
    return [`quatre-vingt-${low[9 + u]}`, u === 0 ? 'nonante' : u === 1 ? 'nonante et un' : `nonante-${low[u - 1]}`]
  }
  return n < 100 ? small(n) : n === 100 ? ['cent'] : small(n - 100).map((rest) => `cent ${rest}`)
}

const ITALIAN: Numbers = (n) => {
  const low = 'uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove'.split('|')
  const small = (m: number): string => {
    if (m < 20) return low[m - 1]!
    const tens = ['venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'][Math.floor(m / 10) - 2]!
    const u = m % 10
    // "ventuno", "ventotto": the tens lose their last vowel before one and eight.
    return u === 0 ? tens : `${u === 1 || u === 8 ? tens.slice(0, -1) : tens}${low[u - 1]}`
  }
  return n < 100 ? [small(n)] : n === 100 ? ['cento'] : [`cento${small(n - 100)}`, `cento ${small(n - 100)}`]
}

/** Two ways of saying the same numbers. */
const either =
  (...ways: Numbers[]): Numbers =>
  (n) =>
    ways.flatMap((way) => way(n))

const POLISH_CARDINALS = counted({
  low: 'jeden|dwa|trzy|cztery|pięć|sześć|siedem|osiem|dziewięć|dziesięć|jedenaście|dwanaście|trzynaście|czternaście|piętnaście|szesnaście|siedemnaście|osiemnaście|dziewiętnaście'.split('|'),
  tens: ['dwadzieścia', 'trzydzieści', 'czterdzieści', 'pięćdziesiąt', 'sześćdziesiąt', 'siedemdziesiąt', 'osiemdziesiąt', 'dziewięćdziesiąt'],
  join: (t, u) => `${t} ${u}`,
  hundred: 'sto',
  over: (rest) => `sto ${rest}`
})
/** "Rozdział trzeci", "w wersecie szesnastym", "do dwudziestego pierwszego": a chapter and a verse are said as third and sixteenth. */
const POLISH_ORDINALS: Numbers = (n) => {
  const low = 'pierwsz|drug|trzec|czwart|piąt|szóst|siódm|ósm|dziewiąt|dziesiąt|jedenast|dwunast|trzynast|czternast|piętnast|szesnast|siedemnast|osiemnast|dziewiętnast'.split('|')
  const tens = 'dwudziest|trzydziest|czterdziest|pięćdziesiąt|sześćdziesiąt|siedemdziesiąt|osiemdziesiąt|dziewięćdziesiąt'.split('|')
  const said = (m: number, end: string): string => {
    if (m < 20) return `${low[m - 1]}${m === 2 || m === 3 ? end.replace(/^y/, 'i').replace(/^ego/, 'iego') : end}`
    const u = m % 10
    return `${tens[Math.floor(m / 10) - 2]}${end}${u ? ` ${said(u, end)}` : ''}`
  }
  return ['y', 'ym', 'ego'].map((end) => (n < 100 ? said(n, end) : n === 100 ? `setn${end}` : `sto ${said(n - 100, end)}`))
}

const RUSSIAN_CARDINALS = counted({
  low: 'один/одна|два/две|три|четыре|пять|шесть|семь|восемь|девять|десять|одиннадцать|двенадцать|тринадцать|четырнадцать|пятнадцать|шестнадцать|семнадцать|восемнадцать|девятнадцать'.split('|'),
  tens: ['двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'],
  join: (t, u) => `${t} ${u}`,
  hundred: 'сто',
  over: (rest) => `сто ${rest}`
})
/** "Третья глава, шестнадцатый стих", "с шестнадцатого стиха", in the cases a reference comes in. */
const RUSSIAN_ORDINALS: Numbers = (n) => {
  const low = 'перв|втор|трет|четверт|пят|шест|седьм|восьм|девят|десят|одиннадцат|двенадцат|тринадцат|четырнадцат|пятнадцат|шестнадцат|семнадцат|восемнадцат|девятнадцат'.split('|')
  const tens = 'двадцат|тридцат|сороков|пятидесят|шестидесят|семидесят|восьмидесят|девяност'.split('|')
  const before = 'двадцать|тридцать|сорок|пятьдесят|шестьдесят|семьдесят|восемьдесят|девяносто'.split('|')
  const ends = ['ый', 'ая', 'ой', 'ую', 'ого', 'ому', 'ом', 'ое']
  const soft: Record<string, string> = { ый: 'ий', ая: 'ья', ой: 'ьей', ую: 'ью', ого: 'ьего', ому: 'ьему', ом: 'ьем', ое: 'ье' }
  const said = (m: number, end: string): string => {
    if (m < 20) return `${low[m - 1]}${m === 3 ? soft[end] : end === 'ый' && [2, 6, 7, 8].includes(m) ? 'ой' : end}`
    const u = m % 10
    const t = Math.floor(m / 10) - 2
    return u ? `${before[t]} ${said(u, end)}` : `${tens[t]}${end === 'ый' && t === 2 ? 'ой' : end}`
  }
  return [...new Set(ends.map((end) => (n < 100 ? said(n, end) : n === 100 ? `сот${end}` : `сто ${said(n - 100, end)}`)))]
}

/** "Im dritten Kapitel", "der sechzehnte Vers". */
const GERMAN_ORDINALS: Numbers = (n) => {
  const low = 'erst|zweit|dritt|viert|fünft|sechst|siebt/siebent|acht|neunt|zehnt|elft|zwölft|dreizehnt|vierzehnt|fünfzehnt|sechzehnt|siebzehnt|achtzehnt|neunzehnt'.split('|')
  const units = 'ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun'.split('|')
  const tens = 'zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig'.split('|')
  const stems = (m: number): string[] => {
    if (m === 0) return ['hundertst']
    if (m < 20) return low[m - 1]!.split('/')
    const u = m % 10
    return [`${u ? `${units[u - 1]}und` : ''}${tens[Math.floor(m / 10) - 2]}st`]
  }
  const all = n < 100 ? stems(n) : n === 100 ? stems(0) : stems(n - 100).map((stem) => `hundert${stem}`)
  return all.flatMap((stem) => ['e', 'en', 'er', 'es', 'em'].map((end) => `${stem}${end}`))
}

const VIETNAMESE: Numbers = (n) => {
  const low = 'một|hai|ba|bốn|năm|sáu|bảy/bẩy|tám|chín'.split('|')
  const small = (m: number): string[] => {
    if (m < 10) return low[m - 1]!.split('/')
    const t = Math.floor(m / 10)
    const u = m % 10
    const tens = t === 1 ? 'mười' : `${low[t - 1]!.split('/')[0]} mươi`
    if (u === 0) return [tens]
    const last = u === 1 && t > 1 ? ['mốt', 'một'] : u === 4 && t > 1 ? ['bốn', 'tư'] : u === 5 ? ['lăm', 'nhăm', 'năm'] : low[u - 1]!.split('/')
    return last.map((unit) => `${tens} ${unit}`)
  }
  if (n < 100) return small(n)
  if (n === 100) return ['một trăm', 'trăm']
  return small(n - 100).map((rest) => `một trăm ${n < 110 ? 'lẻ ' : ''}${rest}`)
}

const TAGALOG_OWN = counted({
  low: 'isa|dalawa|tatlo|apat|lima|anim|pito|walo|siyam|sampu|labing-isa/labingisa|labindalawa|labintatlo|labing-apat/labingapat|labinlima|labing-anim/labinganim|labimpito|labingwalo/labing-walo|labinsiyam'.split('|'),
  tens: ['dalawampu', 'tatlumpu', 'apatnapu', 'limampu', 'animnapu', 'pitumpu', 'walumpu', 'siyamnapu'],
  join: (t, u) => `${t}'t ${u}`,
  hundred: 'isang daan/sandaan',
  over: (rest) => `isang daan at ${rest}`
})

/** Tagalog's own numbers, "dalawampu't tatlo" and "dalawampu at tatlo", and the Spanish ones it counts with. */
const TAGALOG: Numbers = either(
  (n) => (n % 100 > 20 && n % 10 > 0 ? TAGALOG_OWN(n).map((said) => said.replace("'t ", ' at ')) : []),
  (n) => TAGALOG_OWN(n),
  counted({
    low: 'uno|dos|tres|kuwatro/kwatro|singko|sais|siyete/syete|otso|nuwebe/nwebe|diyes|onse|dose|trese|katorse|kinse|disisais|disisiyete|disiotso|disinuwebe'.split('|'),
    tens: ['bente', 'trenta', 'kuwarenta', 'singkuwenta', 'sisenta', 'sitenta', 'otsenta', 'nobenta'],
    join: (t, u) => `${t} ${u}`,
    hundred: 'siyento',
    over: (rest) => `siyento ${rest}`
  })
)

/** Numbers written in characters: 二十三, 이십삼. */
const inCharacters = (digits: string, ten: string, hundred: string): Numbers => {
  const small = (m: number): string => {
    const t = Math.floor(m / 10)
    const u = m % 10
    return `${t > 1 ? digits[t - 1] : ''}${t > 0 ? ten : ''}${u > 0 ? digits[u - 1] : ''}`
  }
  return (n) => {
    if (n < 100) return [small(n)]
    const rest = n - 100
    if (rest === 0) return [hundred, `${digits[0]}${hundred}`]
    // 一百一十九 in Chinese, 百十九 in Japanese; 一百零三 for the ones.
    const said = [small(rest), rest >= 10 && rest < 20 ? `${digits[0]}${small(rest)}` : '', rest < 10 ? `零${small(rest)}` : ''].filter(Boolean)
    return said.flatMap((tail) => [`${hundred}${tail}`, `${digits[0]}${hundred}${tail}`])
  }
}

/* ------------------------------------------------------------ languages */

interface Spoken {
  chapter: string[]
  verse: string[]
  /** Between the two ends of a range. */
  to: string[]
  /** The rest of the chapter: "hasta el final". */
  toEnd?: string[]
  /** The same where it could as well be "at the end": only after "del versículo 3". */
  toEndAfterFrom?: string[]
  /** Before a verse a range begins at, where the words hold one of `to`: "de la versetul 3", "a partir del versículo 3". */
  from?: string[]
  and: string[]
  /** Words that may stand between the parts of a reference, and mean nothing in it: "en el", "del". */
  between: string[]
  /** The ways the number of a numbered book is said, by number. */
  ordinals: string[][]
  /** And said after its name: "Wakorintho wa kwanza". */
  after?: string[][]
  /** Words between that number and the book: "primera carta a los Corintios". */
  letters?: string[]
  /** Said before a book's name: "San Juan". */
  titles?: string[]
  numbers?: Numbers
  /** The word for chapter or verse may follow its number: "3장", "16 стих". */
  unitAfter?: boolean
  /** The number words that do: "шестнадцатый стих". A plain one there counts them: "zwei Verse" is two. */
  nth?: Numbers
  /** The words for chapter and verse that make a figure before them a count: "5 Verse". */
  several?: string[]
  /** After a number, says how often: "leí el versículo dos veces". */
  times?: string[]
  /** Written with no spaces between words. */
  unspaced?: boolean
  /** Words that hold a number, or a number and the word for chapter, and are neither: 제사장 is a priest. */
  never?: string[]
  /** Books whose name is an everyday word, "los números 1, 3 y 5": in small letters only with the word for chapter or verse, or "3:16". */
  everyday?: string[]
  /** Words for verse that are another word unless the number comes straight after: "verso le 7" is "towards seven". */
  onlyNext?: string[]
  /** And unless it does not: "mistari sita" is six verses, "mistari ya sita" the sixth. */
  countsNext?: string[]
  /** What asks for the verse, or chapter, either side of the one up. */
  nextVerse?: string[]
  previousVerse?: string[]
  /** The same, for the slide. */
  nextSlide?: string[]
  previousSlide?: string[]
  /** And for the chapter. */
  nextChapter?: string[]
  previousChapter?: string[]
  /** What comes before the number of the next verse, called to whoever is reading: "sí, diecinueve". */
  yes?: string[]
}

const SPOKEN: Record<string, Spoken> = {
  es: {
    chapter: ['capítulo', 'capítulos', 'cap'],
    verse: ['versículo', 'versículos', 'verso', 'versos', 'vers', 'v'],
    to: ['al', 'a', 'hasta', 'hasta el'],
    toEnd: ['hasta el final', 'hasta el fin', 'hasta el final del capítulo', 'hasta el fin del capítulo', 'hasta el último versículo'],
    toEndAfterFrom: ['al final', 'al fin', 'al final del capítulo', 'al último versículo'],
    from: ['a partir del', 'a partir de', 'desde', 'desde el', 'del'],
    and: ['y', 'e'],
    between: ['en', 'el', 'del', 'de', 'los', 'la', 'desde'],
    ordinals: [['1ra', '1a', '1era', '1º', '1ª', 'primera', 'primero', 'primer'], ['2da', '2a', '2º', '2ª', 'ii', 'segunda', 'segundo'], ['3ra', '3a', '3era', '3º', '3ª', 'iii', 'tercera', 'tercero', 'tercer']],
    everyday: ['números'],
    letters: ['carta', 'epístola', 'libro', 'de', 'del', 'a', 'los', 'las', 'la', 'san', 'pablo', 'apóstol', 'universal'],
    titles: ['san'],
    numbers: counted({
      low: 'uno/un/primero|dos/segundo|tres/tercero|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciséis|diecisiete|dieciocho|diecinueve|veinte|veintiuno/veintiún|veintidós|veintitrés|veinticuatro|veinticinco|veintiséis|veintisiete|veintiocho|veintinueve'.split('|'),
      tens: ['veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'],
      join: (t, u) => `${t} y ${u}`,
      hundred: 'cien',
      over: (rest) => `ciento ${rest}`
    }),
    nextVerse: ['siguiente versículo', 'próximo versículo', 'versículo siguiente', 'siguiente verso', 'próximo verso'],
    previousVerse: ['versículo anterior', 'anterior versículo', 'verso anterior'],
    nextSlide: ['siguiente diapositiva', 'próxima diapositiva', 'diapositiva siguiente', 'siguiente lámina', 'próxima lámina', 'lámina siguiente', 'siguiente slide', 'próximo slide', 'próxima slide'],
    previousSlide: ['diapositiva anterior', 'anterior diapositiva', 'lámina anterior', 'slide anterior'],
    nextChapter: ['siguiente capítulo', 'próximo capítulo', 'capítulo siguiente'],
    previousChapter: ['capítulo anterior', 'anterior capítulo'],
    times: ['veces', 'vez'],
    yes: ['sí']
  },
  pt: {
    chapter: ['capítulo', 'capítulos', 'cap'],
    verse: ['versículo', 'versículos', 'verso', 'versos', 'v'],
    to: ['ao', 'a', 'até', 'até o', 'até ao'],
    toEnd: ['até o fim', 'até ao fim', 'até o final', 'até ao final', 'até o fim do capítulo', 'até o final do capítulo', 'até o último versículo'],
    toEndAfterFrom: ['ao fim', 'ao final', 'ao último versículo'],
    from: ['a partir do', 'a partir de', 'desde', 'desde o', 'do'],
    and: ['e'],
    between: ['no', 'na', 'o', 'do', 'de', 'dos', 'da', 'em', 'os'],
    ordinals: [['1º', '1ª', '1a', 'primeira', 'primeiro', 'um'], ['2º', '2ª', '2a', 'ii', 'segunda', 'segundo', 'dois'], ['3º', '3ª', '3a', 'iii', 'terceira', 'terceiro', 'três']],
    everyday: ['números'],
    letters: ['carta', 'epístola', 'livro', 'de', 'do', 'da', 'dos', 'aos', 'a', 'são', 'paulo', 'apóstolo'],
    titles: ['são'],
    numbers: counted({
      low: 'um/primeiro|dois/segundo|três/terceiro|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze/catorze|quinze|dezesseis/dezasseis|dezessete/dezassete|dezoito|dezenove/dezanove'.split('|'),
      tens: ['vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'],
      join: (t, u) => `${t} e ${u}`,
      hundred: 'cem',
      over: (rest) => `cento e ${rest}`
    }),
    nextVerse: ['próximo versículo', 'versículo seguinte', 'próximo verso'],
    previousVerse: ['versículo anterior', 'verso anterior'],
    nextSlide: ['próximo slide', 'próxima slide', 'slide seguinte', 'próximo eslaide', 'próxima lâmina', 'próximo diapositivo', 'diapositivo seguinte'],
    previousSlide: ['slide anterior', 'eslaide anterior', 'lâmina anterior', 'diapositivo anterior'],
    nextChapter: ['próximo capítulo', 'capítulo seguinte'],
    previousChapter: ['capítulo anterior'],
    times: ['vezes', 'vez'],
    yes: ['sim']
  },
  fr: {
    chapter: ['chapitre', 'chapitres', 'chap'],
    verse: ['verset', 'versets', 'v'],
    to: ['à', 'au', "jusqu'à", "jusqu'au"],
    toEnd: ["jusqu'à la fin", "jusqu'à la fin du chapitre", "jusqu'au bout", "jusqu'au dernier verset"],
    toEndAfterFrom: ['à la fin', 'à la fin du chapitre'],
    from: ['à partir du', 'à partir de', 'à partir des', 'depuis le', 'depuis', 'du', 'des'],
    and: ['et'],
    between: ['au', 'le', 'les', 'du', 'de', 'des', 'dans', 'aux'],
    ordinals: [['1er', '1ère', '1re', 'premier', 'première'], ['2e', '2ème', '2nd', '2nde', 'ii', 'deuxième', 'second', 'seconde'], ['3e', '3ème', 'iii', 'troisième']],
    everyday: ['nombres'],
    letters: ['lettre', 'épître', 'livre', 'de', 'des', 'du', 'aux', 'à', 'la', 'les', 'saint', 'paul'],
    titles: ['saint', 'st'],
    numbers: FRENCH,
    nextVerse: ['verset suivant', 'prochain verset'],
    previousVerse: ['verset précédent'],
    nextSlide: ['diapositive suivante', 'diapo suivante', 'prochaine diapositive', 'prochaine diapo', 'slide suivante', 'slide suivant'],
    previousSlide: ['diapositive précédente', 'diapo précédente', 'slide précédente', 'slide précédent'],
    nextChapter: ['chapitre suivant', 'prochain chapitre'],
    previousChapter: ['chapitre précédent'],
    times: ['fois'],
    yes: ['oui']
  },
  de: {
    chapter: ['kapitel', 'kap'],
    verse: ['vers', 'verse', 'versen', 'v'],
    to: ['bis', 'bis zu', 'bis zum'],
    toEnd: ['bis zum Ende', 'bis zum Schluss', 'bis zum Ende des Kapitels', 'bis zum Schluss des Kapitels', 'bis zum letzten Vers', 'bis Ende'],
    and: ['und'],
    between: ['im', 'in', 'der', 'die', 'den', 'dem', 'das', 'ab', 'von', 'vom', 'aus', 'des'],
    ordinals: [['1', 'erste', 'erster', 'erstes', 'ersten'], ['2', 'ii', 'zweite', 'zweiter', 'zweites', 'zweiten'], ['3', 'iii', 'dritte', 'dritter', 'drittes', 'dritten'], ['4', 'vierte', 'viertes', 'vierten'], ['5', 'fünfte', 'fünftes', 'fünften']],
    letters: ['brief', 'buch', 'des', 'der', 'an', 'die', 'den', 'paulus'],
    numbers: counted({
      low: 'eins/ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|dreizehn|vierzehn|fünfzehn|sechzehn|siebzehn|achtzehn|neunzehn'.split('|'),
      tens: ['zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'],
      join: (t, u) => `${u}und${t}`,
      hundred: 'hundert/einhundert',
      over: (rest) => `hundert${rest}`
    }),
    unitAfter: true,
    nth: GERMAN_ORDINALS,
    several: ['verse', 'versen', 'kapitel'],
    nextVerse: ['nächster vers', 'nächsten vers', 'nächste vers'],
    previousVerse: ['vorheriger vers', 'vorherigen vers', 'vorherige vers', 'voriger vers', 'vorigen vers', 'vorige vers'],
    nextSlide: ['nächste folie', 'nächsten folie', 'nächste slide'],
    previousSlide: ['vorherige folie', 'vorherigen folie', 'vorige folie', 'vorigen folie'],
    nextChapter: ['nächstes kapitel', 'nächste kapitel', 'nächsten kapitel'],
    previousChapter: ['vorheriges kapitel', 'vorherige kapitel', 'vorherigen kapitel', 'voriges kapitel', 'vorige kapitel', 'vorigen kapitel'],
    times: ['mal'],
    yes: ['ja']
  },
  it: {
    chapter: ['capitolo', 'capitoli', 'cap'],
    verse: ['versetto', 'versetti', 'verso', 'versi', 'v'],
    onlyNext: ['verso'],
    to: ['al', 'a', 'fino al', 'fino a'],
    toEnd: ['fino alla fine', 'fino alla fine del capitolo', 'fino in fondo', "fino all'ultimo versetto"],
    toEndAfterFrom: ['alla fine', 'alla fine del capitolo', "all'ultimo versetto"],
    from: ['a partire dal', 'a partire da', 'dal', 'dai'],
    and: ['e'],
    between: ['al', 'il', 'dal', 'del', 'dei', 'di', 'nel', 'i', 'della'],
    ordinals: [['1ª', '1º', '1a', 'prima', 'primo'], ['2ª', '2º', '2a', 'ii', 'seconda', 'secondo'], ['3ª', '3º', '3a', 'iii', 'terza', 'terzo']],
    everyday: ['numeri'],
    letters: ['lettera', 'epistola', 'libro', 'di', 'dei', 'del', 'delle', 'ai', 'a', 'san', 'paolo'],
    titles: ['san'],
    numbers: ITALIAN,
    nextVerse: ['prossimo versetto', 'versetto successivo', 'versetto seguente'],
    previousVerse: ['versetto precedente'],
    nextSlide: ['prossima diapositiva', 'diapositiva successiva', 'diapositiva seguente', 'prossima slide', 'slide successiva', 'slide seguente'],
    previousSlide: ['diapositiva precedente', 'slide precedente'],
    nextChapter: ['prossimo capitolo', 'capitolo successivo', 'capitolo seguente'],
    previousChapter: ['capitolo precedente'],
    times: ['volte', 'volta'],
    yes: ['sì']
  },
  nl: {
    chapter: ['hoofdstuk', 'hoofdstukken', 'hfst'],
    verse: ['vers', 'verzen', 'v'],
    to: ['tot', 'tot en met', 't/m', 'tot aan'],
    toEnd: ['tot het einde', 'tot aan het einde', 'tot het eind', 'tot aan het eind', 'tot en met het einde', 'tot het einde van het hoofdstuk', 'tot het laatste vers', 'tot en met het laatste vers'],
    and: ['en'],
    between: ['in', 'het', 'de', 'van', 'vanaf', 'uit', 'der'],
    ordinals: [['1e', '1ste', 'eerste', 'een'], ['2e', '2de', 'ii', 'tweede', 'twee'], ['3e', '3de', 'iii', 'derde', 'drie']],
    letters: ['brief', 'boek', 'van', 'aan', 'de', 'het', 'paulus'],
    numbers: counted({
      low: 'een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|vijftien|zestien|zeventien|achttien|negentien'.split('|'),
      tens: ['twintig', 'dertig', 'veertig', 'vijftig', 'zestig', 'zeventig', 'tachtig', 'negentig'],
      join: (t, u) => `${u}en${t}`,
      hundred: 'honderd',
      over: (rest) => `honderd${rest}`
    }),
    nextVerse: ['volgende vers', 'volgend vers'],
    previousVerse: ['vorige vers', 'vorig vers'],
    nextSlide: ['volgende dia', 'volgende slide', 'volgende sheet'],
    previousSlide: ['vorige dia', 'vorige slide', 'vorige sheet'],
    nextChapter: ['volgende hoofdstuk', 'volgend hoofdstuk'],
    previousChapter: ['vorige hoofdstuk', 'vorig hoofdstuk'],
    times: ['keer', 'maal'],
    yes: ['ja']
  },
  id: {
    chapter: ['pasal', 'fasal'],
    verse: ['ayat', 'ayat-ayat'],
    to: ['sampai', 'sampai dengan', 'hingga', 's/d'],
    toEnd: ['sampai selesai', 'sampai habis', 'sampai akhir', 'sampai akhir pasal', 'sampai ayat terakhir', 'hingga selesai', 'hingga akhir', 'hingga akhir pasal', 'hingga ayat terakhir'],
    and: ['dan'],
    between: ['di', 'dalam', 'dari', 'pada', 'yang', 'ke', 'mulai', 'kitab', 'injil', 'surat'],
    ordinals: [['satu', 'pertama'], ['dua', 'kedua', 'ii'], ['tiga', 'ketiga', 'iii']],
    everyday: ['kejadian', 'keluaran', 'bilangan', 'ulangan'],
    after: [['yang pertama', 'pertama'], ['yang kedua', 'kedua'], ['yang ketiga', 'ketiga']],
    letters: ['surat', 'kitab', 'kepada', 'jemaat', 'di', 'rasul', 'paulus'],
    numbers: counted({
      low: 'satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua belas|tiga belas|empat belas|lima belas|enam belas|tujuh belas|delapan belas|sembilan belas'.split('|'),
      tens: ['dua puluh', 'tiga puluh', 'empat puluh', 'lima puluh', 'enam puluh', 'tujuh puluh', 'delapan puluh', 'sembilan puluh'],
      join: (t, u) => `${t} ${u}`,
      hundred: 'seratus',
      over: (rest) => `seratus ${rest}`
    }),
    nextVerse: ['ayat berikutnya', 'ayat selanjutnya'],
    previousVerse: ['ayat sebelumnya'],
    nextSlide: ['slide berikutnya', 'slide selanjutnya', 'halaman berikutnya', 'halaman selanjutnya'],
    previousSlide: ['slide sebelumnya', 'halaman sebelumnya'],
    nextChapter: ['pasal berikutnya', 'pasal selanjutnya'],
    previousChapter: ['pasal sebelumnya'],
    times: ['kali'],
    yes: ['ya']
  },
  ro: {
    chapter: ['capitolul', 'capitolele', 'capitol', 'capitolului', 'cap'],
    verse: ['versetul', 'versetele', 'verset', 'versete', 'versetului', 'v'],
    to: ['la', 'până la', 'până'],
    toEnd: ['până la sfârșit', 'până la sfârșitul capitolului', 'până la final', 'până la finalul capitolului', 'până la capăt', 'până la ultimul verset'],
    from: ['de la', 'începând cu', 'începând de la'],
    and: ['și'],
    between: ['de', 'la', 'din', 'în', 'lui', 'cu'],
    ordinals: [['întâi', 'întâia', 'prima', 'unu'], ['ii', 'a doua', 'doi'], ['iii', 'a treia', 'trei']],
    letters: ['epistola', 'scrisoarea', 'către', 'a', 'lui'],
    numbers: counted({
      low: 'unu/unul|doi/două|trei|patru|cinci|șase|șapte|opt|nouă|zece|unsprezece/unșpe|doisprezece/douăsprezece/doișpe|treisprezece/treișpe|paisprezece/patrusprezece/paișpe|cincisprezece/cinșpe|șaisprezece/șaișpe|șaptesprezece/șapteșpe|optsprezece/optișpe|nouăsprezece/nouășpe'.split('|'),
      tens: ['douăzeci', 'treizeci', 'patruzeci', 'cincizeci', 'șaizeci', 'șaptezeci', 'optzeci', 'nouăzeci'],
      join: (t, u) => `${t} și ${u}`,
      hundred: 'o sută',
      over: (rest) => `o sută ${rest}`
    }),
    nextVerse: ['versetul următor', 'următorul verset'],
    previousVerse: ['versetul anterior', 'versetul precedent'],
    nextSlide: ['diapozitivul următor', 'următorul diapozitiv', 'următorul slide', 'slide-ul următor'],
    previousSlide: ['diapozitivul anterior', 'diapozitivul precedent', 'slide-ul anterior', 'slide-ul precedent'],
    nextChapter: ['capitolul următor', 'următorul capitol'],
    previousChapter: ['capitolul anterior', 'capitolul precedent'],
    times: ['ori', 'oară'],
    yes: ['da']
  },
  pl: {
    chapter: ['rozdział', 'rozdziale', 'rozdziału', 'rozdziałem', 'rozdziały', 'rozdz'],
    verse: ['werset', 'wersety', 'wersecie', 'wersetu', 'wersetem', 'wersetach', 'wersetów', 'wiersz', 'wiersze', 'wierszu', 'wiersza', 'w.'],
    to: ['do'],
    toEnd: ['do końca', 'do końca rozdziału', 'aż do końca', 'do ostatniego wersetu'],
    from: ['począwszy od', 'zaczynając od', 'od'],
    and: ['i'],
    between: ['w', 'od'],
    ordinals: [['pierwszy', 'pierwsza', 'pierwszego', 'pierwszym', 'pierwszej'], ['ii', 'drugi', 'druga', 'drugiego', 'drugim', 'drugiej'], ['iii', 'trzeci', 'trzecia', 'trzeciego', 'trzecim', 'trzeciej'], ['iv', 'czwarta', 'czwartej'], ['v', 'piąta', 'piątej']],
    everyday: ['liczb'],
    letters: ['list', 'listu', 'liście', 'księga', 'księdze', 'księgi', 'do', 'św', 'świętego'],
    numbers: either(POLISH_CARDINALS, POLISH_ORDINALS),
    unitAfter: true,
    nth: POLISH_ORDINALS,
    several: ['wersety'],
    nextVerse: ['następny werset', 'kolejny werset', 'następnego wersetu'],
    previousVerse: ['poprzedni werset', 'poprzedniego wersetu'],
    nextSlide: ['następny slajd', 'kolejny slajd', 'następnego slajdu', 'następna plansza'],
    previousSlide: ['poprzedni slajd', 'poprzedniego slajdu', 'poprzednia plansza'],
    nextChapter: ['następny rozdział', 'kolejny rozdział', 'następnego rozdziału'],
    previousChapter: ['poprzedni rozdział', 'poprzedniego rozdziału'],
    times: ['razy', 'raz'],
    yes: ['tak']
  },
  ru: {
    chapter: ['глава', 'главы', 'главе', 'главу', 'гл'],
    verse: ['стих', 'стихи', 'стиха', 'стихе', 'стиху', 'стихов', 'ст'],
    to: ['по', 'до'],
    toEnd: ['до конца', 'до конца главы', 'до последнего стиха', 'по последний стих'],
    from: ['начиная с', 'начиная со'],
    and: ['и'],
    between: ['в', 'с', 'со', 'из'],
    ordinals: [['1-е', '1-я', 'первое', 'первая', 'первого', 'первом', 'первой', 'первую'], ['2-е', '2-я', 'второе', 'вторая', 'второго', 'втором', 'второй', 'вторую'], ['3-е', '3-я', 'третье', 'третья', 'третьего', 'третьем', 'третьей', 'третью'], ['4-я', 'четвертая', 'четвертой', 'четвертую']],
    everyday: ['числа', 'чисел', 'числах', 'числам', 'исход', 'исхода'],
    letters: ['послание', 'послания', 'послании', 'книга', 'книге', 'книги', 'книгу', 'к', 'апостола', 'павла', 'святого'],
    numbers: either(RUSSIAN_CARDINALS, RUSSIAN_ORDINALS),
    unitAfter: true,
    nth: RUSSIAN_ORDINALS,
    several: ['стихи', 'стихов'],
    nextVerse: ['следующий стих', 'следующему стиху', 'следующего стиха'],
    previousVerse: ['предыдущий стих', 'предыдущему стиху'],
    nextSlide: ['следующий слайд', 'следующему слайду', 'следующего слайда'],
    previousSlide: ['предыдущий слайд', 'предыдущему слайду'],
    nextChapter: ['следующая глава', 'следующую главу', 'следующей главе'],
    previousChapter: ['предыдущая глава', 'предыдущую главу', 'предыдущей главе'],
    times: ['раза', 'раз'],
    yes: ['да']
  },
  vi: {
    chapter: ['chương', 'đoạn'],
    verse: ['câu'],
    to: ['đến', 'tới'],
    toEnd: ['đến hết', 'cho đến hết', 'đến hết đoạn', 'đến hết chương', 'cho đến hết đoạn', 'cho đến hết chương', 'đến cuối', 'đến cuối đoạn', 'đến cuối chương', 'đến câu cuối', 'tới hết', 'tới cuối'],
    from: ['bắt đầu từ', 'từ'],
    and: ['và'],
    between: ['ở', 'từ', 'của'],
    ordinals: [['nhất', 'một', 'thứ nhất'], ['ii', 'nhì', 'hai', 'thứ hai', 'thứ nhì'], ['iii', 'ba', 'thứ ba']],
    after: [['thứ nhất', 'nhất'], ['thứ hai', 'thứ nhì', 'nhì'], ['thứ ba']],
    letters: ['thư', 'gửi', 'cho', 'người', 'tín hữu', 'của', 'sách'],
    numbers: VIETNAMESE,
    nextVerse: ['câu tiếp theo', 'câu kế tiếp', 'câu tiếp'],
    previousVerse: ['câu trước', 'câu trước đó'],
    nextSlide: ['slide tiếp theo', 'slide kế tiếp', 'trang chiếu tiếp theo', 'trang chiếu kế tiếp', 'trang tiếp theo', 'trang kế tiếp', 'chuyển trang chiếu', 'chuyển slide'],
    previousSlide: ['slide trước', 'trang chiếu trước', 'trang trước'],
    nextChapter: ['chương tiếp theo', 'chương kế tiếp', 'đoạn tiếp theo'],
    previousChapter: ['chương trước', 'đoạn trước'],
    times: ['lần'],
    yes: ['vâng', 'dạ']
  },
  tl: {
    chapter: ['kabanata', 'kapitulo', 'chapter'],
    verse: ['talata', 'mga talata', 'bersikulo', 'berso', 'verse', 'verses'],
    to: ['hanggang', 'hanggang sa', 'to'],
    toEnd: ['hanggang katapusan', 'hanggang sa katapusan', 'hanggang dulo', 'hanggang sa dulo', 'hanggang sa huli', 'hanggang sa huling talata', 'hanggang matapos'],
    from: ['simula sa', 'simula', 'mula sa', 'mula'],
    and: ['at'],
    between: ['sa', 'ng', 'mula'],
    ordinals: [['unang', 'una', 'first'], ['ikalawang', 'ikalawa', 'ii', 'second'], ['ikatlong', 'ikatlo', 'iii', 'third']],
    everyday: ['bilang', 'mga bilang', 'gawa', 'mga gawa', 'awit', 'mga awit'],
    letters: ['sulat', 'aklat', 'sa', 'kay', 'ng', 'ni', 'pablo', 'mga'],
    numbers: TAGALOG,
    nextVerse: ['susunod na talata', 'kasunod na talata', 'susunod na bersikulo'],
    previousVerse: ['nakaraang talata', 'naunang talata', 'nakaraang bersikulo'],
    nextSlide: ['susunod na slide', 'kasunod na slide'],
    previousSlide: ['nakaraang slide', 'naunang slide'],
    nextChapter: ['susunod na kabanata', 'susunod na kapitulo'],
    previousChapter: ['nakaraang kabanata', 'nakaraang kapitulo'],
    times: ['beses'],
    yes: ['oo', 'opo']
  },
  sw: {
    chapter: ['sura', 'mlango'],
    verse: ['mstari', 'mistari', 'aya'],
    countsNext: ['mistari', 'aya'],
    to: ['hadi', 'mpaka'],
    toEnd: ['hadi mwisho', 'mpaka mwisho', 'hadi mwisho wa sura', 'mpaka mwisho wa sura', 'hadi mstari wa mwisho', 'mpaka mstari wa mwisho'],
    from: ['kuanzia', 'kuanzia na', 'kutoka'],
    and: ['na'],
    between: ['ya', 'wa', 'katika', 'kuanzia', 'kutoka'],
    ordinals: [['kwanza', 'wa kwanza', 'cha kwanza'], ['pili', 'wa pili', 'cha pili', 'ii'], ['tatu', 'wa tatu', 'cha tatu', 'iii']],
    everyday: ['kutoka', 'hesabu', 'mwanzo', 'matendo'],
    after: [['wa kwanza', 'ya kwanza', 'cha kwanza'], ['wa pili', 'ya pili', 'cha pili'], ['wa tatu', 'ya tatu', 'cha tatu']],
    letters: ['waraka', 'barua', 'kitabu', 'kwa', 'cha', 'wa', 'paulo', 'mtume'],
    numbers: counted({
      low: 'moja/kwanza|mbili/pili|tatu|nne|tano|sita|saba|nane|tisa|kumi|kumi na moja|kumi na mbili|kumi na tatu|kumi na nne|kumi na tano|kumi na sita|kumi na saba|kumi na nane|kumi na tisa'.split('|'),
      tens: ['ishirini', 'thelathini', 'arobaini', 'hamsini', 'sitini', 'sabini', 'themanini', 'tisini'],
      join: (t, u) => `${t} na ${u}`,
      hundred: 'mia moja/mia',
      over: (rest) => `mia moja ${rest}`
    }),
    nextVerse: ['mstari unaofuata', 'mstari ufuatao', 'aya inayofuata'],
    previousVerse: ['mstari uliopita', 'mstari uliotangulia', 'aya iliyopita'],
    nextSlide: ['slaidi inayofuata', 'slaidi ifuatayo'],
    previousSlide: ['slaidi iliyopita', 'slaidi iliyotangulia'],
    nextChapter: ['sura inayofuata', 'sura ifuatayo'],
    previousChapter: ['sura iliyopita', 'sura iliyotangulia'],
    yes: ['ndiyo']
  },
  ko: {
    chapter: ['장', '편'],
    verse: ['절'],
    to: ['부터', '에서', '~'],
    toEnd: ['부터 끝까지', '에서 끝까지', '부터 마지막 절까지', '에서 마지막 절까지', '부터 마지막까지', '부터 끝 절까지', '끝까지'],
    and: ['과', '와'],
    between: ['제', '의', '말씀', '까지', '을', '를', '은', '는'],
    ordinals: [],
    never: ['제사장', '이상'],
    numbers: inCharacters('일이삼사오육칠팔구', '십', '백'),
    unitAfter: true,
    unspaced: true,
    nextVerse: ['다음 절', '다음절', '다음 구절'],
    previousVerse: ['이전 절', '이전 구절', '앞 절', '앞 구절'],
    nextSlide: ['다음 슬라이드', '다음 화면', '다음 페이지'],
    previousSlide: ['이전 슬라이드', '앞 슬라이드', '이전 화면', '이전 페이지'],
    nextChapter: ['다음 장'],
    previousChapter: ['이전 장', '앞 장'],
    times: ['번', '차례']
  },
  zh: {
    chapter: ['章', '篇'],
    verse: ['节', '節'],
    to: ['到', '至', '~'],
    toEnd: ['到最后一节', '到最後一節', '到最后', '到最後', '到末了', '到末节', '到末節', '到结束', '到結束', '到结尾', '到結尾', '到章末', '到完', '至末节', '至末節', '至最后', '至最後'],
    and: ['和'],
    between: ['第', '的', '，', '从', '從'],
    ordinals: [],
    numbers: inCharacters('一二三四五六七八九', '十', '百'),
    unitAfter: true,
    unspaced: true,
    nextVerse: ['下一节', '下一節', '下面一节', '下面一節'],
    previousVerse: ['上一节', '上一節', '前一节', '前一節'],
    nextSlide: ['下一张幻灯片', '下一張投影片', '下一张投影', '下一張投影', '下一页', '下一頁', '下一张', '下一張'],
    previousSlide: ['上一张幻灯片', '上一張投影片', '上一张投影', '上一張投影', '上一页', '上一頁', '上一张', '上一張'],
    nextChapter: ['下一章'],
    previousChapter: ['上一章'],
    times: ['次', '遍', '回']
  },
  ja: {
    chapter: ['章', '篇', '編'],
    verse: ['節'],
    to: ['から', '〜', '~'],
    toEnd: ['から最後まで', 'から終わりまで', 'から章の終わりまで', 'から最後の節まで', 'から終わりの節まで', '以降', '以下'],
    and: ['と'],
    between: ['第', 'の', '、', 'まで'],
    ordinals: [],
    numbers: inCharacters('一二三四五六七八九', '十', '百'),
    unitAfter: true,
    unspaced: true,
    nextVerse: ['次の節', '次の聖句'],
    previousVerse: ['前の節', '前の聖句'],
    nextSlide: ['次のスライド', '次のページ'],
    previousSlide: ['前のスライド', '前のページ', '一つ前のスライド'],
    nextChapter: ['次の章'],
    previousChapter: ['前の章'],
    times: ['回', '度']
  }
}

/**
 * What a number counts in ordinary preaching. Before the slash what measures,
 * "en Hechos 3 mil personas", "Daniel 5 años": the number is no chapter and no
 * verse, unless the word for one was said before it. After it what a story
 * tells of, "in Lukas 17, 10 Aussätzige": no verse, but straight after a book
 * still the chapter ("en Hechos 2 personas de todas partes"), which puts
 * nothing on the screens alone. Not a word verses open with, as sons and wives.
 */
const COUNTED_THINGS: Record<string, string> = {
  es: 'mil|millones|cientos|por ciento|años|días|noches|semanas|meses|horas|minutos|veces|siglos|dólares|euros|pesos|codos|siclos|kilómetros/personas|hombres|mujeres|almas|tribus|naciones|reinos|discípulos|apóstoles|ángeles|ancianos|profetas|sacerdotes|levitas|reyes|jueces|vírgenes|leprosos|espías|demonios|soldados|jinetes|carros|ladrones|ovejas|cabras|bueyes|vacas|camellos|caballos|cerdos|pájaros|peces|panes|canastas|cestas|tinajas|monedas|talentos|piedras|trompetas|lámparas|candeleros|sellos|copas|iglesias|plagas|mandamientos|cosas|puntos|palabras|pasos|maneras|formas|razones|claves|lecciones|principios|verdades|promesas|tipos|clases|partes|etapas|parábolas|milagros|señales|visiones|sueños|preguntas|eran',
  pt: 'mil|milhões|centenas|por cento|anos|dias|noites|semanas|meses|horas|minutos|vezes|séculos|reais|dólares|euros|côvados|siclos|quilômetros/pessoas|homens|mulheres|almas|tribos|nações|reinos|discípulos|apóstolos|anjos|anciãos|profetas|sacerdotes|levitas|reis|juízes|virgens|leprosos|espias|espiões|demônios|soldados|cavaleiros|carros|ladrões|ovelhas|cabras|bois|vacas|camelos|cavalos|porcos|pássaros|peixes|pães|cestos|talhas|moedas|talentos|pedras|trombetas|lâmpadas|candelabros|castiçais|selos|taças|igrejas|pragas|mandamentos|coisas|pontos|palavras|passos|maneiras|formas|razões|chaves|lições|princípios|verdades|promessas|tipos|partes|etapas|parábolas|milagres|sinais|visões|sonhos|perguntas|eram',
  fr: 'mille|millions|milliers|cents|pour cent|ans|années|jours|nuits|semaines|mois|heures|minutes|fois|siècles|euros|dollars|francs|coudées|sicles|kilomètres/personnes|hommes|femmes|âmes|tribus|nations|royaumes|disciples|apôtres|anges|anciens|prophètes|prêtres|sacrificateurs|lévites|rois|juges|vierges|lépreux|espions|démons|soldats|cavaliers|chars|brigands|brebis|chèvres|bœufs|vaches|chameaux|chevaux|porcs|pourceaux|oiseaux|poissons|pains|corbeilles|paniers|jarres|vases|pièces|talents|pierres|trompettes|lampes|chandeliers|sceaux|coupes|églises|plaies|commandements|choses|points|mots|paroles|étapes|façons|manières|raisons|clés|leçons|principes|vérités|promesses|types|sortes|parties|paraboles|miracles|signes|visions|songes|questions|étaient',
  de: 'tausend|Millionen|Prozent|Jahre|Jahren|Tage|Tagen|Nächte|Nächten|Wochen|Monate|Monaten|Stunden|Minuten|Uhr|Mal|Male|Jahrhunderte|Euro|Dollar|Ellen|Schekel|Kilometer/Menschen|Leute|Leuten|Personen|Männer|Männern|Frauen|Seelen|Stämme|Stämmen|Völker|Nationen|Reiche|Jünger|Jüngern|Apostel|Aposteln|Engel|Engeln|Älteste|Ältesten|Propheten|Priester|Leviten|Könige|Richter|Jungfrauen|Aussätzige|Aussätzigen|Kundschafter|Dämonen|Soldaten|Reiter|Wagen|Räuber|Schafe|Schafen|Ziegen|Rinder|Kühe|Kamele|Pferde|Schweine|Vögel|Fische|Fischen|Brote|Broten|Körbe|Krüge|Wasserkrüge|Münzen|Talente|Pfunde|Steine|Posaunen|Lampen|Leuchter|Siegel|Schalen|Gemeinden|Plagen|Gebote|Dinge|Dingen|Punkte|Worte|Schritte|Gründe|Schlüssel|Lektionen|Prinzipien|Wahrheiten|Verheißungen|Arten|Teile|Gleichnisse|Wunder|Zeichen|Visionen|Träume|Fragen|waren',
  it: 'mila|mille|milioni|per cento|anni|giorni|notti|settimane|mesi|ore|minuti|volte|secoli|euro|dollari|cubiti|sicli|chilometri/persone|uomini|donne|anime|tribù|nazioni|regni|discepoli|apostoli|angeli|anziani|profeti|sacerdoti|leviti|giudici|vergini|lebbrosi|spie|demoni|soldati|cavalieri|carri|ladroni|pecore|capre|buoi|vacche|cammelli|cavalli|porci|uccelli|pesci|pani|ceste|giare|monete|talenti|pietre|trombe|lampade|candelabri|sigilli|coppe|chiese|piaghe|comandamenti|cose|punti|parole|passi|modi|ragioni|chiavi|lezioni|principi|verità|promesse|tipi|parti|parabole|miracoli|segni|visioni|sogni|domande|erano',
  nl: 'duizend|miljoen|procent|jaar|jaren|dagen|nachten|weken|maanden|uur|minuten|keer|maal|eeuwen|euro|dollar|sikkels|kilometer/mensen|personen|mannen|vrouwen|zielen|stammen|volken|koninkrijken|discipelen|apostelen|engelen|oudsten|profeten|priesters|levieten|koningen|rechters|maagden|melaatsen|verspieders|spionnen|demonen|soldaten|ruiters|wagens|rovers|schapen|geiten|ossen|koeien|kamelen|paarden|varkens|vogels|vissen|broden|manden|watervaten|kruiken|munten|talenten|ponden|stenen|bazuinen|lampen|kandelaren|zegels|schalen|gemeenten|plagen|geboden|dingen|punten|woorden|stappen|manieren|redenen|sleutels|lessen|principes|waarheden|beloften|soorten|delen|gelijkenissen|wonderen|tekenen|visioenen|dromen|vragen|waren',
  pl: 'tysiące|tysięcy|tysiąc|miliony|milionów|procent|lat|lata|dni|nocy|noce|tygodni|tygodnie|miesięcy|miesiące|godzin|godziny|minut|minuty|razy|wieków|złotych|euro|dolarów|łokci|syklów|kilometrów/ludzi|osób|osoby|mężczyzn|kobiet|kobiety|dusz|plemion|narodów|królestw|uczniów|apostołów|aniołów|starszych|proroków|kapłanów|lewitów|królów|sędziów|panien|panny|dziewic|trędowatych|szpiegów|zwiadowców|demonów|żołnierzy|jeźdźców|rydwanów|zbójców|owiec|owce|kóz|wołów|krów|wielbłądów|koni|świń|ptaków|ryb|ryby|chlebów|chleby|koszy|kosze|stągwi|stągwie|dzbanów|monet|talentów|talenty|kamieni|kamienie|trąb|lamp|świeczników|pieczęci|czasz|kościołów|zborów|plag|plagi|przykazań|przykazania|rzeczy|punktów|punkty|słów|słowa|kroków|kroki|sposobów|sposoby|powodów|powody|kluczy|klucze|lekcji|lekcje|zasad|zasady|prawd|prawdy|obietnic|obietnice|rodzajów|części|przypowieści|cudów|znaków|znaki|wizji|snów|pytań|pytania|było|byli|były',
  ro: 'mii|mie|milioane|sute|la sută|ani|zile|nopți|săptămâni|luni|ore|minute|ori|secole|lei|euro|dolari|coți|sicli|kilometri|de mii|de ani|de zile|de nopți|de săptămâni|de luni|de ore|de minute|de ori|de secole|de lei|de euro|de dolari|de coți|de sicli|de kilometri/oameni|persoane|bărbați|femei|suflete|seminții|triburi|popoare|ucenici|apostoli|îngeri|bătrâni|proroci|profeți|preoți|leviți|împărați|regi|judecători|fecioare|leproși|iscoade|spioni|draci|demoni|soldați|ostași|călăreți|tâlhari|oi|capre|boi|vaci|cămile|cai|porci|păsări|pești|pâini|coșuri|vase|monede|talanți|pietre|trâmbițe|candele|sfeșnice|peceți|potire|biserici|urgii|plăgi|porunci|lucruri|puncte|cuvinte|pași|moduri|motive|chei|lecții|principii|adevăruri|promisiuni|făgăduințe|feluri|părți|pilde|minuni|semne|vedenii|vise|întrebări|de oameni|de persoane|de bărbați|de femei|de suflete|de ucenici|de bătrâni|de proroci|de profeți|de preoți|de ostași|de oi|de talanți|de arginți|erau',
  ru: 'тысячи|тысяч|тысяча|миллионов|миллиона|процентов|процента|лет|года|год|дней|дня|ночей|ночи|недель|недели|месяцев|месяца|часов|часа|минут|минуты|раз|раза|веков|рублей|долларов|евро|локтей|сиклей|километров/человек|человека|людей|мужчин|мужчины|женщин|женщины|душ|колен|племен|народов|царств|учеников|ученика|апостолов|ангелов|ангела|старцев|старейшин|пророков|священников|левитов|царей|царя|судей|дев|девы|прокаженных|соглядатаев|бесов|воинов|всадников|колесниц|разбойников|овец|овцы|коз|волов|коров|верблюдов|коней|свиней|птиц|рыб|рыбы|хлебов|хлеба|корзин|водоносов|сосудов|монет|талантов|таланта|камней|камня|труб|светильников|печатей|чаш|церквей|казней|заповедей|вещей|вещи|пунктов|слов|шагов|шага|способов|причин|причины|ключей|уроков|урока|принципов|истин|обещаний|видов|частей|притч|притчи|чудес|знамений|видений|снов|вопросов|были|было',
  id: 'ribu|juta|ratus|persen|tahun|hari|malam|minggu|bulan|jam|menit|kali|abad|rupiah|dolar|hasta|syikal|kilometer/orang|laki-laki|perempuan|wanita|jiwa|suku|bangsa|kerajaan|murid|rasul|malaikat|tua-tua|nabi|imam|raja|hakim|gadis|pengintai|tentara|prajurit|kereta|penyamun|ekor|domba|kambing|lembu|unta|kuda|babi|burung|ikan|roti|bakul|tempayan|keping|talenta|batu|sangkakala|pelita|kaki dian|meterai|cawan|jemaat|tulah|perintah|hal|poin|langkah|cara|alasan|kunci|pelajaran|prinsip|kebenaran|janji|jenis|bagian|perumpamaan|mujizat|tanda|penglihatan|mimpi|pertanyaan|buah|di antara',
  vi: 'ngàn|nghìn|triệu|phần trăm|năm|ngày|đêm|tuần|tháng|giờ|phút|lần|thế kỷ|đồng|đô la|cu-đê|thước|cây số/người|linh hồn|chi phái|vương quốc|môn đồ|sứ đồ|thiên sứ|trưởng lão|tiên tri|thầy tế lễ|vua|quan xét|nữ đồng trinh|trinh nữ|thám tử|quỷ|lính|tên cướp|con chiên|con cá|con heo|cái|ổ bánh|giỏ|ché|chum|đồng bạc|ta-lâng|nén|viên đá|hòn đá|cây đèn|ngọn đèn|chân đèn|hội thánh|tai vạ|điều|điểm|bước|cách|lý do|chìa khóa|bài học|nguyên tắc|lẽ thật|lời hứa|loại|phần|ẩn dụ|phép lạ|dấu lạ|câu hỏi',
  tl: 'libo|libong|milyon|porsiyento|taon|araw|gabi|linggo|buwan|oras|minuto|beses|siglo|piso|dolyar|siko|siklo|kilometro|na taon|na araw|na gabi|na linggo|na buwan|na oras|na minuto|na beses|na siglo/tao|lalaki|babae|kaluluwa|lipi|bansa|kaharian|alagad|apostol|anghel|matanda|propeta|saserdote|hari|hukom|dalaga|birhen|ketongin|espiya|demonyo|sundalo|kawal|tupa|kambing|kamelyo|kabayo|baboy|ibon|isda|tinapay|basket|bakol|tapayan|salapi|talento|bato|trumpeta|ilawan|lampara|kandelero|tatak|mangkok|iglesia|salot|utos|bagay|punto|salita|hakbang|paraan|dahilan|susi|aral|prinsipyo|pangako|uri|bahagi|talinghaga|himala|tanda|pangitain|panaginip|tanong|na tao|na lalaki|na babae|na kaluluwa|na lipi|na alagad|na apostol|na anghel|na matanda|na propeta|na saserdote|na hari|na dalaga|na birhen|na ketongin|na espiya|na sundalo|na tupa|na isda|na tinapay|na basket|na bakol|na tapayan|na talento|na bato|na trumpeta|na ilawan|na kandelero|na tatak|na mangkok|na iglesia|na salot|na utos|na bagay|na punto|na salita|na hakbang|na paraan|na dahilan|na aral|na talinghaga|na himala|na tanda|na tanong',
  // Swahili says the thing before its number, "watu 3,000".
  sw: 'elfu|milioni|asilimia',
  ko: '명|사람|년|월|일|분|시간|개|가지|살|천|만|번|마리|주간|달|개월|원|퍼센트|프로|배|세기/지파|재앙|계명|교회|항아리|제자|천사|처녀|문둥병자|나병환자',
  zh: '人|个|個|位|名|年|月|日|天|分|秒|点|點|小时|小時|件|岁|歲|千|万|萬|百|周|週|样|樣|种|種|口|只|隻|头|頭|匹|条|條|块|塊|座|支|枝|根|盏|盞|次|倍|里|肘|舍客勒|元|处|處|步|代|夜|对|對|张|張|世纪|世紀/门徒|門徒|使徒|天使|长老|長老|先知|童女',
  ja: '人|名|年|月|日|分|秒|時|つ|個|件|歳|千|万|百|週|円|種|匹|頭|羽|枚|本|回|度|倍|口|台|軒|か月|ヶ月|カ月|晩|夜|世紀|キュビト|シケル|タラント|タレント/弟子|使徒|天使|長老|預言者|部族|教会|おとめ'
}
/** What is said of a verse straight after its number, besides the commonest words: "y 17 dice". */
const SAID_OF: Record<string, string> = {
  es: 'dice dicen leemos lee leen habla hablan ensena ensenan',
  pt: 'diz dizem lemos le leem fala falam ensina ensinam',
  fr: 'dit disent lisons lit parle parlent enseigne enseignent',
  de: 'sagt sagen steht stehen lesen liest heisst heißt spricht sprechen lehrt lehren lautet',
  it: 'dice dicono leggiamo legge parla parlano insegna insegnano',
  nl: 'zegt zeggen staat staan lezen leest spreekt spreken leert',
  pl: 'mowi mowia czytamy czyta uczy ucza napisano',
  ro: 'spune spun zice zic citim citeste vorbeste vorbesc invata',
  ru: 'говорит говорят читаем читает написано учит учат сказано',
  id: 'berkata mengatakan berbunyi membaca mengajarkan tertulis',
  vi: 'noi chep doc day phan nói chép đọc dạy phán',
  tl: 'sabi sinasabi nagsasabi basahin',
  sw: 'inasema yanasema linasema tunasoma inasomeka imeandikwa'
}
/** "Of", after a number: "y 2 de ellos" is two of them, "y 17 del capítulo 3" a verse. */
const OF: Record<string, string> = { es: 'de del', pt: 'de do da dos das deles delas', fr: "de des du d d'entre", de: 'von davon', it: 'di dei delle degli del della', nl: 'van', pl: 'z ze', ro: 'din dintre de', ru: 'из', id: 'dari', vi: 'trong của cua', tl: 'sa ng', sw: 'kati ya wa wao' }

/* ------------------------------------------------------------- matching */

const PLAIN: Record<string, string> = { đ: 'd', ł: 'l', ё: 'е', ø: 'o', '’': "'", '：': ':', '～': '~', '–': '-', '—': '-', 'º': 'º', 'ª': 'ª' }

/** Lower case with the accents off, a character for a character, so a place in one is the same place in the other. */
export const plain = (text: string): string => {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const raw = text[i]!
    if (raw < '\u0080') {
      out += raw.toLowerCase()
      continue
    }
    const low = raw.toLowerCase()
    const one = low.length === 1 ? low : raw
    const mapped = PLAIN[one]
    if (mapped !== undefined) out += mapped
    // Latin letters only: a Korean syllable taken apart is several characters.
    else if (one < '\u0250' || (one >= '\u1e00' && one <= '\u1eff')) out += one.normalize('NFD')[0]!
    else out += one
  }
  return out
}

/** Lower case with the accents on. In Vietnamese they are the word: "ba" is three and "bà" is she, "Giăng" is John and "giảng" to preach. */
export const toned = (text: string): string => text.normalize('NFC').toLowerCase().replace(/[’–—]/g, (c) => PLAIN[c]!)
export const TONES = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Words of a list as one alternation, longest first; a space or hyphen in one is either, or both. */
const anyWord = (words: readonly string[], fold: (text: string) => string): string =>
  [...new Set(words.map(fold))]
    .sort((a, b) => b.length - a.length)
    .map((w) => escapeRe(w).replace(/[ -]+/g, '[\\s-]+'))
    .join('|')

interface Matcher {
  fold: (text: string) => string
  book: RegExp
  chapter: RegExp
  verse: RegExp
  /** A figure, or words that may be a number: the longest run of them in `numbers` is. */
  number: RegExp
  numbers: Map<string, number>
  /** Words a number begins with. */
  opening: Set<string>
  to: RegExp
  toEnd: RegExp
  toEndAfterFrom: RegExp
  from: RegExp
  and: RegExp
  between: RegExp
  /** Number words that name the chapter or verse after them. */
  nth: Set<string>
  /** Units that make the figure before them a count, and words that make a number one. */
  several: RegExp
  times: RegExp
  /** What a number counts that is no chapter either, then what it counts that is no verse. */
  measures: RegExp
  things: RegExp
  /** The language the lists of words are in (see goesOn). */
  base: string
  unitAfter: boolean
  unspaced: boolean
  hangul: boolean
  never: RegExp
  everyday: Set<string>
  onlyNext: Set<string>
  countsNext: Set<string>
  /** Where a reference might begin: a book, or the words for chapter and verse, or a number before them. */
  start: RegExp
  asks: Array<[RegExp, string]>
}

const NEVER = /(?!)/y
const keyOf = (text: string, fold: (text: string) => string): string => fold(text).replace(/[\s.-]+/g, ' ').trim()
const key = (text: string): string => keyOf(text, plain)

const buildMatcher = (language: string, fold = plain): Matcher | null => {
  const anyOf = (words: readonly string[]): string => anyWord(words, fold)
  const key = (text: string): string => keyOf(text, fold)
  const base = language === 'zh-hant' ? 'zh' : language
  const words = SPOKEN[base]
  if (!words) return null
  const lists = base === 'zh' ? [namesIn('zh'), namesIn('zh-hant')] : [namesIn(language)]
  const front = words.unspaced ? '' : '(?<![\\p{L}\\p{N}])'
  const back = words.unspaced ? '' : '(?![\\p{L}\\p{N}])'

  const numbers = new Map<string, number>()
  const nth = new Set<string>()
  for (let n = HIGHEST; n >= 1; n--) {
    for (const said of words.numbers?.(n) ?? []) numbers.set(key(said), n)
    for (const said of words.nth?.(n) ?? []) {
      numbers.set(key(said), n)
      nth.add(key(said))
    }
  }
  // Looked up word by word rather than matched against each of them: Russian says every number in eight cases.
  const run = "\\p{L}[\\p{L}']*(?:[\\s-]+\\p{L}[\\p{L}']*){0,6}"
  const wordsForNumbers = !numbers.size ? '' : words.unspaced ? `|(?:${anyOf([...numbers.keys()])})` : `|${run}`
  // Not the front of "3.000": no chapter has a verse 000, or 500.
  const number = `(?:\\d{1,3}(?!\\d|[.,\\s](?:0\\d\\d|17[7-9]|1[89]\\d|[2-9]\\d\\d)(?!\\d))${wordsForNumbers})`
  const unit = (list: string[]): string => `(?:${anyOf(list)})${back}`
  const chapter = unit(words.chapter)
  const verse = unit(words.verse)

  /** A name as it may be written: Korean with a space in it (고린도 전서), Vietnamese with its hyphens left out (Rôma). */
  const nameOf = (name: string): string => {
    if (language === 'ko' && name.length > 2) return [...fold(name)].map(escapeRe).join('\\s?')
    if (language === 'vi') return escapeRe(fold(name)).replace(/-/g, '[\\s-]*').replace(/ +/g, '[\\s-]+')
    return anyOf([name])
  }
  const chapterNext = `(?=\\s*[第제]?\\s*${number}\\s*(?:${anyOf(words.chapter)}|[:：]))`
  const patterns: Array<{ source: string; length: number }> = []
  for (const names of lists) {
    names.forEach((forms, i) => {
      // "Das dritte Kapitel des Johannesevangeliums": German's own ending for "of".
      for (const form of forms.flatMap((name) => (/(?:brief|evangelium)$/.test(name) ? [name, `${name}s`, `${name}es`] : [name]))) {
        const group = (name: string): string => `(?<b${patterns.length}_${i + 1}>${nameOf(name)})`
        const numbered = /^([1-5])\.?\s+(.+)$/.exec(form)
        if (!numbered) {
          const titled = words.titles?.length ? `(?:(?:${anyOf(words.titles)})\\.?\\s+)?` : ''
          const person = form.endsWith('+')
          patterns.push({ source: `${titled}${group(person ? form.slice(0, -1) : form)}${person ? chapterNext : ''}`, length: form.length })
          continue
        }
        const n = Number(numbered[1])
        const said = anyOf([numbered[1]!, ...(words.ordinals[n - 1] ?? [])])
        const letters = words.letters?.length ? `(?:(?:${anyOf(words.letters)})\\.?\\s+){0,6}` : ''
        // A numbered book is always the longer reading: "1 Juan" is never "Juan" with a 1 before it.
        patterns.push({ source: `(?:${said})\\.?[\\s-]*${letters}${group(numbered[2]!)}`, length: 100 + form.length })
        const after = words.after?.[n - 1]
        if (after) patterns.push({ source: `${group(numbered[2]!)}\\s+(?:${anyOf(after)})`, length: 100 + form.length })
      }
    })
  }
  const book = patterns.sort((a, b) => b.length - a.length).map((p) => p.source).join('|')
  const u = (source: string, flags = 'yu'): RegExp => new RegExp(source, flags)
  const leading = words.unspaced
    ? `${number}\\s*(?:${chapter}|${verse})`
    : words.unitAfter
      ? `(?:\\d{1,3}(?!\\d)\\.?\\s*${nth.size ? '|(?:\\p{L}+[\\s-]+){1,4}' : ''})(?:${chapter}|${verse})|${chapter}|${verse}`
      : `${chapter}|${verse}`
  return {
    fold,
    book: u(`(?:${book})${back}`),
    chapter: u(chapter),
    verse: u(verse),
    number: u(number),
    numbers,
    opening: new Set([...numbers.keys()].map((said) => said.split(' ')[0]!)),
    to: u(`(?:(?:${anyOf(words.to)})${back}|-)`),
    toEnd: words.toEnd?.length ? u(`(?:${anyOf(words.toEnd)})${back}`) : NEVER,
    toEndAfterFrom: words.toEndAfterFrom?.length ? u(`(?:${anyOf(words.toEndAfterFrom)})${back}`) : NEVER,
    from: words.from?.length ? u(`(?:${anyOf(words.from)})${back}`) : NEVER,
    and: u(`(?:${anyOf(words.and)})${back}`),
    between: words.between.length ? u(`(?:${anyOf(words.between)})${back}`) : NEVER,
    nth,
    several: words.several?.length ? u(`(?:${anyOf(words.several)})${back}`) : NEVER,
    times: words.times?.length ? u(`\\s*(?:${anyOf(words.times)})${back}`) : NEVER,
    measures: u(`[\\s-]*(?:${anyOf(COUNTED_THINGS[base]!.split('/')[0]!.split('|'))})${back}`),
    things: u(`[\\s-]*(?:${anyOf(COUNTED_THINGS[base]!.split(/[|/]/))})${back}`),
    base,
    unitAfter: words.unitAfter === true,
    unspaced: words.unspaced === true,
    hangul: language === 'ko',
    never: words.never?.length ? u(anyOf(words.never), 'gu') : /(?!)/g,
    everyday: new Set((words.everyday ?? []).map(key)),
    onlyNext: new Set((words.onlyNext ?? []).map(key)),
    countsNext: new Set((words.countsNext ?? []).map(key)),
    start: u(`${front}(?:(?:${book})${back}|${leading})`, 'gu'),
    asks: [
      [u(`${front}(?:${anyOf(words.nextVerse ?? [])})${back}`, 'gu'), 'next verse'],
      [u(`${front}(?:${anyOf(words.previousVerse ?? [])})${back}`, 'gu'), 'previous verse'],
      [u(`${front}(?:${anyOf(words.nextSlide ?? [])})${back}`, 'gu'), 'next slide'],
      [u(`${front}(?:${anyOf(words.previousSlide ?? [])})${back}`, 'gu'), 'previous slide'],
      [u(`${front}(?:${anyOf(words.nextChapter ?? [])})${back}`, 'gu'), 'next chapter'],
      [u(`${front}(?:${anyOf(words.previousChapter ?? [])})${back}`, 'gu'), 'previous chapter']
    ]
  }
}

const matchers = new Map<string, Matcher | null>()
const matcherFor = (language: string, text: string): Matcher | null => {
  // Typed without its accents, Vietnamese is read without them.
  const tones = language === 'vi' && TONES.test(text)
  const name = tones ? 'vi, toned' : language
  if (!matchers.has(name)) matchers.set(name, buildMatcher(language, tones ? toned : plain))
  return matchers.get(name) ?? null
}

const at = (re: RegExp, s: string, pos: number): number => {
  re.lastIndex = pos
  return re.exec(s) ? re.lastIndex : -1
}

const bookAt = (m: Matcher, s: string, pos: number): { index: number; end: number } | null => {
  m.book.lastIndex = pos
  const hit = m.book.exec(s)
  if (!hit) return null
  const group = Object.entries(hit.groups ?? {}).find(([, v]) => v !== undefined)
  return group ? { index: Number(group[0].split('_')[1]), end: m.book.lastIndex } : null
}

interface Said {
  value: number
  end: number
  /** In words, not figures. */
  word: boolean
  /** The third, not three. */
  nth: boolean
}

const numberAt = (m: Matcher, s: string, pos: number): Said | null => {
  m.number.lastIndex = pos
  const hit = m.number.exec(s)
  if (!hit) return null
  let end = m.number.lastIndex
  const word = !/^\d/.test(hit[0])
  let said = keyOf(hit[0], m.fold)
  if (word && !m.unspaced) {
    if (!m.opening.has(said.split(' ')[0]!)) return null
    // The most of the words that make one number: "veintiocho" of "veintiocho y sabemos".
    let length = hit[0].length
    while (!m.numbers.has(said)) {
      const cut = hit[0].slice(0, length).search(/[\s-]+[^\s-]*$/)
      if (cut <= 0) return null
      length = cut
      said = keyOf(hit[0].slice(0, length), m.fold)
    }
    end = pos + length
  }
  // "El versículo dos veces": how often, not which. After a colon it is the verse, whatever its words begin with.
  if (s[pos - 1] !== ':' && at(m.times, s, end) >= 0) return null
  const value = word ? m.numbers.get(said) : Number(hit[0])
  return value === undefined ? null : { value, end, word, nth: word && m.nth.has(said) }
}

/** What follows a count of verses in Chinese: 三节经文 is three verses, 十节课 and 3节英语课 lessons. */
const COUNTED = /^\s*(?:\p{Script=Han}{0,4}(?:课|課)|经文|經文|圣经|聖經|文章|信息|课|課|歌|诗|詩|道理|讲章|講章)/u

/**
 * Whether a number before the word for chapter or verse says how many, or
 * "this" one, and not which: "zwei Verse", "два стиха", 三节经文. A number word
 * of one syllable is another word more often than not: 구절 is "a passage" and
 * not "9절", 이 절 "this verse", 사장 the head of a company, 下一节 "the next".
 */
const countsThem = (m: Matcher, s: string, from: number, number: Said, unit: number, end: number, before: { book: boolean; seen: number; inWords: boolean }): boolean => {
  const ordinal = /[第제]\s*$/.test(s.slice(Math.max(0, from - 2), from))
  if (!m.unspaced) {
    if (number.word) return !number.nth
    if (s[number.end] === '.') return false
    if (at(m.several, s, unit) >= 0) return true
    // "2 стиха" is two of them, "со 2 стиха" from the second.
    const last = number.value % 10
    return last >= 2 && last <= 4 && !/^1[2-4]$/.test(String(number.value)) && /^(?:главы|стиха)$/.test(s.slice(unit, end)) && !/(?:^|\s)(?:со?|от|до|из|после|конца|начала|середины)\s+$/.test(s.slice(0, from))
  }
  if (ordinal) return false
  const said = s.slice(from, number.end)
  if (/^\p{Script=Hangul}$/u.test(said)) return unit > number.end || !(before.seen ? before.inWords : before.book)
  if (before.seen || before.book) return s.startsWith(s.slice(from, end), end)
  return said === '一' || COUNTED.test(s.slice(end))
}

/**
 * Whether the word for verse from `pos` to `end` is that. A "v." with no book
 * before it is another word: "século V", "im Jahre 9 v. Chr.", "eine V 2".
 */
const isVerseWord = (m: Matcher, s: string, pos: number, end: number, book: boolean): boolean => {
  if (end - pos === 1 && !book) return false
  const word = s.slice(pos, end)
  if (!m.onlyNext.has(word) && !m.countsNext.has(word)) return true
  const next = numberAt(m, s, at(/[\s.]*/y, s, end))
  return m.onlyNext.has(word) ? next !== null : !next?.word
}

/**
 * Whether the number ending at `end` counts what comes after it (see
 * COUNTED_THINGS). Not a word with a capital, which the verse read out begins
 * with; German gives every noun one.
 */
const isCounted = (m: Matcher, text: string, s: string, end: number, afterChapter: boolean): boolean => {
  if (at(afterChapter ? m.things : m.measures, s, end) < 0) return false
  return m.base === 'de' || !/^[\s-]*\p{Lu}/u.test(text.slice(end, end + 8))
}

/**
 * Whether the words after `end`, the end of a number that "and" put after a
 * verse, are the sentence going on or the verse itself, and not what the
 * number counts: "y 17 dice", "y 17 Porque de tal manera", but "y 3 cosas" and
 * "y 2 de ellos". `text` is `s` with its capitals.
 */
const goesOn = (m: Matcher, text: string, s: string, end: number): boolean => {
  if (m.unspaced) return !/^\p{L}/u.test(s.slice(end))
  const next = /^\s+(\p{L}[\p{L}\p{M}']*)/u.exec(s.slice(end))
  if (!next) return true
  const from = end + next[0].length - next[1]!.length
  const word = folded(next[1]!)
  if (OF[m.base]?.split(' ').includes(next[1]!)) {
    // Of a chapter, or a book, or "of this" one.
    let pos = end
    for (let words = 0; words < 5; words++) {
      pos = at(/[\s,]*/y, s, pos)
      if (bookAt(m, s, pos) || at(m.chapter, s, pos) >= 0 || at(m.verse, s, pos) >= 0) return true
      const past = at(/[\p{L}\p{M}']+/uy, s, pos)
      if (past < 0) break
      pos = past
    }
    return false
  }
  if (isCommonIn(m.base, word) || SAID_OF[m.base]?.split(' ').includes(next[1]!)) return true
  // German gives every noun a capital, so there it says nothing.
  return m.base !== 'de' && /\p{Lu}/u.test(text[from]!)
}

const GAP = /[\s,.:;，。、：]*/y

type Part = 'chapter' | 'verse'
const PSALMS = 19

/**
 * One reference from `from`, in English; null when there is none there. `book`
 * is the one it opened with, if it did.
 */
const readReference = (m: Matcher, text: string, s: string, from: number, book: { index: number; end: number } | null): { text: string; end: number; counted?: number } | null => {
  let i = book ? book.end : from
  let out = book ? BOOKS[book.index - 1]!.name : ''
  let end = -1
  let good = ''
  let pending: Part | null = null
  let seen = 0
  let wordAlone = false
  let chapter = 0
  let verse = 0
  let link = ''
  let inWords = false
  let ranged = false
  let first: Said | null = null
  const keep = (): void => {
    good = out
    end = i
  }
  for (;;) {
    const gapEnd = at(GAP, s, i)
    const gap = s.slice(i, gapEnd)
    const colon = gap.includes(':')
    // "3:16", "3,16" and "3, 16" are all chapter and verse, as each language writes them.
    const between = seen === 0 ? (/[,.]/.test(gap) && gap.trim() ? `${gap.trim()[0]} ` : ' ') : gap
    let pos = gapEnd

    // Never the number of the next book's name: "Juan 3:16, 1 Juan 4:8". But "capítulo 3 de Juan" is a chapter of John.
    if (seen > 0 && !pending && bookAt(m, s, pos)) break

    const chapterWord = at(m.chapter, s, pos)
    const verseWord = chapterWord >= 0 ? -1 : at(m.verse, s, pos)
    if (!pending && (chapterWord >= 0 || verseWord >= 0) && !m.unspaced) {
      if (verseWord >= 0 && !isVerseWord(m, s, pos, verseWord, Boolean(book))) break
      pending = chapterWord >= 0 ? 'chapter' : 'verse'
      i = chapterWord >= 0 ? chapterWord : verseWord
      out += `${out ? (/[,.]/.test(gap) ? `${gap.trim()[0]} ` : ' ') : ''}${link ? `${link} ` : ''}${pending}`
      link = ''
      // The word with nothing after it yet, which the next words may finish.
      if (book) keep()
      continue
    }

    const number = numberAt(m, s, pos)
    if (number) {
      let part = pending
      let past = number.end
      if (!part && m.unitAfter) {
        const gapUnit = at(/\.?\s*/y, s, number.end)
        const c = colon ? -1 : at(m.chapter, s, gapUnit)
        const after = c >= 0 ? -1 : at(m.verse, s, gapUnit)
        const v = after - gapUnit === 1 && !book && !m.unspaced ? -1 : after
        // "Johannes drei Vers vier": the word is the next number's, and three the chapter.
        const next = v >= 0 && seen === 0 && book && !m.unspaced
        if ((c >= 0 || v >= 0) && !next && countsThem(m, s, pos, number, gapUnit, Math.max(c, v), { book: Boolean(book), seen, inWords })) {
          if (seen === 0) return null
          break
        }
        // One syllable on its own is another word: the 이 of 다니엘이 이 이상을 is not a two.
        if (m.hangul && number.word && c < 0 && v < 0 && number.end - pos === 1) break
        if (c >= 0) [part, past] = ['chapter', c]
        // "Psalm 23 Vers 4": the word belongs to the number after it.
        else if (v >= 0 && (m.unspaced || seen > 0 || !book)) [part, past] = ['verse', v]
      }
      if (!part && !colon && (isCounted(m, text, s, number.end, chapter > 0) || (link === 'and' && !goesOn(m, text, s, number.end)))) {
        if (seen === 0 && book) return { text: '', end: number.end, counted: pos }
        break
      }
      if (link) {
        out += link === 'and' ? ` and ${part && !pending ? `${part} ` : ''}` : pending ? ' ' : part === 'chapter' ? ' to chapter ' : ' to '
      } else if (pending) out += ' '
      else if (part) out += `${out ? (/,/.test(gap) ? ', ' : ' ') : ''}${part} `
      else if (seen === 0) out += out ? between : ''
      else if (chapter && !verse) out += /[,.:：，]/.test(gap) ? ':' : ' '
      else if (gap === '.' || /^,\s*$/.test(gap) || /^，$/.test(gap)) out += ','
      // A number after the verse with only a space, or a sentence's end, before it is not part of the reference.
      else break
      out += String(number.value)
      if (part === 'verse' || (!part && chapter && !verse)) verse = verse || number.value
      else if (!link) chapter = number.value
      wordAlone = seen === 0 && number.word && !part
      if (seen > 0) wordAlone = false
      first ??= number
      inWords = number.word
      seen += 1
      pending = null
      link = ''
      i = past
      keep()
      continue
    }
    if (pending && !m.unspaced) {
      const skip = at(m.between, s, pos)
      if (skip < 0) break
      i = skip
      continue
    }

    if (verse && !link) {
      const rest = at(m.toEnd, s, pos) >= 0 ? at(m.toEnd, s, pos) : ranged ? at(m.toEndAfterFrom, s, pos) : -1
      if (rest >= 0) {
        out += ' to the end'
        i = rest
        keep()
        break
      }
    }
    // "De la versetul 3": from it, though "la" alone is up to it.
    const opens = link ? -1 : at(m.from, s, pos)
    if (opens >= 0) {
      ranged = true
      i = opens
      continue
    }
    if (seen > 0 && !link) {
      const to = at(m.to, s, pos)
      const and = to >= 0 ? -1 : at(m.and, s, pos)
      if (to >= 0 || and >= 0) {
        link = to >= 0 ? 'to' : 'and'
        i = to >= 0 ? to : and
        continue
      }
    }
    const skip = at(m.between, s, pos)
    if (skip < 0) break
    i = skip
  }
  if (end < 0 || (seen === 0 && !book)) return null

  // "versículo 16 del capítulo 3 de Juan", "capítulo 3 de Juan": the book said last goes first.
  if (!book) {
    let pos = at(/\s*/y, s, end)
    for (let words = 0; words < 5; words++) {
      const named = bookAt(m, s, pos)
      if (named) {
        const next = at(GAP, s, named.end)
        if (chapter && !numberAt(m, s, next) && at(m.chapter, s, next) < 0) {
          const name = BOOKS[named.index - 1]!.name
          return { text: `${name} chapter ${chapter}${verse ? ` verse ${/verse (\d+(?: to \d+)?)/.exec(good)?.[1] ?? verse}` : ''}`, end: named.end }
        }
        break
      }
      const word = /[\p{L}]+\s+/uy
      word.lastIndex = pos
      if (at(m.between, s, pos) < 0 && !/^(?:libro|evangelio|livro|evangelho|livre|evangile|vangelo|epistola|carta)\s/.test(s.slice(pos))) break
      if (!word.exec(s)) break
      pos = word.lastIndex
    }
  }
  // "Первый стих" on its own is the first verse of whatever is being read, as "the first verse" is.
  if (!book && seen === 1 && first?.nth && first.value === 1) return null
  // "Juan dos veces": a number in words after a name, with nothing more, is not a chapter. A psalm's is.
  return wordAlone && book?.index !== PSALMS ? null : { text: good, end }
}

/* --------------------------------------------- what English would misread */

/** An invisible join, put in a short word that is an English book's abbreviation, so it is not read as one. */
const JOIN = '\u2060'
const SHORT_ALIASES = aliasKeys().filter((a) => /^[a-z]{2,4}$/.test(a))
const MISREAD = new RegExp(`(?<![\\p{L}\\p{N}])(${SHORT_ALIASES.join('|')})(?=[^\\p{L}\\p{N}]+(?:\\d|one\\b|six\\b|ten\\b|chapter\\b|verse\\b))`, 'giu')
/** English numbers, and its "to" between two of them, that are other words elsewhere: "ten" in Polish and Dutch, "four" in French. */
const MISCOUNTED = /(?<![\p{L}\p{N}])(?:ten|four|to(?=\s+\d))(?![\p{L}\p{N}])/giu
/** A word that would be the number of the book after it: "i Jana" is "and John". */
const NUMERAL = /(?<![\p{L}\p{N}])i{1,3}(?=\.?\s+$)/iu

/** The words between the references: "le 3 mars" is not Leviticus 3. Tagalog is spoken with English in it, so its numbers may be English ones. */
const guarded = (text: string, language: string): string => {
  const apart = (word: string): string => `${word[0]}${JOIN}${word.slice(1)}`
  const names = text.replace(MISREAD, apart).replace(NUMERAL, apart)
  return language === 'tl' ? names : names.replace(MISCOUNTED, apart)
}

/**
 * "I Juan" is 1 John, but "i Jana" is "and John" in Polish and "i Corinzi"
 * "the Corinthians" in Italian: only a capital is the numeral, written here as
 * a figure. In Polish one that opens a sentence is "And", unless it is "I List".
 */
const withNumerals = (text: string, folded: string, language: string): string =>
  folded.replace(/(?<![\p{L}\p{N}])i(?=\.?\s+\p{L})/gu, (i: string, at: number) =>
    text[at] !== 'I' || (language === 'pl' && /(?:^|[.!?…])[\s"„”]*$/.test(text.slice(0, at)) && !/^i\.?\s+(?:list|ksieg)/.test(folded.slice(at))) ? i : '1'
  )

/** Text the invisible joins are taken back out of, to be shown. */
export const withoutJoins = (text: string): string => (text.includes(JOIN) ? text.split(JOIN).join('') : text)

/** "Los números 1, 3 y 5": the name of a book in small letters, with nothing said of a chapter or a verse. */
const isEveryday = (m: Matcher, said: string, name: string, english: string): boolean =>
  m.everyday.has(keyOf(name, m.fold)) && !/\p{Lu}/u.test(said.slice(0, name.length)) && !/ (?:chapter|verse) /.test(english) && !/\d\s*:\s*\d/.test(said)

/** Stand for what was asked while the references are read: private characters, one for each of a matcher's `asks`. */
const ASKED = 0xe000
const ASKS = /[\ue000-\ue005]/g

/**
 * `given`, in `language`, with its references in English. Unchanged for English,
 * and for a language with no names here.
 */
export const referencesInEnglish = (given: string, language: string | undefined): string => {
  const named = namedLanguage(language)
  // A PDF, and a file named on a Mac, write é as an e with the accent after it.
  const raw = named ? given.normalize('NFC') : given
  const m = named && raw ? matcherFor(named, raw) : null
  if (!m) return raw
  // What asks for the next or the one before goes first, or 下一节 is read as a verse 1 with a 下 before it.
  let text = raw
  m.asks.forEach(([ask], i) => {
    const seen = m.fold(text)
    let marked = ''
    let from = 0
    for (const hit of seen.matchAll(ask)) {
      marked += text.slice(from, hit.index) + String.fromCharCode(ASKED + i)
      from = hit.index + hit[0].length
    }
    text = marked + text.slice(from)
  })
  const s = withNumerals(text, m.fold(text), named!).replace(m.never, (word: string) => '\u0001'.repeat(word.length))
  let out = ''
  let last = 0
  // A number that follows a reference and was left out of it, "Luke 17, 10 leprosos", is not for the English reader to put in.
  const between = (from: number, to?: number): string => {
    const words = guarded(m.unspaced && to !== undefined ? text.slice(from, to).replace(/[第제]\s*$/, '') : text.slice(from, to), named!)
    return from > 0 ? words.replace(/^[\s,.:;-]*(?=\d)/, (gap: string) => `${gap}${JOIN}`) : words
  }
  m.start.lastIndex = 0
  for (;;) {
    const hit = m.start.exec(s)
    if (!hit) break
    const book = bookAt(m, s, hit.index)
    const read = readReference(m, text, s, hit.index, book)
    if (!read || (book && isEveryday(m, text.slice(hit.index, read.end), s.slice(hit.index, book.end), read.text))) {
      m.start.lastIndex = hit.index + 1
      continue
    }
    // 第五节 is "verse 5", the 第 with it.
    const before = between(last, hit.index)
    out += before
    if (read.counted !== undefined) {
      // "Daniel 5 años": held apart from its number, or English reads the name the two languages share.
      out += `${text.slice(hit.index, read.counted)}${JOIN}${text.slice(read.counted, read.end)}`
      last = read.end
      m.start.lastIndex = read.end
      continue
    }
    if (m.unspaced && before && !/\s$/.test(before)) out += ' '
    out += read.text
    if (m.unspaced && read.end < text.length && !/^[\s.,;:!?]/.test(text.slice(read.end))) out += ' '
    last = read.end
    m.start.lastIndex = read.end
  }
  out += between(last)
  return out.replace(ASKS, (mark: string) => m.asks[mark.charCodeAt(0) - ASKED]![1])
}

/* -------------------------------------------------- typed and written */

const ROMAN = ['i', 'ii', 'iii', 'iv', 'v']
/** What may stand on the number of a book: "1ª Juan", "1er Samuel", "2e Koningen", "1-е Коринфянам". */
const NUMBER_ENDS = '(?:[ªº°]|\\.|\\s*-?\\s*(?:a|o|e|er|re|ere|ère|me|eme|ème|ste|de|я|е|ое|ая|й)(?=[\\s.]))'
const NUMBER_END = new RegExp(`^([1-5])${NUMBER_ENDS}`, 'iu')

/** A book's name to compare: its number first and in figures ("I Juan", "1ª Juan" and "1. Juan" are one), then the letters. */
const nameKey = (raw: string, fold: (text: string) => string): string =>
  fold(
    raw
      .trim()
      .replace(/^(i{1,3}|iv|v)(?=[\s.])/i, (roman) => String(ROMAN.indexOf(roman.toLowerCase()) + 1))
      .replace(NUMBER_END, '$1 ')
      .normalize('NFKC')
  ).replace(/[^\p{L}\p{M}\p{N}]/gu, '')

const listsOf = (language: string): string[] => (language.startsWith('zh') ? ['zh', 'zh-hant'] : [language])
const withoutMark = (name: string): string => name.replace('+', '')

/** The books by what is typed for them: with its accents ("Jó" is Job and "Jo" John), then without; the name, then its short form. */
const typedNames = new Map<string, Array<Map<string, number>>>()
const typedNamesOf = (language: string): Array<Map<string, number>> => {
  const ready = typedNames.get(language)
  if (ready) return ready
  const maps = [(text: string) => text.toLowerCase(), folded].flatMap((fold) =>
    [namesIn, shortNamesIn].map((names) => {
      const map = new Map<string, number>()
      for (const list of listsOf(language)) {
        names(list).forEach((forms, i) => {
          for (const form of forms) if (!map.has(nameKey(withoutMark(form), fold))) map.set(nameKey(withoutMark(form), fold), i + 1)
        })
      }
      return map
    })
  )
  typedNames.set(language, maps)
  return maps
}

/**
 * A reference typed in a language, in English: each way it may be read, the
 * likeliest first. The book is written in full, shortened as that language's
 * Bibles shorten it ("Joh 3,16", "Ин 3:16", "요 3:16"), or begun ("Roma 8").
 * `begun` false keeps the last for a chapter and verse, when the text may be no reference at all.
 */
export const typedReadings = (raw: string, language: string, begun = true): string[] => {
  const text = raw.replace(/[ªº°]/g, '. ').normalize('NFKC').trim()
  const m = matcherFor(language, text)
  if (!m) return []
  const s = m.fold(text)
  // The name ends at the first figure, or at the word for chapter: "Jn cap. 3".
  let cut = /^[1-5](?=\D)/.test(s) ? 1 : 0
  while (cut < s.length && !/\d/.test(s[cut]!) && !(cut > 0 && !/\p{L}/u.test(s[cut - 1]!) && at(m.chapter, s, cut) >= 0)) cut++
  // 요한1서 and 约翰1书 have their number inside them.
  cut += /^[1-3]\s*[서书書]/.exec(text.slice(cut))?.[0].length ?? 0
  const name = text.slice(0, cut)
  const rest = text.slice(cut)
  const out: string[] = []
  const add = (book: number | undefined): void => {
    if (!book || !/\d/.test(rest)) return
    const read = referencesInEnglish(`${namesIn(language)[book - 1]![0]} ${rest}`, language)
    if (!out.includes(read)) out.push(read)
  }
  const [whole, short, plainly, shortly] = typedNamesOf(language) as [Map<string, number>, Map<string, number>, Map<string, number>, Map<string, number>]
  const typed = nameKey(name, (t) => t.toLowerCase())
  const start = nameKey(name, folded)
  if (start) for (const book of [whole.get(typed), short.get(typed), plainly.get(start), shortly.get(start)]) add(book)
  const said = referencesInEnglish(text, language)
  if (said !== text && !out.includes(said)) out.push(said)
  if (start.replace(/^[1-5]/, '').length >= 2 && (begun || /^\d{1,3}\s*[:.,]\s*\d/.test(rest))) {
    add([...plainly].filter(([key]) => key.startsWith(start)).map(([, book]) => book).sort((a, b) => a - b)[0])
  }
  return out
}

/** Where a full stop parts chapter and verse. German's is a date: "Am 3.12." is not Amos. */
const FULL_STOP = new Set(['es', 'pt', 'fr', 'it', 'nl', 'ro', 'id'])
const NOT_A_TIME = '(?!\\d|\\s*(?:h|hs|hrs|uhr|uur|am|pm|[ap]\\.\\s?m)(?!\\p{L}))'
const writtenNames = new Map<string, RegExp | null>()

const writtenNamesOf = (language: string): RegExp | null => {
  if (writtenNames.has(language)) return writtenNames.get(language)!
  const forms = new Set<string>()
  for (const list of listsOf(language)) {
    for (const form of [...namesIn(list), ...shortNamesIn(list)].flat()) {
      const name = withoutMark(form).replace(/^[1-5]\.?\s+/, '')
      forms.add(name).add(name.toUpperCase())
    }
  }
  const any = [...forms].sort((a, b) => b.length - a.length).map(escapeRe).join('|')
  const unspaced = SPOKEN[language.startsWith('zh') ? 'zh' : language]?.unspaced
  const front = unspaced ? '(?:(?<![\\p{L}\\p{N}])|(?<=[参參见見读讀看引及和与與]))' : '(?<![\\p{L}\\p{N}])'
  const verse = `\\d{1,3}\\s*(?:[:：${FULL_STOP.has(language) ? ',.' : ','}]\\s*\\d{1,3}${NOT_A_TIME}${FULL_STOP.has(language) ? '(?!\\.\\d)' : ''}|[장편章篇])`
  const re = any ? new RegExp(`${front}((?:(?:[1-5]|I{1,3}|IV|V)(?:${NUMBER_ENDS}|(?=[\\s\\p{L}]))\\s*)?(?:${any}))\\.?\\s*(?=${verse})`, 'gu') : null
  writtenNames.set(language, re)
  return re
}

/**
 * Text written in a language, as on a slide, with its references in English.
 * On paper the books are shortened, "Jn 3:16", and numbered "II Timoteo",
 * which nobody says aloud and `referencesInEnglish` leaves alone.
 */
export const writtenInEnglish = (given: string, language: string | undefined = heard): string => {
  const named = namedLanguage(language)
  if (!named || !given) return given
  const text = given.normalize('NFC')
  const re = writtenNamesOf(named)
  const [whole, short] = typedNamesOf(named) as [Map<string, number>, Map<string, number>]
  const full = !re
    ? text
    : text.replace(re, (all: string, name: string) => {
        const typed = nameKey(name, (t) => t.toLowerCase())
        const book = whole.get(typed) ?? short.get(typed)
        return book ? `${namesIn(named)[book - 1]![0]} ` : all
      })
  return referencesInEnglish(full, named)
}

/** A typed reference put into English from whichever language it is in, tried one at a time; null when it is in none. */
export const typedInEnglish = (text: string, reads: (english: string) => boolean): string | null => {
  for (const language of NAMED_LANGUAGES) {
    const english = referencesInEnglish(text.trim(), language)
    if (english !== text.trim() && reads(english)) return english
  }
  return null
}

/** A book by its name in any language, as a Bible's file gives it: its place in the canon, or 0. */
export const bookInAnyLanguage = (name: string): { index: number; language: string } | null => {
  const wanted = key(name)
  if (!wanted) return null
  for (const language of NAMED_LANGUAGES) {
    const index = namesIn(language).findIndex((forms) => forms.some((form) => key(form.replace('+', '')) === wanted))
    if (index >= 0) return { index: index + 1, language }
  }
  return null
}

/* ----------------------------------------------------- the service's own */

let heard: string | undefined
/** The language the service is preached in (Settings → Transcription): its references, and its common words. */
export const setHeardLanguage = (language: string | undefined): void => {
  if (language === heard) return
  heard = language
  const named = namedLanguage(language)
  const numbers = named ? SPOKEN[named]?.numbers : undefined
  setServiceWords(named, numbers ? Array.from({ length: 100 }, (_, i) => numbers(i + 1)).flat() : [])
}
/** The language the service is preached in, as `setHeardLanguage` was last told. */
export const heardLanguage = (): string | undefined => heard
/**
 * A number, and what is said before one called out to a reader ("sí,
 * diecinueve"), each as a pattern, in the service's language. Null in
 * English, and where chapter and verse are said after the number and a
 * number alone is neither.
 */
export const calledAs = (n: number): { number: string; yes: string } | null => {
  const words = heard ? SPOKEN[namedLanguage(heard) ?? ''] : undefined
  if (!words?.numbers || !words.yes) return null
  return { number: [String(n), ...words.numbers(n)].map((said) => escapeRe(plain(said))).join('|'), yes: words.yes.map((said) => escapeRe(plain(said))).join('|') }
}

/** Each way a number is said in a language, and the least number that begins the same way: "acht" and "achtzehn". */
const growing = new Map<string, Map<string, number | null>>()
const growingIn = (language: string): Map<string, number | null> => {
  const ready = growing.get(language)
  if (ready) return ready
  const said = numbersSaid(language, HIGHEST)
    .map(([word, n]): [string, number] => [key(word), n])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
  const out = new Map<string, number | null>()
  said.forEach(([word, n], i) => {
    let least = out.get(word) ?? null
    for (let k = i + 1; k < said.length && said[k]![0].startsWith(word); k++) if (said[k]![1] !== n) least = Math.min(least ?? HIGHEST, said[k]![1])
    out.set(word, least)
  })
  growing.set(language, out)
  return out
}

/**
 * What the number `raw` ends on may still become while its words are coming
 * in: the least verse it could be the front of, "acht" of "achtzehn" and
 * "vinte" of "vinte e um", or 0 for any, where the word for chapter or verse
 * has yet to follow ("3장 1" of "3장 16절"). Null when it is whole, or there is
 * none; undefined in English, which has a rule of its own.
 */
export const mayBecome = (raw: string): number | null | undefined => {
  const named = namedLanguage(heard)
  const words = named ? SPOKEN[named === 'zh-hant' ? 'zh' : named] : undefined
  if (!named || !words) return undefined
  const text = plain(raw.normalize('NFKC')).trimEnd()
  if (words.unspaced || named === 'ko') return /[\d一二三四五六七八九十百零〇两兩일이삼사오육칠팔구십백]$/.test(text) ? 0 : null
  const figures = /(?<!\d)(\d{1,2})$/.exec(text)?.[1]
  if (figures) return Number(figures) * 10 <= HIGHEST ? Number(figures) * 10 : null
  const forms = growingIn(named)
  const last = key(text.slice(-60)).split(' ')
  for (let from = Math.max(0, last.length - 5); from < last.length; from++) {
    const least = forms.get(last.slice(from).join(' '))
    if (least !== undefined) return least
  }
  return null
}

/** The ways the numbers one to `highest` are said in a language, each with its number. */
export const numbersSaid = (language: string, highest: number): Array<[string, number]> => {
  const words = SPOKEN[language]
  return Array.from({ length: highest }, (_, i) => i + 1).flatMap((n) => [...(words?.numbers?.(n) ?? []), ...(words?.nth?.(n) ?? [])].map((said): [string, number] => [said, n]))
}
/** `text` heard in the service, or written on its slides, with its references in English. */
export const heardInEnglish = (text: string): string => referencesInEnglish(text, heard)
