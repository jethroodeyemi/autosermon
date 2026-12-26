/**
 * The parts of a service by what a church calls them, in every language the
 * app is in. A name the app does not know is only timed: no song is followed
 * through "Alabanza" and no verse is listened for in "Predicación".
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP_LANGUAGES, setLanguage } from '../../src/shared/i18n'
import { headsSongs, namesAnnouncements } from '../../src/shared/service-names'
import { segmentKind, type SegmentKind } from '../../src/shared/types'

/** An order of service in each language, as one is printed. */
const SHEETS: Record<string, Array<[string, SegmentKind]>> = {
  es: [
    ['Oración de apertura', 'prayer'],
    ['Bienvenida y anuncios', 'welcome'],
    ['Alabanza y adoración', 'praise'],
    ['Lectura bíblica', 'reading'],
    ['Testimonios', 'testimony'],
    ['Ofrendas y diezmos', 'offering'],
    ['Acción de gracias', 'thanksgiving'],
    ['Predicación', 'word'],
    ['La Palabra', 'word'],
    ['Santa Cena', 'communion'],
    ['Presentación de niños', 'specials'],
    ['Oración final', 'closing'],
    ['Bendición y despedida', 'closing']
  ],
  pt: [
    ['Oração inicial', 'prayer'],
    ['Boas-vindas e avisos', 'welcome'],
    ['Louvor e adoração', 'praise'],
    ['Leitura bíblica', 'reading'],
    ['Testemunhos', 'testimony'],
    ['Dízimos e ofertas', 'offering'],
    ['Ação de graças', 'thanksgiving'],
    ['Pregação', 'word'],
    ['Ministração da Palavra', 'word'],
    ['Santa Ceia', 'communion'],
    ['Apresentação de crianças', 'specials'],
    ['Encerramento', 'closing'],
    ['Oração final e bênção', 'closing']
  ],
  fr: [
    ["Prière d'ouverture", 'prayer'],
    ['Accueil et annonces', 'welcome'],
    ['Louange et adoration', 'praise'],
    ['Lecture de la Bible', 'reading'],
    ['Témoignages', 'testimony'],
    ['Offrandes et dîmes', 'offering'],
    ['Actions de grâce', 'thanksgiving'],
    ['Prédication', 'word'],
    ['Message', 'word'],
    ['Sainte Cène', 'communion'],
    ["Présentation d'enfants", 'specials'],
    ['Bénédiction finale', 'closing'],
    ['Chorale', 'praise']
  ],
  de: [
    ['Eingangsgebet', 'prayer'],
    ['Begrüßung und Ankündigungen', 'welcome'],
    ['Lobpreis und Anbetung', 'praise'],
    ['Eingangslied', 'praise'],
    ['Schriftlesung', 'reading'],
    ['Zeugnis', 'testimony'],
    ['Kollekte', 'offering'],
    ['Erntedank', 'thanksgiving'],
    ['Predigt', 'word'],
    ['Abendmahl', 'communion'],
    ['Kindersegnung', 'specials'],
    ['Schlussgebet und Segen', 'closing'],
    ['Fürbitten', 'prayer']
  ],
  it: [
    ['Preghiera di apertura', 'prayer'],
    ['Benvenuto e annunci', 'welcome'],
    ['Lode e adorazione', 'praise'],
    ['Lettura biblica', 'reading'],
    ['Testimonianze', 'testimony'],
    ['Offerte e decime', 'offering'],
    ['Ringraziamento', 'thanksgiving'],
    ['Predicazione', 'word'],
    ['Santa Cena', 'communion'],
    ['Presentazione dei bambini', 'specials'],
    ['Preghiera finale', 'closing'],
    ['Benedizione', 'closing']
  ],
  nl: [
    ['Openingsgebed', 'prayer'],
    ['Welkom en mededelingen', 'welcome'],
    ['Aanbidding', 'praise'],
    ['Zang', 'praise'],
    ['Schriftlezing', 'reading'],
    ['Getuigenis', 'testimony'],
    ['Collecte', 'offering'],
    ['Dankzegging', 'thanksgiving'],
    ['Preek', 'word'],
    ['Avondmaal', 'communion'],
    ['Opdragen van kinderen', 'specials'],
    ['Zegen', 'closing'],
    ['Slotlied', 'closing']
  ],
  pl: [
    ['Modlitwa na rozpoczęcie', 'prayer'],
    ['Powitanie i ogłoszenia', 'welcome'],
    ['Uwielbienie', 'praise'],
    ['Pieśń', 'praise'],
    ['Czytanie Pisma', 'reading'],
    ['Świadectwa', 'testimony'],
    ['Ofiara', 'offering'],
    ['Dziękczynienie', 'thanksgiving'],
    ['Kazanie', 'word'],
    ['Wieczerza Pańska', 'communion'],
    ['Poświęcenie dzieci', 'specials'],
    ['Błogosławieństwo', 'closing'],
    ['Zakończenie', 'closing']
  ],
  ro: [
    ['Rugăciune de deschidere', 'prayer'],
    ['Bun venit și anunțuri', 'welcome'],
    ['Laudă și închinare', 'praise'],
    ['Citirea Bibliei', 'reading'],
    ['Mărturii', 'testimony'],
    ['Dărnicie', 'offering'],
    ['Mulțumire', 'thanksgiving'],
    ['Predică', 'word'],
    ['Cina Domnului', 'communion'],
    ['Binecuvântare de copii', 'closing'],
    ['Rugăciune de încheiere', 'closing'],
    ['Cântare', 'praise']
  ],
  ru: [
    ['Молитва', 'prayer'],
    ['Приветствие и объявления', 'welcome'],
    ['Прославление и поклонение', 'praise'],
    ['Чтение Библии', 'reading'],
    ['Свидетельства', 'testimony'],
    ['Пожертвования', 'offering'],
    ['Благодарение', 'thanksgiving'],
    ['Проповедь', 'word'],
    ['Причастие', 'communion'],
    ['Посвящение детей', 'specials'],
    ['Заключительная молитва', 'closing'],
    ['Благословение', 'closing']
  ],
  ko: [
    ['대표 기도', 'prayer'],
    ['환영과 광고', 'welcome'],
    ['찬양과 경배', 'praise'],
    ['성경 봉독', 'reading'],
    ['간증', 'testimony'],
    ['헌금', 'offering'],
    ['추수감사', 'thanksgiving'],
    ['설교', 'word'],
    ['성찬식', 'communion'],
    ['유아 축복', 'specials'],
    ['축도', 'closing'],
    ['폐회 기도', 'closing']
  ],
  zh: [
    ['祷告', 'prayer'],
    ['欢迎和报告', 'welcome'],
    ['敬拜赞美', 'praise'],
    ['读经', 'reading'],
    ['见证', 'testimony'],
    ['奉献', 'offering'],
    ['感恩', 'thanksgiving'],
    ['讲道', 'word'],
    ['證道', 'word'],
    ['圣餐', 'communion'],
    ['婴儿奉献', 'specials'],
    ['祝祷', 'closing'],
    ['散会', 'closing']
  ],
  ja: [
    ['祈り', 'prayer'],
    ['歓迎とお知らせ', 'welcome'],
    ['賛美', 'praise'],
    ['聖書朗読', 'reading'],
    ['証し', 'testimony'],
    ['献金', 'offering'],
    ['感謝', 'thanksgiving'],
    ['説教', 'word'],
    ['メッセージ', 'word'],
    ['聖餐式', 'communion'],
    ['献児式', 'specials'],
    ['祝祷', 'closing']
  ],
  vi: [
    ['Cầu nguyện khai lễ', 'prayer'],
    ['Chào mừng và thông báo', 'welcome'],
    ['Ca ngợi và thờ phượng', 'praise'],
    ['Đọc Kinh Thánh', 'reading'],
    ['Làm chứng', 'testimony'],
    ['Dâng hiến', 'offering'],
    ['Cảm tạ', 'thanksgiving'],
    ['Giảng luận', 'word'],
    ['Tiệc Thánh', 'communion'],
    ['Dâng con', 'specials'],
    ['Chúc phước', 'closing']
  ],
  id: [
    ['Doa pembukaan', 'prayer'],
    ['Selamat datang dan pengumuman', 'welcome'],
    ['Pujian dan penyembahan', 'praise'],
    ['Pembacaan Alkitab', 'reading'],
    ['Kesaksian', 'testimony'],
    ['Persembahan', 'offering'],
    ['Ucapan syukur', 'thanksgiving'],
    ['Khotbah', 'word'],
    ['Firman Tuhan', 'word'],
    ['Perjamuan Kudus', 'communion'],
    ['Penyerahan anak', 'specials'],
    ['Doa penutup', 'closing']
  ],
  tl: [
    ['Pambungad na panalangin', 'prayer'],
    ['Pagbati at mga anunsyo', 'welcome'],
    ['Papuri at pagsamba', 'praise'],
    ['Pagbasa ng Biblia', 'reading'],
    ['Patotoo', 'testimony'],
    ['Handog', 'offering'],
    ['Pasasalamat', 'thanksgiving'],
    ['Mensahe', 'word'],
    ['Banal na Hapunan', 'communion'],
    ['Pagdedika ng bata', 'specials'],
    ['Pangwakas na panalangin', 'closing']
  ],
  sw: [
    ['Maombi ya kufungua', 'prayer'],
    ['Karibu na matangazo', 'welcome'],
    ['Sifa na kuabudu', 'praise'],
    ['Usomaji wa Biblia', 'reading'],
    ['Ushuhuda', 'testimony'],
    ['Sadaka', 'offering'],
    ['Shukrani', 'thanksgiving'],
    ['Mahubiri', 'word'],
    ['Neno la Mungu', 'word'],
    ['Meza ya Bwana', 'communion'],
    ['Siku ya kuzaliwa', 'specials'],
    ['Baraka za mwisho', 'closing']
  ]
}

