/**
 * The slips in the free translations' files, each seen in the file and settled
 * by another edition or the verse itself: words run together or misspelt,
 * letters that came out broken, notes and marks left in a verse. The slips any
 * file can have (a space before a comma) are `tidied` in free-files.ts.
 */

/** Something a file has, and what is printed there. */
export type Mend = readonly [found: string | RegExp, printed: string | ((found: string, ...parts: string[]) => string)]

/** Misspelt words, as "found→printed". */
const words = (pairs: string): Mend[] =>
  pairs.split(', ').map((pair) => {
    const [found, printed] = pair.split('→') as [string, string]
    return [new RegExp(`(?<!\\p{L})${found}(?!\\p{L})`, 'gu'), printed]
  })

/** Words written twice. */
const twice = (doubled: string): Mend => [new RegExp(`(?<![\\p{L}-])(${doubled}) \\1(?!\\p{L})`, 'gu'), '$1']

/**
 * What the Union Version's files put in the verse and its print puts in small
 * type or under the page: another reading, the Hebrew or Greek, a verse to
 * compare. "（就是神听见的意思）" and a psalm's title are the text.
 */
const TRANSLATORS_NOTE =
  /（(?=[^（）]*(?:原文|或[译譯作指无無]|有古卷|[下章]同|[一二三四五六七八九十百]+[章节節]|[译譯]本|有[译譯]|小[树樹]名|[财財]利的意思|鬼王的名|丁[税稅]|[五九]十斤|希[腊臘]字母|在此乃?是|古[时時]以肘|同[义義]|尊大之神)|又作|指尼)[^（）]*）/gu
const UNION_VERSION: readonly Mend[] = [[TRANSLATORS_NOTE, ''], ['〈', '（'], ['〉', '）']]

/** The first bytes of a Vietnamese letter, as its file has them where the letter was broken in two. */
const BROKEN: Record<string, readonly number[]> = { Ḁ: [0xe1, 0xba], º: [0xe1, 0xba], Ṁ: [0xe1, 0xbb], '»': [0xe1, 0xbb], '@': [0xc3] }

