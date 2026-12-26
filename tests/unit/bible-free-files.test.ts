/**
 * The free translations' files, as their sources write them. Revelation was
 * lost from every one of them ("Revelation of John"), and the verses past the
 * King James count from the ones that divide chapters elsewhere.
 */
import { describe, expect, it } from 'vitest'
import { asPrinted } from '../../src/main/services/bible/free-files'
import { rowsFromOsis, rowsFromUsfm } from '../../src/main/services/bible/import'
import { buildDocument, rowsFromUnknown } from '../../src/main/services/bible/kjv'

const file = (name: string, verses: string[], extra: object = {}): unknown => ({
  books: [{ name, ...extra, chapters: [{ chapter: 1, verses: verses.map((text, i) => ({ verse: i + 1, text })) }] }]
})

describe('a free translation’s file', () => {
  it('has Revelation, whichever way it is named', () => {
    for (const name of ['Revelation', 'Revelation of John', 'The Revelation of St. John', 'Apocalypse of John']) {
      expect(rowsFromUnknown(file(name, ['a'])).map((r) => r.b), name).toEqual([66])
    }
    expect(rowsFromUnknown(file('John', ['a']))[0].b).toBe(43)
  })

  it('goes by the book’s number where its name is not known', () => {
    expect(rowsFromUnknown(file('Книга без имени', ['a'], { nr: 45 }))[0].b).toBe(45)
    expect(rowsFromUnknown(file('Книга без имени', ['a']))).toEqual([])
    expect(rowsFromUnknown(file('Книга без имени', ['a'], { nr: 80 }))).toEqual([])
  })

  it('reads without the marks that are not the text', () => {
    const text = (t: string): string => rowsFromUnknown(file('Genesis', [t]))[0].t
    expect(text('und sprach: (H30:2) Dies ist')).toBe('und sprach: Dies ist')
    expect(text('(G13-12) Tutti i santi')).toBe('Tutti i santi')
    expect(text('<FO>Ewe Bethlehemu<Fo> katika')).toBe('Ewe Bethlehemu katika')
    expect(text('耶和華 是我的牧者，我必不 致缺乏')).toBe('耶和華是我的牧者，我必不致缺乏')
    // The honorific space of the Union Version, and the spaces Japanese and Korean are read by.
    expect(text('「 神爱世人')).toBe('「 神爱世人')
    expect(text('ダビデのうた ヱホバは我が牧者なり われ')).toBe('ダビデのうた ヱホバは我が牧者なり われ')
    expect(text('다윗의 시 여호와는')).toBe('다윗의 시 여호와는')
    expect(text('see (1:2) and <3 of them')).toBe('see (1:2) and <3 of them')
  })

  it('keeps the verses of a chapter that runs past the King James, and no stray ones', () => {
    // Genesis 1 has 31 in the King James.
    const run = rowsFromUnknown(file('Genesis', Array.from({ length: 33 }, (_, i) => `v${i + 1}`)))
    expect(buildDocument('X', run, { name: 'X' }).verses).toHaveLength(33)
    const stray = [...run.slice(0, 31), { b: 1, c: 1, v: 40, t: 'x' }, { b: 1, c: 51, v: 1, t: 'x' }]
    expect(buildDocument('X', stray, { name: 'X' }).verses).toHaveLength(31)
  })
})