const OTHERS = APP_LANGUAGES.map((l) => l.value).filter((code) => code !== 'en')

describe("a session's name", () => {
  afterEach(() => setLanguage('en', {}))

  it('has an order of service here for every language of the app', () => {
    expect(Object.keys(SHEETS).sort()).toEqual([...OTHERS].sort())
  })

  for (const code of OTHERS) {
    it(`is understood in ${code}, in an app in that language`, () => {
      setLanguage(code, {})
      expect(SHEETS[code]!.map(([name]) => [name, segmentKind(name)])).toEqual(SHEETS[code])
    })
    it(`is understood in ${code}, in an app in English`, () => {
      setLanguage('en', {})
      // A word of four letters is only read in its own language.
      const long = SHEETS[code]!.filter(([name]) => name !== 'Zang')
      expect(long.map(([name]) => [name, segmentKind(name)])).toEqual(long)
    })
  }

  it('is read in English in an app in another language', () => {
    setLanguage('es', {})
    expect(['Praise & Worship', 'Sermon', 'Opening Prayer', 'Offering', 'Benediction'].map(segmentKind)).toEqual([
      'praise',
      'word',
      'prayer',
      'offering',
      'closing'
    ])
  })
})

describe('an English name', () => {
  beforeEach(() => setLanguage('en', {}))
  it('is not taken for a word of another language', () => {
    for (const name of ['Applied Faith', 'Anchor Kids', 'Slot 3', 'Dual service', 'Lunch', 'Break', 'Countdown', 'Registration', 'Drama', 'Vision', 'Les', 'Hat', 'Game', 'Youth', 'Cantonese service', 'Coffee', 'Children', 'Video', 'Interview', 'Coronation', 'Loi', 'Allied', 'Relied']) {
      expect([name, segmentKind(name)]).toEqual([name, 'other'])
    }
  })
})