export const MENDS: Record<string, readonly Mend[]> = {
  // The Hebrew letter over the next eight verses of Psalm 119, and half a bracket.
  ASV: [[/\s*[א-ת] [A-Z]+\.$/gu, ''], [/\[(?=(?:Higgaion\. )?Selah)/g, '']],
  AKJV: words('EleloheIsrael→Elelohe-Israel'),
  BBE: [[/ \+$/g, '']],
  DBY: [['*', '']],
  GNV: [...words('IVde→Iude, VNto→Vnto, ANd→And'), twice('and|of|the|shalt'), ['walked in in the', 'walked in the']],
  // Its brackets are the italics of the print.
  WBS: [
    [/[[\]]/g, ''],
    twice('the|of|or|shall'),
    ...words('hight→height, mail child→man child, off his the hands→off his hands, things to he made→things to be made'),
    ['he drank the wine, and was drunken', 'he drank of the wine, and was drunken'],
    ['and said, LORD, why doth thy wrath', 'and said, why doth thy wrath'],
    ['he sent of all the rest', 'he sent all the rest'],
    [/which thou didst speak$/g, 'which thou didst speak to me.']
  ],
  // Its quotation marks are a typewriter's.
  YLT: [['righteousness--t ', 'righteousness--to '], twice('are'), ['`', '‘'], ["'", '’']],
  RV1909: words('osbcuridad→oscuridad, engedró→engendró, antendió→atendió, extanjero→extranjero, cuhillo→cuchillo, descierto→desierto, carcel→cárcel'),
  RV1865: [
    twice('de'),
    ...words(
      'pueblosalieron→pueblo salieron, repondió→respondió, hicienda→hacienda, aquien→a quien, prostreros→postreros, despartará→despertará, dabajo→debajo, siguendo→siguiendo, ciduad→ciudad, cuidades→ciudades, se rien→se ríen, magestad→majestad, encienso→incienso, jucio→juicio, encuento→encuentro, vostros→vosotros, plentitud→plenitud, continas→continuas, tornorán→tornarán, asimismos→a sí mismos, tomándo le le→tomándole le'
    )
  ],
  BLIVRE: [
    ['com ele. Porém Jesus não lhe permitiu', 'com ele. (5:19) Porém Jesus não lhe permitiu'],
    [/ Comparar com Lucas 6:27,28$/g, ''],
    [',.', '.'],
    twice('que|de|as|das|do|da|dos|e'),
    ...words(
      'd´água→d’água, porquae→porque, dissem→disse, diss→disse, dise→disse, herra→terra, quuando→quando, semm→sem, teem→têm, disserams→disseram, aquie→aqui, mulitdão→multidão, sabeoria→sabedoria, preverso→perverso, respdondendo→respondendo, dizam→diziam, ncessário→necessário, destruíção→destruição, trziam→traziam, ouvstes→ouvistes, faréis→faríeis, decer→descer, que se se torna→que se torna'
    )
  ],
  LUT1912: [
    twice('von|auf'),
    ...words('wer will micht→wer will mich, gechrieben→geschrieben, ausgegangan→ausgegangen, einehmen→einnehmen, jahrige→jährige, dasei→da sei'),
    ['Nebajoth, -Kedar', 'Nebajoth, Kedar']
  ],
  ELB1905: [
    ...words('diesselbe→dieselbe, fürchet→fürchtet, auszukundschafte→auszukundschaften, gabar→gebar'),
    ['Zedern-,Zypressen-und', 'Zedern-, Zypressen- und'],
    ['Zelten- da', 'Zelten – da']
  ],
  RIV1927: [[/ Matteo Capitolo \d+$/g, ''], ['Miniamin..;', 'Miniamin...;']],
  SVV: words('bedienig→bediening, werderkeren→wederkeren, tovernaars→tovenaars, zulen→zullen, vreeze→vreze, maarmede→waarmede, schuloffer→schuldoffer, kong→koning'),
  VDC1924: [
    ['ş', 'ș'],
    ['ţ', 'ț'],
    ['Ş', 'Ș'],
    ['Ţ', 'Ț'],
    [':.', ':'],
    ...words(
      'Șidacă→Și dacă, totce→tot ce, Adevărulși→Adevărul și, credețicel→credeți cel, pecare→pe care, șiva→și va, v-amspus→v-am spus, ducși→duc și, Tatăleste→Tatăl este, estearuncat→este aruncat, oriceveți→orice veți, bucuriavoastră→bucuria voastră, v-amrânduit→v-am rânduit, puținăvreme→puțină vreme, ațicrezut→ați crezut, Iatăcă→Iată că, darîndrăzniți→dar îndrăzniți, biruitlumea→biruit lumea, asosit→a sosit, Le-amdat→Le-am dat, paharulpe→paharul pe, Civoi→Ci voi, Eusunt→Eu sunt, Fiicredincios→Fii credincios, cununavieții→cununa vieții, Cineare→Cine are, Știuunde→Știu unde, Dacănu→Dacă nu, Păstreazăce→Păstrează ce, săcumperi→să cumperi, hainealbe→haine albe, șiau→și-au, caei→ca ei, înalb→în alb, cunoștințăt→cunoștință, veme→vreme, inaintea→înaintea, nimicescă→nimicească'
    )
  ],
  SYNOD: words('мыне→мы не, идабы→и дабы'),
  CUVS: [...UNION_VERSION, [/[．•]/g, '・'], ['－', '―']],
  CUVT: [...UNION_VERSION, [/[．•]/g, '‧'], ['－', '─'], [/ (?!神)/g, '']],
  KOUGO: [[/〔(?=(?:ヒガヨン、)?セラ)/g, '']],
  BUNGO: [['／', ' '], ['−', 'ー'], ['｀', '、'], [/\.$/g, '']],
  VI1934: [
    [/([ḀºṀ»@])»?([\u0080-\u00bf])/gu, (_, lead, last) => new TextDecoder().decode(new Uint8Array([...BROKEN[lead!]!, last!.charCodeAt(0)]))],
    [/@ (?=\p{L})/gu, 'à'],
    ['\u0080\u0091', 'đ'],
    ['Ā°', 'ư'],
    ['Ð', 'Đ'],
    ['Uûi kìa', 'Ủa kìa'],
    ['Uû', 'Ủ'],
    ['Aï', 'Ạ'],
    ['Oï', 'Ọ'],
    ['cácngươi', 'các ngươi'],
    ['sao?.', 'sao?']
  ]
}
