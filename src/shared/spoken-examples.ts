/**
 * What the app gives people as something to say, in the language they preach
 * in: each is heard as written (tests/unit/asked-languages.test.ts says them
 * all), so one that is changed here has to be one the app hears.
 */
import { baseLanguage } from './languages'

export interface SpokenExamples {
  nextVerse: string
  previousVerse: string
  nextChapter: string
  goToVerse: string
  jumpToVerse: string
  nextSlide: string
  previousSlide: string
  clearScreen: string
  /** Asked of the desk, by whoever is preaching. */
  asksSlide: string
  asksPassage: string
  /** A Bible version named as it is read from, and the name it would be installed under. */
  inVersion: string
  version: string
  reference: string
  referenceInWords: string
  /** To search for. In the Synodal the shepherd's psalm is the 22nd. */
  psalm: string
}

const ENGLISH: SpokenExamples = {
  nextVerse: 'next verse',
  previousVerse: 'previous verse',
  nextChapter: 'next chapter',
  goToVerse: 'go to verse 5',
  jumpToVerse: 'jump to verse 16',
  nextSlide: 'next slide',
  previousSlide: 'previous slide',
  clearScreen: 'clear screen',
  asksSlide: 'next slide please',
  asksPassage: 'can we have Romans 8',
  inVersion: 'in the New Living Translation',
  version: 'New Living Translation',
  reference: 'John 3:16',
  referenceInWords: 'Romans chapter 8 verse 28',
  psalm: 'Psalm 23'
}

