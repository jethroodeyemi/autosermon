/**
 * Orders of service and song sheets in other languages: the clock as each
 * writes it, the date, which service of the day, the theme, and what each part
 * is.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../../src/shared/i18n'
import { buildService, serviceOrdinal } from '../../src/main/services/docs/service-build'
import { looksLikeServicePlan, readServicePlans } from '../../src/main/services/docs/service-plan'
import { namesADay, readClock, readDateIn, readMinutes, readRange, serviceHeadingIn, serviceNumber, themeIn } from '../../src/main/services/docs/other-words'
import { songSlides, splitSongs } from '../../src/main/services/docs/songbook'

afterEach(() => setLanguage('en', {}))

describe('a clock time', () => {
  it('is read as each language writes it', () => {
    const times: Array<[string, string | null]> = [
      ['8:20', '08:20'],
      ['8.20 AM', '08:20'],
      ['8:20PM', '20:20'],
      ['10:00 a. m.', '10:00'],
      ['7:30 p. m.', '19:30'],
      ['12:15 AM', '00:15'],
      ['10h30', '10:30'],
      ['10 h 30', '10:30'],
      ['10h', '10:00'],
      ['10 Uhr', '10:00'],
      ['10.30 Uhr', '10:30'],
      ['오전 10:00', '10:00'],
      ['오후 2시 30분', '14:30'],
      ['10시', '10:00'],
      ['上午10:00', '10:00'],
      ['下午2点', '14:00'],
      ['10點30分', '10:30'],
      ['午前10時30分', '10:30'],
      ['午後2時', '14:00'],
      ['10:00 SA', '10:00'],
      ['2:00 CH', '14:00'],
      ['9 giờ', '09:00'],
      ['10', null],
      ['10시간', null],
      ['10時間', null],
      ['10 hermanos', null],
      ['Salmo 23', null],
      ['10:75', null]
    ]
    expect(times.map(([raw]) => [raw, readClock(raw)])).toEqual(times)
  })
  it('has two ends', () => {
    for (const raw of ['10:00 - 10:15', '10:00AM – 10:15AM', '10:00 to 10:15', 'de 10h à 10h15', '10:00 a 10:15', 'de 10:00 a las 10:15', '10h às 10h15', '10:00 bis 10:15 Uhr', '10:00 tot 10:15', '10:00 do 10:15', '10:00 până la 10:15', '10:00 до 10:15', '오전 10:00 ~ 오전 10:15', '10:00부터 10:15까지', '上午10:00至10:15', '10時〜10時15分', '10:00 đến 10:15', '10.00 s/d 10.15', '10:00 hanggang 10:15', '10:00 hadi 10:15']) {
      expect([raw, readRange(raw)]).toEqual([raw, { start: '10:00', end: '10:15' }])
    }
    expect(readRange('10:00 Himno 10:15')).toBeNull()
  })
  it('has a length beside it', () => {
    for (const raw of ['20', '20 min', '20 mins', '20 minutos', '20 minutes', '20 Minuten', '20 minuti', '20 minut', '20 минут', '20 мин.', '20분', '20分钟', '20分', '20 phút', '20 menit', '20 dakika', "20'"]) {
      expect([raw, readMinutes(raw)]).toEqual([raw, 20])
    }
    for (const raw of ['20 himnos', '2026', 'Minutos', '20 minarets']) expect([raw, readMinutes(raw)]).toEqual([raw, null])
  })
})

describe('a date', () => {
  it('is read by the month in any language', () => {
    for (const raw of [
      'Domingo 27 de diciembre de 2026',
      'Domingo, 27 de dezembro de 2026',
      'Dimanche 27 décembre 2026',
      'Sonntag, 27. Dezember 2026',
      'Domenica 27 dicembre 2026',
      'Zondag 27 december 2026',
      'Niedziela, 27 grudnia 2026',
      'Duminică, 27 decembrie 2026',
      'Воскресенье, 27 декабря 2026 г.',
      '2026년 12월 27일 주일',
      '2026年12月27日',
      'Chúa Nhật, ngày 27 tháng 12 năm 2026',
      'Minggu, 27 Desember 2026',
      'Linggo, Disyembre 27, 2026',
      'Jumapili, 27 Desemba 2026'
    ]) {
      expect([raw, readDateIn(raw)]).toEqual([raw, '2026-12-27'])
      expect([raw, namesADay(raw)]).toEqual([raw, true])
    }
  })
  it('is not read in a line that is sung or preached', () => {
    for (const raw of ['Santo, santo, santo, Señor omnipotente', 'Mil voces para celebrar', '10 leprosos fueron limpiados', '주 하나님 지으신 모든 세계', '你真伟大', 'Le jour du Seigneur', 'Der Herr ist mein Licht']) {
      expect([raw, namesADay(raw)]).toEqual([raw, false])
    }
  })
})

describe('the service of the day', () => {
  it('is told by its number', () => {
    const named: Array<[string, number]> = [
      ['Primer servicio', 1],
      ['2º culto', 2],
      ['Segundo culto de domingo', 2],
      ['Primeiro culto', 1],
      ['2ème culte', 2],
      ['Premier culte', 1],
      ['2. Gottesdienst', 2],
      ['Erster Gottesdienst', 1],
      ['Secondo culto', 2],
      ['Tweede dienst', 2],
      ['Pierwsze nabożeństwo', 1],
      ['Serviciul 2', 2],
      ['Второе служение', 2],
      ['주일 2부 예배', 2],
      ['第二堂崇拜', 2],
      ['第一礼拝', 1],
      ['Ibadah 2', 2],
      ['Ibadah kedua', 2],
      ['Unang gawain', 1],
      ['Ibada ya pili', 2],
      ['Culto de adoración', 0],
      ['Gottesdienst 10:00', 0],
      ['Louange', 0]
    ]
    expect(named.map(([raw]) => [raw, serviceNumber(raw)])).toEqual(named)
    expect(serviceOrdinal('Lista_2do_culto.docx', '')).toBe(0)
    expect(serviceOrdinal('Lista_segundo_culto.docx', '')).toBe(2)
  })
  it('is a heading by its time of day', () => {
    for (const raw of ['Culto de la mañana', 'Culto da noite', 'Culte du soir', 'Abendgottesdienst', '저녁 예배', '早堂', '夕礼拝', 'Kebaktian pagi', 'Ibada ya asubuhi']) expect([raw, serviceHeadingIn(raw)]).toEqual([raw, raw])
    for (const raw of ['Predicación', 'Culto', '설교', 'Bienvenida', '10:00 Primer culto']) expect([raw, serviceHeadingIn(raw)]).toEqual([raw, null])
  })
  it('has a theme', () => {
    expect(themeIn('Tema del año: La fe que vence')).toBe('La fe que vence')
    expect(themeIn('主題：神是爱')).toBe('神是爱')
    expect(themeIn('표어: 믿음으로 사는 교회')).toBe('믿음으로 사는 교회')
    expect(themeIn('Bienvenida')).toBeNull()
  })
})

const plan = (rows: string[][]): unknown => {
  expect(looksLikeServicePlan(rows)).toBe(true)
  return readServicePlans(rows).map((p) => ({ name: p.name, date: p.date, theme: p.theme, items: p.items.map((i) => [i.start, i.minutes, i.name, i.kind]) }))
}

describe('an order of service', () => {
  it('is read in Spanish', () => {
    expect(
      plan([
        ['Domingo 27 de diciembre de 2026'],
        ['Tema: Dios con nosotros'],
        ['Primer culto'],
        ['Hora', 'Duración', 'Programa', 'Responsable'],
        ['8:00 - 8:15', '15 min', 'Oración de apertura', 'Ana'],
        ['8:15 - 8:45', '30 min', 'Alabanza y adoración', 'Coro'],
        ['8:45 - 9:25', '40 min', 'Predicación', 'Pastor'],
        ['Segundo culto'],
        ['10:00 - 10:30', '30 min', 'Alabanza y adoración', 'Coro'],
        ['10:30 - 11:10', '40 min', 'Predicación', 'Pastor'],
        ['11:10 - 11:20', '10 min', 'Ofrenda', '']
      ])
    ).toEqual([
      { name: 'Primer culto', date: '2026-12-27', theme: 'Dios con nosotros', items: [['08:00', 15, 'Oración de apertura', 'prayer'], ['08:15', 30, 'Alabanza y adoración', 'praise'], ['08:45', 40, 'Predicación', 'word']] },
      { name: 'Segundo culto', date: '2026-12-27', theme: 'Dios con nosotros', items: [['10:00', 30, 'Alabanza y adoración', 'praise'], ['10:30', 40, 'Predicación', 'word'], ['11:10', 10, 'Ofrenda', 'offering']] }
    ])
  })
  it('is read in French, with its own clock', () => {
    expect(plan([['10h00', '5 min', 'Accueil'], ['10h05', '25 min', 'Louange'], ['10h30', '40 min', 'Prédication'], ['11h10', '10 min', 'Offrande'], ['11h20', '5 min', 'Bénédiction']])).toMatchObject([
      { items: [['10:00', 5, 'Accueil', 'welcome'], ['10:05', 25, 'Louange', 'praise'], ['10:30', 40, 'Prédication', 'word'], ['11:10', 10, 'Offrande', 'offering'], ['11:20', 5, 'Bénédiction', 'closing']] }
    ])
  })
  it('is read in Korean, whose names are two letters', () => {
    expect(plan([['주일 1부 예배'], ['오전 9:00', '5분', '기도'], ['오전 9:05', '20분', '찬양'], ['오전 9:25', '35분', '설교'], ['오전 10:00', '5분', '봉헌'], ['오전 10:05', '5분', '축도']])).toMatchObject([
      { name: '주일 1부 예배', items: [['09:00', 5, '기도', 'prayer'], ['09:05', 20, '찬양', 'praise'], ['09:25', 35, '설교', 'word'], ['10:00', 5, '봉헌', 'offering'], ['10:05', 5, '축도', 'closing']] }
    ])
  })
  it('is read in Chinese and Japanese', () => {
    expect(plan([['上午10:00', '20分钟', '敬拜'], ['10:20', '10分钟', '读经'], ['10:30', '40分钟', '讲道'], ['11:10', '5分钟', '祝福']])).toMatchObject([{ items: [['10:00', 20, '敬拜', 'praise'], ['10:20', 10, '读经', 'reading'], ['10:30', 40, '讲道', 'word'], ['11:10', 5, '祝福', 'closing']] }])
    expect(plan([['10時', '10分', '賛美'], ['10時10分', '5分', '祈り'], ['10時15分', '30分', '説教'], ['10時45分', '5分', '祝祷']])).toMatchObject([{ items: [['10:00', 10, '賛美', 'praise'], ['10:10', 5, '祈り', 'prayer'], ['10:15', 30, '説教', 'word'], ['10:45', 5, '祝祷', 'closing']] }])
  })
  it('keeps a length out of the name in English too', () => {
    expect(plan([['10:00', '20 mins', 'Praise'], ['10:20', '5 mins', 'Prayer'], ['10:25', '40 mins', 'Sermon'], ['11:05', '5 mins', 'Offering']])).toMatchObject([{ items: [['10:00', 20, 'Praise', 'praise'], ['10:20', 5, 'Prayer', 'prayer'], ['10:25', 40, 'Sermon', 'word'], ['11:05', 5, 'Offering', 'offering']] }])
  })
})

/* Public-domain hymns. */
const SPANISH = `Alabanza y adoración
Domingo 27 de diciembre

1. Santo, santo, santo, Señor omnipotente
Siempre el labio mío loores te dará
Coro: Santo, santo, santo, te adoro reverente
2. Castillo fuerte es nuestro Dios
Defensa y buen escudo
Con su poder nos librará
3. Noche de paz, noche de amor
Todo duerme en derredor
Coro: Brilla la estrella de paz`

describe('a song sheet', () => {
  it('keeps its heading and its date out of the songs', () => {
    const songs = splitSongs(SPANISH)
    expect(songs.map((s) => s.lines.length)).toEqual([3, 3, 3])
    expect(songs[0]!.lines[0]).toBe('Santo, santo, santo, Señor omnipotente')
    // "Coro:" at the head of a line colors its slide as the chorus.
    expect(songSlides(songs[0]!.lines, 1).map((s) => s.group ?? null)).toEqual([null, null, 'Chorus'])
    // On a line of its own it is the song's chorus, and not a heading over the next song.
    expect(splitSongs('1. Uno\nCoro\nDos\n2. Tres\n3. Cuatro\nChorus\nCinco').map((s) => s.lines)).toEqual([['Uno', 'Coro', 'Dos'], ['Tres'], ['Cuatro', 'Chorus', 'Cinco']])
  })
  it('is put in the part of the service its heading names', () => {
    const built = buildService([{ name: 'coro.docx', text: SPANISH }])
    expect(built.items.length).toBe(3)
    expect(built.warnings).toEqual([])
  })
})
