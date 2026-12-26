/**
 * What the room asks the desk for, in every language the app is in.
 *
 * The rules are the English ones, measured on recorded services
 * (requests-heard.test.ts); asked.ts puts what is said in another language
 * into the English they read. So each language is asked here for the same
 * things, and the same things that are not requests are said in it: a prayer,
 * somebody quoted, a sermon about a passage.
 *
 * Every phrase the app shows people to say (shared/spoken-examples.ts) is said
 * too: one that is not heard has no place on the screen.
 */
import { afterAll, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { ProgramContent, ServiceItem, Verse, VerseRef } from '../../src/shared/types'
import { defaultSettings, textSlide } from '../../src/shared/defaults'
import { SPOKEN_EXAMPLES } from '../../src/shared/spoken-examples'
import { APP_LANGUAGES } from '../../src/shared/i18n'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { parseReferences } from '../../src/main/services/bible/parser'
import { slideRequests } from '../../src/main/services/director/deck'
import { asAsked } from '../../src/main/services/transcription/asked'
import { read, type World } from '../../src/main/services/transcription/requests/grammar'
import { asNamed, versionNamedIn } from '../../src/main/services/transcription/version-names'
import { createVoiceCommands } from '../../src/main/services/transcription/voice'

afterAll(() => setHeardLanguage('en'))

/* ------------------------------------------------------------- the desk */

const chapterHas = (ref: VerseRef): boolean => {
  const book = bookByIndex(ref.bookIndex ?? -1) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return false
  return !ref.verse || (ref.verse >= 1 && ref.verse <= verseCount(book.index, ref.chapter))
}
const verse = (chapter: number, n: number): Verse =>
  ({ ref: `Psalms ${chapter}:${n}`, bookIndex: 19, book: 'Psalms', chapter, verse: n, text: 'the words of that verse', translation: 'KJV' }) as Verse

const passage: World['live'] = { kind: 'scripture', ref: { book: 'Psalms', bookIndex: 19, chapter: 24, verse: 3 }, verses: [verse(24, 3)], translation: 'KJV' }
const slide = { kind: 'slide', content: { type: 'slide', itemId: 'deck', slideIndex: 1 } } as unknown as World['live']

const world = (over: Partial<World> = {}): World => ({
  live: passage,
  liveIsOurs: true,
  liveAt: 0,
  history: [{ kind: 'scripture', content: { type: 'scripture', verses: [verse(24, 3)], ref: 'Psalms 24:3', translation: 'KJV' }, at: 999_000 }] as unknown as World['history'],
  recentRefs: [],
  installed: [{ id: 'KJV', name: 'King James Version' }],
  defaultTranslation: 'KJV',
  chapterHas,
  verseText: () => 'the words of that verse',
  singing: false,
  now: 1_000_000,
  ...over
})

/** What a sentence is taken to ask for, in short: "Romans 8", "verse 5", "next slide". */
const asks = (said: string, over: Partial<World> = {}): string => {
  const text = asAsked(said)
  const found = read(text, text, world(over))
  if (!found) return 'nothing'
  const i = found.intent
  if (i.do === 'show-ref') return `${i.ref.book} ${i.ref.chapter}${i.ref.endVerse ? '' : `:${i.ref.verse}`}`
  if (i.do === 'verse-goto') return `verse ${i.verse}`
  if (i.do === 'verse-step' || i.do === 'slide-step') return `${i.delta > 0 ? 'next' : 'previous'} ${i.do === 'verse-step' ? 'verse' : 'slide'}`
  if (i.do === 'song') return `song ${i.title}`
  return i.do
}

/** Voice commands with Psalm 24:3 up, or a slide: what each phrase does to the screens. */
const command = (said: string, up: 'verse' | 'slide'): string => {
  const settings = defaultSettings()
  settings.hotkeys.voiceSlideControl = { key: '', enabled: true }
  const item: ServiceItem = { id: 'deck', kind: 'presentation', name: 'Deck', color: '#fff', slides: [textSlide('one'), textSlide('two'), textSlide('three')], tags: [], createdAt: 0, updatedAt: 0 }
  let did = 'nothing'
  const content: ProgramContent =
    up === 'verse'
      ? ({ type: 'scripture', verses: [verse(24, 3)], ref: 'Psalms 24:3', translation: 'KJV' } as ProgramContent)
      : ({ type: 'slide', itemId: 'deck', slideIndex: 1, slide: item.slides[1] } as unknown as ProgramContent)
  const ctx = {
    settings: () => settings,
    toast: () => undefined,
    services: {
      library: { getItem: () => item },
      bible: { verses: (_t: string, ref: VerseRef) => [verse(ref.chapter, ref.verse ?? 1)] },
      program: {
        state: () => ({ content }),
        clear: () => void (did = 'cleared'),
        show: (next: ProgramContent) => {
          did = next.type === 'scripture' ? next.verses[0]!.ref : next.type === 'slide' ? `slide ${next.slideIndex + 1}` : next.type
          return true
        }
      }
    }
  } as unknown as ServiceContext
  createVoiceCommands(ctx).handle(asAsked(said))
  return did
}

/* ----------------------------------------------------- what is on screen */

describe('the phrases the app shows people to say', () => {
  it('has some for every language the app is in', () => {
    expect(Object.keys(SPOKEN_EXAMPLES).sort()).toEqual(APP_LANGUAGES.map((l) => l.value).sort())
  })

  it.each(Object.entries(SPOKEN_EXAMPLES))('hears every one in %s', (language, say) => {
    setHeardLanguage(language)
    expect(command(say.nextVerse, 'verse')).toBe('Psalms 24:4')
    expect(command(say.previousVerse, 'verse')).toBe('Psalms 24:2')
    expect(command(say.nextChapter, 'verse')).toBe('Psalms 25:1')
    expect(command(say.goToVerse, 'verse')).toBe('Psalms 24:5')
    expect(command(say.jumpToVerse, 'verse')).toBe('Psalms 24:16')
    expect(command(say.nextSlide, 'slide')).toBe('slide 3')
    expect(command(say.previousSlide, 'slide')).toBe('slide 1')
    expect(command(say.clearScreen, 'slide')).toBe('cleared')
    expect(asks(`${say.asksSlide}.`, { live: slide })).toBe('next slide')
    expect(slideRequests(asAsked(`${say.asksSlide}.`)).map((r) => r.kind)).toEqual(['next'])
    expect(asks(`${say.asksPassage}?`)).toBe('Romans 8')
    expect(parseReferences(heardInEnglish(say.reference))).toMatchObject([{ book: 'John', chapter: 3, verse: 16 }])
    expect(parseReferences(heardInEnglish(say.referenceInWords))).toMatchObject([{ book: 'Romans', chapter: 8, verse: 28 }])
    if (language !== 'en') expect(versionNamedIn(asNamed(say.inVersion), 0, [{ id: 'KJV', name: 'King James Version' }, { id: 'SAID', name: say.version }])?.id).toBe('SAID')
  })
})

/* ------------------------------------------------------- what is asked */

/** The same things asked for in each language, over a verse or, marked, over a slide. */
const ASKED: Record<string, Array<[said: string, wants: string, over?: 'slide']>> = {
  es: [
    ['¿Podemos tener Romanos 8, por favor?', 'Romans 8'],
    ['Hermanos de multimedia, Juan 3:16.', 'John 3:16'],
    ['Vamos al versículo 5.', 'verse 5'],
    ['Empecemos en el versículo 9.', 'verse 9'],
    ['El siguiente versículo, por favor.', 'next verse'],
    ['Vuelvan a ponerlo, por favor.', 'restore'],
    ['Pasemos a la siguiente diapositiva.', 'next slide', 'slide'],
    ['¿Puede el coro cantar Cuán Grande Es Él?', 'song cuán grande es él']
  ],
  pt: [
    ['Podemos ver Romanos 8?', 'Romans 8'],
    ['Pessoal da mídia, João 3:16.', 'John 3:16'],
    ['Vamos para o versículo 5.', 'verse 5'],
    ['O próximo versículo, por favor.', 'next verse'],
    ['Coloquem de novo, por favor.', 'restore'],
    ['O coral pode cantar Porque Ele Vive?', 'song porque ele vive']
  ],
  fr: [
    ['On peut lire Romains 8 ?', 'Romans 8'],
    ['Allons au verset 5.', 'verse 5'],
    ["Le verset suivant, s'il vous plaît.", 'next verse'],
    ["Remettez-le, s'il vous plaît.", 'restore'],
    ['Commençons au verset 9.', 'verse 9'],
    ['La chorale peut chanter À Toi la gloire ?', 'song à toi la gloire']
  ],
  de: [
    ['Können wir Römer 8 haben?', 'Romans 8'],
    ['Gehen wir zu Vers 5.', 'verse 5'],
    ['Können wir den nächsten Vers sehen?', 'next verse'],
    ['Zeigt es bitte noch einmal.', 'restore'],
    ['Fangen wir bei Vers 9 an.', 'verse 9'],
    ['Kann der Chor Großer Gott wir loben dich singen?', 'song großer gott wir loben dich']
  ],
  it: [
    ['Possiamo avere Romani 8?', 'Romans 8'],
    ['Andiamo al versetto 5.', 'verse 5'],
    ['Il prossimo versetto, per favore.', 'next verse'],
    ['Rimettetelo, per favore.', 'restore']
  ],
  nl: [
    ['Kunnen we Romeinen 8 zien?', 'Romans 8'],
    ['We gaan naar vers 5.', 'verse 5'],
    ['Volgende vers alstublieft.', 'next verse'],
    ['Zet het nog eens terug, alstublieft.', 'restore']
  ],
  pl: [
    ['Poprosimy Rzymian 8.', 'Romans 8'],
    ['Przejdźmy do wersetu 5.', 'verse 5'],
    ['Następny werset, proszę.', 'next verse'],
    ['Pokażcie to jeszcze raz, proszę.', 'restore'],
    ['Zacznijmy od wersetu 9.', 'verse 9']
  ],
  ro: [
    ['Putem citi Romani 8?', 'Romans 8'],
    ['Să mergem la versetul 5.', 'verse 5'],
    ['Versetul următor, vă rog.', 'next verse'],
    ['Puneți-l din nou, vă rog.', 'restore']
  ],
  ru: [
    ['Покажите Римлянам 8.', 'Romans 8'],
    ['Перейдём к пятому стиху.', 'verse 5'],
    ['Следующий стих, пожалуйста.', 'next verse'],
    ['Верните это, пожалуйста.', 'restore']
  ],
  ko: [
    ['로마서 8장 보여 주세요.', 'Romans 8'],
    ['5절로 가 주세요.', 'verse 5'],
    ['다음 절 부탁드립니다.', 'next verse'],
    ['다시 띄워 주세요.', 'restore'],
    ['성가대가 주 하나님 지으신 모든 세계를 불러 주세요.', 'song 주 하나님 지으신 모든 세계']
  ],
  zh: [
    ['请显示罗马书第八章。', 'Romans 8'],
    ['请跳到第五节。', 'verse 5'],
    ['请放下一节。', 'next verse'],
    ['请再放一次。', 'restore']
  ],
  ja: [
    ['ローマ8章を出してください。', 'Romans 8'],
    ['5節に行きましょう。', 'verse 5'],
    ['次の節をお願いします。', 'next verse'],
    ['もう一度出してください。', 'restore']
  ],
  vi: [
    ['Cho xem Rô-ma 8.', 'Romans 8'],
    ['Chuyển đến câu 5.', 'verse 5'],
    ['Câu tiếp theo, xin vui lòng.', 'next verse'],
    ['Chiếu lại câu đó, xin vui lòng.', 'restore']
  ],
  id: [
    ['Tolong buka Roma 8.', 'Romans 8'],
    ['Mari kita ke ayat 5.', 'verse 5'],
    ['Ayat berikutnya, tolong.', 'next verse'],
    ['Tolong tampilkan lagi.', 'restore']
  ],
  tl: [
    ['Can we have Romans 8?', 'Romans 8'],
    ['Punta tayo sa talata 5.', 'verse 5'],
    ['Next verse po.', 'next verse'],
    ['Pakibalik po.', 'restore']
  ],
  sw: [
    ['Tupate Warumi 8.', 'Romans 8'],
    ['Twende kwenye mstari wa 5.', 'verse 5'],
    ['Mstari unaofuata, tafadhali.', 'next verse'],
    ['Rudisha tena, tafadhali.', 'restore']
  ]
}

describe('what the desk is asked for', () => {
  it.each(Object.entries(ASKED))('is heard in %s', (language, cases) => {
    setHeardLanguage(language)
    const wrong = cases.flatMap(([said, wants, over]) => {
      const got = asks(said, over ? { live: slide } : {})
      return got === wants ? [] : [`${said} -> ${got}, not ${wants} (read as: ${asAsked(said)})`]
    })
    if (wrong.length) throw new Error(wrong.join('\n'))
  })
})

/* --------------------------------------------------- what is not asked */

/** A prayer, somebody quoted, a sermon on a passage, and a call to open Bibles: none is a request, over a verse or a slide. */
const NOT_ASKED: Record<string, string[]> = {
  es: ['Padre, te pedimos que nos muestres Romanos 8 en el nombre de Jesús.', 'Él me dijo: pongan Romanos 8.', 'Podemos ver en Romanos 8 que Dios es bueno.', 'El siguiente versículo nos dice que Dios es amor.', 'Dios me puso en este lugar.', 'La próxima semana vamos a orar.'],
  pt: ['Pai, te pedimos que nos mostres Romanos 8 em nome de Jesus.', 'Ele me disse: coloquem Romanos 8.', 'Podemos ver em Romanos 8 que Deus é bom.', 'O próximo versículo diz que Deus é amor.', 'Na próxima semana vamos orar.'],
  fr: ['Seigneur, nous te prions de nous montrer Romains 8 au nom de Jésus.', 'Il m’a dit : mettez Romains 8.', 'On peut voir dans Romains 8 que Dieu est bon.', 'Le verset suivant nous dit que Dieu est amour.', 'La semaine prochaine nous allons prier.'],
  de: ['Vater, wir bitten dich, zeige uns Römer 8 im Namen Jesu.', 'Er sagte zu mir: Zeigt Römer 8.', 'Wir können in Römer 8 sehen, dass Gott gut ist.', 'Der nächste Vers sagt, dass Gott Liebe ist.', 'Nächste Woche wollen wir beten.'],
  it: ['Signore, ti preghiamo di mostrarci Romani 8 nel nome di Gesù.', 'Mi disse: mettete Romani 8.', 'Possiamo vedere in Romani 8 che Dio è buono.', 'Il prossimo versetto dice che Dio è amore.', 'La prossima settimana pregheremo.'],
  nl: ['Vader, wij bidden u, laat ons Romeinen 8 zien in Jezus naam.', 'Hij zei tegen mij: laat Romeinen 8 zien.', 'We kunnen in Romeinen 8 zien dat God goed is.', 'Het volgende vers zegt dat God liefde is.', 'Volgende week gaan we bidden.'],
  pl: ['Ojcze, prosimy Cię, pokaż nam Rzymian 8 w imię Jezusa.', 'Powiedział mi: pokażcie Rzymian 8.', 'Możemy zobaczyć w Rzymian 8, że Bóg jest dobry.', 'Następny werset mówi, że Bóg jest miłością.', 'W następnym tygodniu będziemy się modlić.'],
  ro: ['Doamne, te rugăm să ne arăți Romani 8 în numele lui Isus.', 'Mi-a spus: puneți Romani 8.', 'Putem vedea în Romani 8 că Dumnezeu este bun.', 'Versetul următor ne spune că Dumnezeu este dragoste.', 'Săptămâna viitoare ne vom ruga.'],
  ru: ['Отец, мы просим Тебя, покажи нам Римлянам 8 во имя Иисуса.', 'Он сказал мне: покажите Римлянам 8.', 'Мы можем увидеть в Римлянам 8, что Бог благ.', 'Следующий стих говорит, что Бог есть любовь.', 'На следующей неделе мы будем молиться.'],
  ko: ['하나님 아버지, 로마서 8장의 말씀을 보여 주시옵소서. 예수님의 이름으로 기도합니다.', '그가 저에게 로마서 8장을 보여 달라고 말했습니다.', '로마서 8장에서 하나님은 선하시다는 것을 볼 수 있습니다.', '다음 절은 하나님은 사랑이라고 말합니다.', '다음 주에 기도하겠습니다.'],
  zh: ['天父，求你让我们看见罗马书第八章，奉耶稣的名。', '他对我说：请放罗马书第八章。', '我们可以在罗马书第八章看到神是良善的。', '下一节说神就是爱。', '下个星期我们要祷告。'],
  ja: ['天のお父様、ローマ8章を見せてください。イエス様の御名によって。', '彼は私に「ローマ8章を出して」と言いました。', 'ローマ8章で神様が良い方であることが分かります。', '次の節は神は愛だと言っています。', '来週祈りましょう。'],
  vi: ['Lạy Cha, xin cho chúng con thấy Rô-ma 8, nhân danh Chúa Giê-xu.', 'Anh ấy nói với tôi: cho xem Rô-ma 8.', 'Chúng ta có thể thấy trong Rô-ma 8 rằng Đức Chúa Trời là tốt lành.', 'Câu tiếp theo nói rằng Đức Chúa Trời là tình yêu.', 'Tuần tới chúng ta sẽ cầu nguyện.'],
  id: ['Bapa, kami mohon tunjukkanlah Roma 8 kepada kami dalam nama Yesus.', 'Dia berkata kepada saya: tampilkan Roma 8.', 'Kita bisa melihat dalam Roma 8 bahwa Tuhan itu baik.', 'Ayat berikutnya mengatakan bahwa Allah adalah kasih.', 'Minggu depan kita akan berdoa.'],
  tl: ['Ama namin, ipakita mo sa amin ang Roma 8 sa pangalan ni Hesus.', 'Sinabi niya sa akin: ipakita ang Roma 8.', 'Makikita natin sa Roma 8 na mabuti ang Diyos.', 'Ang susunod na talata ay nagsasabi na ang Diyos ay pag-ibig.', 'Sa susunod na linggo ay mananalangin tayo.'],
  sw: ['Baba, tunakuomba utuonyeshe Warumi 8 katika jina la Yesu.', 'Aliniambia: onyesha Warumi 8.', 'Tunaweza kuona katika Warumi 8 kwamba Mungu ni mwema.', 'Mstari unaofuata unasema kwamba Mungu ni upendo.', 'Wiki ijayo tutaomba.']
}

describe('what only sounds like asking', () => {
  it.each(Object.entries(NOT_ASKED))('is left alone in %s', (language, sentences) => {
    setHeardLanguage(language)
    const taken = sentences.flatMap((said) => {
      const over = [asks(said), asks(said, { live: slide }), command(said, 'verse'), command(said, 'slide'), ...slideRequests(asAsked(said)).map((r) => r.kind)].filter((x) => x !== 'nothing')
      return over.length ? [`${said} -> ${over.join(', ')} (read as: ${asAsked(said)})`] : []
    })
    if (taken.length) throw new Error(taken.join('\n'))
  })
})