export const SPOKEN_EXAMPLES: Record<string, SpokenExamples> = {
  en: ENGLISH,
  es: {
    nextVerse: 'siguiente versículo',
    previousVerse: 'versículo anterior',
    nextChapter: 'siguiente capítulo',
    goToVerse: 'ir al versículo 5',
    jumpToVerse: 'saltar al versículo 16',
    nextSlide: 'siguiente diapositiva',
    previousSlide: 'diapositiva anterior',
    clearScreen: 'limpiar pantalla',
    asksSlide: 'siguiente diapositiva, por favor',
    asksPassage: 'pongan Romanos 8',
    inVersion: 'en la Nueva Traducción Viviente',
    version: 'Nueva Traducción Viviente',
    reference: 'Juan 3:16',
    referenceInWords: 'Romanos capítulo 8 versículo 28',
    psalm: 'Salmo 23'
  },
  pt: {
    nextVerse: 'próximo versículo',
    previousVerse: 'versículo anterior',
    nextChapter: 'próximo capítulo',
    goToVerse: 'ir para o versículo 5',
    jumpToVerse: 'pular para o versículo 16',
    nextSlide: 'próximo slide',
    previousSlide: 'slide anterior',
    clearScreen: 'limpar tela',
    asksSlide: 'próximo slide, por favor',
    asksPassage: 'podemos ver Romanos 8',
    inVersion: 'na Nova Versão Internacional',
    version: 'Nova Versão Internacional',
    reference: 'João 3:16',
    referenceInWords: 'Romanos capítulo 8 versículo 28',
    psalm: 'Salmo 23'
  },
  fr: {
    nextVerse: 'verset suivant',
    previousVerse: 'verset précédent',
    nextChapter: 'chapitre suivant',
    goToVerse: 'aller au verset 5',
    jumpToVerse: 'passer au verset 16',
    nextSlide: 'diapositive suivante',
    previousSlide: 'diapositive précédente',
    clearScreen: 'effacer l’écran',
    asksSlide: 'diapositive suivante s’il vous plaît',
    asksPassage: 'on peut lire Romains 8',
    inVersion: 'dans la version Louis Segond',
    version: 'Louis Segond',
    reference: 'Jean 3:16',
    referenceInWords: 'Romains chapitre 8 verset 28',
    psalm: 'Psaume 23'
  },
  de: {
    nextVerse: 'nächster Vers',
    previousVerse: 'vorheriger Vers',
    nextChapter: 'nächstes Kapitel',
    goToVerse: 'gehe zu Vers 5',
    jumpToVerse: 'springe zu Vers 16',
    nextSlide: 'nächste Folie',
    previousSlide: 'vorherige Folie',
    clearScreen: 'Bildschirm leeren',
    asksSlide: 'nächste Folie bitte',
    asksPassage: 'können wir Römer 8 haben',
    inVersion: 'in der Elberfelder Übersetzung',
    version: 'Elberfelder',
    reference: 'Johannes 3,16',
    referenceInWords: 'Römer Kapitel 8 Vers 28',
    psalm: 'Psalm 23'
  },
  it: {
    nextVerse: 'prossimo versetto',
    previousVerse: 'versetto precedente',
    nextChapter: 'prossimo capitolo',
    goToVerse: 'vai al versetto 5',
    jumpToVerse: 'passa al versetto 16',
    nextSlide: 'prossima diapositiva',
    previousSlide: 'diapositiva precedente',
    clearScreen: 'pulisci lo schermo',
    asksSlide: 'prossima diapositiva, per favore',
    asksPassage: 'possiamo avere Romani 8',
    inVersion: 'nella Nuova Riveduta',
    version: 'Nuova Riveduta',
    reference: 'Giovanni 3:16',
    referenceInWords: 'Romani capitolo 8 versetto 28',
    psalm: 'Salmo 23'
  },
  nl: {
    nextVerse: 'volgende vers',
    previousVerse: 'vorige vers',
    nextChapter: 'volgende hoofdstuk',
    goToVerse: 'ga naar vers 5',
    jumpToVerse: 'spring naar vers 16',
    nextSlide: 'volgende dia',
    previousSlide: 'vorige dia',
    clearScreen: 'scherm leegmaken',
    asksSlide: 'volgende dia graag',
    asksPassage: 'kunnen we Romeinen 8 zien',
    inVersion: 'in de Statenvertaling',
    version: 'Statenvertaling',
    reference: 'Johannes 3:16',
    referenceInWords: 'Romeinen hoofdstuk 8 vers 28',
    psalm: 'Psalm 23'
  },
  pl: {
    nextVerse: 'następny werset',
    previousVerse: 'poprzedni werset',
    nextChapter: 'następny rozdział',
    goToVerse: 'przejdź do wersetu 5',
    jumpToVerse: 'skocz do wersetu 16',
    nextSlide: 'następny slajd',
    previousSlide: 'poprzedni slajd',
    clearScreen: 'wyczyść ekran',
    asksSlide: 'następny slajd, proszę',
    asksPassage: 'poprosimy Rzymian 8',
    inVersion: 'w Biblii Gdańskiej',
    version: 'Biblia Gdańska',
    reference: 'Jana 3:16',
    referenceInWords: 'Rzymian rozdział 8 werset 28',
    psalm: 'Psalm 23'
  },
  ro: {
    nextVerse: 'versetul următor',
    previousVerse: 'versetul anterior',
    nextChapter: 'capitolul următor',
    goToVerse: 'mergi la versetul 5',
    jumpToVerse: 'sari la versetul 16',
    nextSlide: 'diapozitivul următor',
    previousSlide: 'diapozitivul anterior',
    clearScreen: 'șterge ecranul',
    asksSlide: 'diapozitivul următor, vă rog',
    asksPassage: 'putem citi Romani 8',
    inVersion: 'în Noua Traducere Românească',
    version: 'Noua Traducere Românească',
    reference: 'Ioan 3:16',
    referenceInWords: 'Romani capitolul 8 versetul 28',
    psalm: 'Psalmul 23'
  },
  ru: {
    nextVerse: 'следующий стих',
    previousVerse: 'предыдущий стих',
    nextChapter: 'следующая глава',
    goToVerse: 'перейти к стиху 5',
    jumpToVerse: 'перейди к стиху 16',
    nextSlide: 'следующий слайд',
    previousSlide: 'предыдущий слайд',
    clearScreen: 'очистить экран',
    asksSlide: 'следующий слайд, пожалуйста',
    asksPassage: 'покажите Римлянам 8',
    inVersion: 'в Синодальном переводе',
    version: 'Синодальный перевод',
    reference: 'Иоанна 3:16',
    referenceInWords: 'Римлянам глава 8 стих 28',
    psalm: 'Псалом 22'
  },
  ko: {
    nextVerse: '다음 절',
    previousVerse: '이전 절',
    nextChapter: '다음 장',
    goToVerse: '5절로 가 주세요',
    jumpToVerse: '16절로 이동',
    nextSlide: '다음 슬라이드',
    previousSlide: '이전 슬라이드',
    clearScreen: '화면 지우기',
    asksSlide: '다음 슬라이드로 넘겨 주세요',
    asksPassage: '로마서 8장 보여 주세요',
    inVersion: '새번역 성경으로',
    version: '새번역',
    reference: '요한복음 3장 16절',
    referenceInWords: '로마서 8장 28절',
    psalm: '시편 23편'
  },
  zh: {
    nextVerse: '下一节',
    previousVerse: '上一节',
    nextChapter: '下一章',
    goToVerse: '跳到第5节',
    jumpToVerse: '转到第16节',
    nextSlide: '下一张',
    previousSlide: '上一张',
    clearScreen: '清除屏幕',
    asksSlide: '请放下一张',
    asksPassage: '请放罗马书第8章',
    inVersion: '新译本是这样说的',
    version: '新译本',
    reference: '约翰福音 3:16',
    referenceInWords: '罗马书第8章第28节',
    psalm: '诗篇 23'
  },
  ja: {
    nextVerse: '次の節',
    previousVerse: '前の節',
    nextChapter: '次の章',
    goToVerse: '5節に移動',
    jumpToVerse: '16節に行きましょう',
    nextSlide: '次のスライド',
    previousSlide: '前のスライド',
    clearScreen: '画面を消して',
    asksSlide: '次のスライドをお願いします',
    asksPassage: 'ローマ8章を出してください',
    inVersion: '新共同訳で',
    version: '新共同訳',
    reference: 'ヨハネ3章16節',
    referenceInWords: 'ローマ8章28節',
    psalm: '詩篇23篇'
  },
  vi: {
    nextVerse: 'câu tiếp theo',
    previousVerse: 'câu trước',
    nextChapter: 'chương tiếp theo',
    goToVerse: 'chuyển đến câu 5',
    jumpToVerse: 'nhảy đến câu 16',
    nextSlide: 'trang chiếu tiếp theo',
    previousSlide: 'trang chiếu trước',
    clearScreen: 'xóa màn hình',
    asksSlide: 'xin chuyển trang chiếu',
    asksPassage: 'cho xem Rô-ma 8',
    inVersion: 'trong Bản Dịch Mới',
    version: 'Bản Dịch Mới',
    reference: 'Giăng 3:16',
    referenceInWords: 'Rô-ma chương 8 câu 28',
    psalm: 'Thi-thiên 23'
  },
  id: {
    nextVerse: 'ayat berikutnya',
    previousVerse: 'ayat sebelumnya',
    nextChapter: 'pasal berikutnya',
    goToVerse: 'lanjut ke ayat 5',
    jumpToVerse: 'lompat ke ayat 16',
    nextSlide: 'slide berikutnya',
    previousSlide: 'slide sebelumnya',
    clearScreen: 'bersihkan layar',
    asksSlide: 'tolong slide berikutnya',
    asksPassage: 'tolong buka Roma 8',
    inVersion: 'dalam Terjemahan Baru',
    version: 'Terjemahan Baru',
    reference: 'Yohanes 3:16',
    referenceInWords: 'Roma pasal 8 ayat 28',
    psalm: 'Mazmur 23'
  },
  tl: { ...ENGLISH, reference: 'Juan 3:16', referenceInWords: 'Roma kabanata 8 talata 28', psalm: 'Awit 23' },
  sw: {
    nextVerse: 'mstari unaofuata',
    previousVerse: 'mstari uliotangulia',
    nextChapter: 'sura inayofuata',
    goToVerse: 'nenda mstari wa 5',
    jumpToVerse: 'ruka hadi mstari wa 16',
    nextSlide: 'slaidi inayofuata',
    previousSlide: 'slaidi iliyotangulia',
    clearScreen: 'futa skrini',
    asksSlide: 'slaidi inayofuata tafadhali',
    asksPassage: 'tupate Warumi 8',
    inVersion: 'katika Neno: Bibilia Takatifu',
    version: 'Neno: Bibilia Takatifu',
    reference: 'Yohana 3:16',
    referenceInWords: 'Warumi sura ya 8 mstari wa 28',
    psalm: 'Zaburi 23'
  }
}

export const spokenExamples = (language: string): SpokenExamples => SPOKEN_EXAMPLES[baseLanguage(language)] ?? ENGLISH