describe('a free translation as it is printed', () => {
  const at = (rows: Array<{ c: number; v: number; t: string; to?: number }>): string[] => rows.map((r) => `${r.c}:${r.v}${r.to ? `-${r.to}` : ''} ${r.t}`)
  const rows = (c: number, texts: string[], from = 1): Array<{ b: number; c: number; v: number; t: string }> => texts.map((t, i) => ({ b: 19, c, v: from + i, t }))

  it('has the verse numbers of its own print', () => {
    // Dutch: the verses past the King James count, in the last one.
    expect(at(asPrinted(rows(51, ['Een gebroken geest. [ (Psalms 51:20) Doe wel bij Sion. ] [ (Psalms 51:21) Dan zult Gij lust hebben. ]'], 19), { numbered: true }))).toEqual([
      '51:19 Een gebroken geest.', '51:20 Doe wel bij Sion.', '51:21 Dan zult Gij lust hebben.'
    ])
    expect(at(asPrinted(rows(20, ['Ga in vrede. [ (1 Samuel 20:43) Toen stond hij op. ]'], 42), { numbered: true }))).toEqual(['20:42 Ga in vrede.', '20:43 Toen stond hij op.'])
    // Vietnamese: another chapter's, too.
    expect(at(asPrinted(rows(29, ['(30:1) Môi-se nói.', 'Đời đời. (30:43) Vậy, Đa-vít đi.'], 40), { numbered: true }))).toEqual(['30:1 Môi-se nói.', '29:41 Đời đời.', '30:43 Vậy, Đa-vít đi.'])
    // Only in a file known to hold them.
    expect(at(asPrinted(rows(1, ['(2:4) stays'])))).toEqual(['1:1 (2:4) stays'])
  })

  it('keeps verses printed together as one text, and leaves out the ones it leaves out', () => {
    expect(at(asPrinted(rows(1, ['凡能出去打仗的', 'a ', '共有四万六千五百名']))) ).toEqual(['1:1-2 凡能出去打仗的', '1:3 共有四万六千五百名'])
    expect(at(asPrinted(rows(16, ['여호와의 종', '상동', '상동'])))).toEqual(['16:1-3 여호와의 종'])
    expect(at(asPrinted(rows(17, ['Então disse', '—', 'E andando'])))).toEqual(['17:1 Então disse', '17:3 E andando'])
    expect(at(asPrinted(rows(9, ['나의 형제'], 1), { joined: ['19:9:2'] }))).toEqual(['9:1-2 나의 형제'])
    // A verse that says "a" in a chapter of its own is a verse.
    expect(at(asPrinted(rows(1, ['a'])))).toEqual(['1:1 a'])
  })

  it('has no marks a file left round a word', () => {
    const text = (t: string): string => asPrinted(rows(1, [t]))[0]!.t
    expect(text('诚心&lt;WAHb&gt;实意地&lt;WAHb&gt;事奉他')).toBe('诚心实意地事奉他')
    expect(text('人で八十{歳であった')).toBe('人で八十歳であった')
    expect(text('И был вечер [и было так].')).toBe('И был вечер [и было так].')
    expect(text('(51-12) Create me a clean heart')).toBe('Create me a clean heart')
    expect(text('A Psalm of Asaph. (81-2) Sing aloud unto God')).toBe('A Psalm of Asaph. Sing aloud unto God')
    expect(text('Кесиль и Хима&lt;note&gt;Созвездия.&lt;/note&gt; и тайники юга;')).toBe('Кесиль и Хима и тайники юга;')
    expect(text('Господь есть Бог. &lt;title type="psalm"&gt;Хвала Давида.&lt;/title&gt;  ')).toBe('Господь есть Бог.')
  })

  it('has a typist’s slips put right, in the way of its language', () => {
    const text = (t: string, language = 'en', id = ''): string => asPrinted(rows(1, [t]), { language, id })[0]!.t
    expect(text('¶ In the beginningGod created')).toBe('In the beginning God created')
    expect(text('le sanctifia , parce que')).toBe('le sanctifia, parce que')
    expect(text('erkannte Eva,sein Weib. ,Und', 'de')).toBe('erkannte Eva, sein Weib., Und')
    expect(text('uns.Denn er gedachte: ,ja', 'de')).toBe('uns. Denn er gedachte, ja')
    expect(text('He said--go')).toBe('He said—go')
    expect(text('the first- fruits')).toBe('the first-fruits')
    expect(text('Erz- und Eisenwerk', 'de')).toBe('Erz- und Eisenwerk')
    expect(text('trois cent soixante -cinq ans. -Ce sont là', 'fr')).toBe('trois cent soixante-cinq ans. — Ce sont là')
    // Only French has a space before these.
    expect(text('Il dit : Va !', 'fr')).toBe('Il dit : Va !')
    expect(text('He said : Go !')).toBe('He said: Go!')
    expect(text('他說:去,吧', 'zh-Hant')).toBe('他說:去,吧')
    // What only one file has, in that file only.
    expect(text('the hight of it', 'en', 'WBS')).toBe('the height of it')
    expect(text('the hight of it')).toBe('the hight of it')
    expect(text('nhà [vua]', 'vi')).toBe('nhà [vua]')
  })

  it('opens a bracket with the verse it is round', () => {
    expect(at(asPrinted(rows(17, ['何もないであろう。 〔', 'しかし、このたぐいは、出ない〕」。'], 20), { language: 'ja' }))).toEqual(['17:20 何もないであろう。', '17:21 〔しかし、このたぐいは、出ない〕」。'])
  })

  it('is read from OSIS with its words whole, its joined verses together and a verse in parts in order', () => {
    const osis = (body: string): string => `<osis><osisText osisIDWork="k" xml:lang="ja"><div type="book" osisID="Ps"><chapter osisID="Ps.49">${body}</chapter></div></osisText></osis>`
    const japanese = osis(
      '<l><verse sID="Ps.49.8 Ps.49.9" osisID="Ps.49.8 Ps.49.9"/>とこしえに<w gloss="い">生</w>きながらえて、</l><l>それを<w gloss="はら">払</w>うことができない。<verse eID="Ps.49.8 Ps.49.9"/></l>' +
      '<verse osisID="Ps.49.10!b">彼は償わなければならない。</verse><verse osisID="Ps.49.11">つぎ</verse><verse osisID="Ps.49.10!a">その人に罪がある。</verse>'
    )
    expect(at(rowsFromOsis(japanese).rows)).toEqual(['49:8-9 とこしえに生きながらえて、それを払うことができない。', '49:10 その人に罪がある。彼は償わなければならない。', '49:11 つぎ'])
    expect(at(rowsFromOsis(osis('<verse osisID="Ps.49.1">The <divineName>Lord</divineName>’s house<lb/>stands, <w>my</w> <w>God</w>.</verse>')).rows)).toEqual(['49:1 The Lord’s house stands, my God.'])
  })

  it('keeps a USFM bridge together', () => {
    expect(at(rowsFromUsfm('\\id PSA\n\\c 1\n\\v 1-2 Together.\n\\v 3 Alone.\n\\v 4a Half,\n\\v 4b and half.').rows)).toEqual(['1:1-2 Together.', '1:3 Alone.', '1:4 Half, and half.'])
  })
})