describe('announcements', () => {
  it('are told by name in every language', () => {
    for (const name of ['Anuncios', 'Avisos', 'Annonces', 'Ankündigungen', 'Annunci', 'Mededelingen', 'Ogłoszenia', 'Anunțuri', 'Объявления', '광고', '报告', '報告', 'お知らせ', 'Thông báo', 'Pengumuman', 'Mga patalastas', 'Matangazo']) {
      expect([name, namesAnnouncements(name)]).toEqual([name, true])
    }
    for (const name of ['Predicación', 'Sermon', 'Louange', '설교', 'Mahubiri', 'Announced']) expect([name, namesAnnouncements(name)]).toEqual([name, false])
  })
})

describe("a choir's sheet", () => {
  it('is headed by the part it is for', () => {
    for (const line of ['Alabanza y adoración', 'Alabanza', 'Louvor e adoração:', 'Louange et adoration', 'Lobpreis', 'Lode e adorazione', 'Aanbidding', 'Uwielbienie', 'Laudă și închinare', 'Прославление и поклонение', '찬양과 경배', '찬양', '敬拜赞美', '賛美', 'Ca ngợi', 'Pujian dan penyembahan', 'Papuri at pagsamba', 'Sifa na kuabudu']) {
      expect([line, headsSongs(line)]).toEqual([line, true])
    }
  })
  it('is not headed by a line that is sung', () => {
    for (const line of ['Alabanza a Dios por siempre', 'Canta al Señor toda la tierra', 'Louange à Dieu, très haut Seigneur', 'Lobpreis und Ehre sei dir, Herr', '찬양하라 내 영혼아', '赞美主耶稣', '賛美せよ 主を', 'Praise the Lord', 'Musica que']) {
      expect([line, headsSongs(line)]).toEqual([line, false])
    }
  })
})
