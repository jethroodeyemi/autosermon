/**
 * /bibles and /bibles/catalogs: where Bible text comes from, and the catalogue
 * format the desktop's Third party tab reads.
 *
 * Plain data with no imports: the site search index bundles it into the
 * header. (The licensed-translation store is lib/bibles.ts, which is server
 * code.)
 *
 * The desktop's translations window links to both pages. Everything they say
 * about the app is read back out of the desktop source by
 * tests/bible-sources.test.ts (the Official list, the import file types, the
 * catalogue fields and limits), so a change there that is not made here fails
 * the build instead of misleading a church.
 *
 * Every source below was checked by importing a real download with the app's
 * own readers (src/main/services/bible/import.ts) on 30 Sep 2026: eBible's WEB
 * as USFM (31,095 verses) and as its VPL text file (30,657), the BSB's bsb.txt
 * (31,086), open-bibles' .osis.xml files (KJV 31,102), and scrollmapper's JSON
 * and CSV (ASV 30,682). USFX and USX files read nothing, and a SWORD module
 * exported with mod2vpl carries its OSIS markup into every verse (mod2osis
 * refuses to run), which is why those are listed as not importing. Zefania
 * files do import since 1.0.5: open-bibles' eng-asv.zefania.xml read 31,102
 * verses on 8 Oct 2026. eBible's _vpl.zip still does not as a whole (the
 * .xml beside its .txt cannot be read, and one unreadable file stops the
 * import), so its .txt is named on its own.
 */

export interface OfficialTranslation {
  id: string
  name: string
}

/** The free Official translations: BUILT_IN_CATALOG in the desktop's bible/store.ts. */
export const OFFICIAL_TRANSLATIONS: readonly OfficialTranslation[] = [
  { id: 'KJV', name: 'King James Version' },
  { id: 'ASV', name: 'American Standard Version (1901)' },
  { id: 'AKJV', name: 'American King James Version' },
  { id: 'YLT', name: "Young's Literal Translation (1898)" },
  { id: 'DBY', name: 'Darby Translation (1890)' },
  { id: 'WBS', name: "Webster's Bible (1833)" },
  { id: 'BBE', name: 'Bible in Basic English' },
  { id: 'GNV', name: 'Geneva Bible (1599)' },
  { id: 'JPS', name: 'Jewish Publication Society (1917)' },
  { id: 'RV1909', name: 'Reina-Valera (1909)' },
  { id: 'RV1865', name: 'Reina-Valera (1865)' },
  { id: 'BLIVRE', name: 'Bíblia Livre' },
  { id: 'LSG', name: 'Louis Segond (1910)' },
  { id: 'LUT1912', name: 'Luther (1912)' },
  { id: 'ELB1905', name: 'Elberfelder (1905)' },
  { id: 'RIV1927', name: 'Riveduta (1927)' },
  { id: 'SVV', name: 'Statenvertaling' },
  { id: 'UBG', name: 'Uwspółcześniona Biblia Gdańska (2018)' },
  { id: 'VDC1924', name: 'Cornilescu (1924)' },
  { id: 'SYNOD', name: 'Синодальный перевод (1876)' },
  { id: 'KRV', name: '개역한글' },
  { id: 'CUVS', name: '和合本（简体）' },
  { id: 'CUVT', name: '和合本（繁體）' },
  { id: 'KOUGO', name: '口語訳聖書 (1955)' },
  { id: 'BUNGO', name: '文語訳聖書' },
  { id: 'VI1934', name: 'Kinh Thánh (1934)' },
  { id: 'ADB1905', name: 'Ang Dating Biblia (1905)' },
  { id: 'NEN', name: 'Neno: Bibilia Takatifu (2015)' }
]

export interface BibleSource {
  name: string
  href: string
  /** The link text: the site, without the scheme. */
  site: string
  about: string
  /** What to download, and how it imports. */
  download: string
  licence: string
}

export const BIBLE_SOURCES: readonly BibleSource[] = [
  {
    name: 'eBible.org',
    href: 'https://ebible.org/download.php',
    site: 'ebible.org',
    about: 'Translations in hundreds of languages, including the World English Bible.',
    download: 'USFM (the _usfm.zip file), or text (the _vpl.zip file: import the .txt inside).',
    licence: 'Public domain or Creative Commons, stated on each translation’s page.'
  },
  {
    name: 'Berean Standard Bible',
    href: 'https://berean.bible/downloads.htm',
    site: 'berean.bible',
    about: 'A modern English translation.',
    download: 'Text (bsb.txt) or USFM (bsb_usfm.zip).',
    licence: 'Public domain.'
  },
  {
    name: 'Open Bibles',
    href: 'https://github.com/seven1m/open-bibles',
    site: 'github.com/seven1m/open-bibles',
    about: 'Public-domain Bibles in over 20 languages.',
    download: 'The files ending .osis.xml or .zefania.xml. The USFX files there do not import.',
    licence: 'Listed for each file in the README.'
  },
  {
    name: 'Bible databases',
    href: 'https://github.com/scrollmapper/bible_databases',
    site: 'github.com/scrollmapper/bible_databases',
    about: 'Around 140 translations.',
    download: 'JSON (formats/json) or CSV (formats/csv).',
    licence: 'Not all are public domain. Check each translation.'
  }
]

export interface ImportFormat {
  name: string
  /** Extensions the import dialog offers, without the dot. */
  extensions: readonly string[]
  note?: string
}

/** Import files: IMPORT_FILTERS in the desktop's bible/store.ts. */
export const IMPORT_FORMATS: readonly ImportFormat[] = [
  { name: 'USFM', extensions: ['usfm', 'sfm'], note: 'Select every book file together' },
  { name: 'OSIS, Zefania and OpenSong XML', extensions: ['xml', 'xmm', 'osis'] },
  { name: 'Zip', extensions: ['zip'], note: 'Holding any of these' },
  { name: 'JSON', extensions: ['json'], note: 'By book, chapter and verse' },
  { name: 'CSV', extensions: ['csv'], note: 'Book, Chapter, Verse and Text columns' },
  { name: 'Text', extensions: ['txt', 'tsv', 'vpl'], note: 'One verse per line' },
  { name: 'AutoSermon translation', extensions: ['asbible'] }
]

export interface Publisher {
  translations: string
  name: string
  /** The permissions page, where one could be reached and checked. */
  href?: string
}

/**
 * Who licenses the copyrighted translations churches ask for most. Biblica's
 * and HarperCollins Christian's permission pages sit behind bot checks that
 * could not be passed to confirm them, so those two are named without a link.
 */
export const PUBLISHERS: readonly Publisher[] = [
  { translations: 'NIV', name: 'Biblica' },
  { translations: 'NKJV', name: 'HarperCollins Christian Publishing' },
  { translations: 'NLT', name: 'Tyndale House', href: 'https://www.tyndale.com/permissions' },
  { translations: 'ESV', name: 'Crossway', href: 'https://www.crossway.org/permissions/' },
  { translations: 'CSB', name: 'Holman Bible Publishers', href: 'https://csbible.com/permissions/' },
  {
    translations: 'AMP, AMPC, NASB',
    name: 'The Lockman Foundation',
    href: 'https://www.lockman.org/permission-to-quote-copyright-trademark-information/'
  },
  { translations: 'The Message', name: 'NavPress', href: 'https://www.navpress.com/permissions' }
]

export interface CatalogField {
  name: string
  required: boolean
  /** Other keys read for the same value, in the order the app tries them. */
  aliases: readonly string[]
  rule: string
}

/** One catalogue entry, as parseRemoteCatalog in the desktop's bible/store.ts reads it. */
export const CATALOG_FIELDS: readonly CatalogField[] = [
  {
    name: 'id',
    required: true,
    aliases: ['abbreviation', 'abbr'],
    rule: 'Letters and digits, up to 12. Becomes the translation’s ID. An ID already in Official translations is skipped.'
  },
  { name: 'name', required: true, aliases: ['title'], rule: 'Up to 80 characters.' },
  {
    name: 'url',
    required: true,
    aliases: ['downloadUrl', 'download', 'href'],
    rule: 'An https link to the translation file.'
  },
  { name: 'language', required: false, aliases: ['lang'], rule: 'A language code, such as en or fr. Defaults to en.' },
  {
    name: 'copyright',
    required: false,
    aliases: ['license'],
    rule: 'The licence or copyright line, shown with the translation. Up to 200 characters.'
  }
]

/** Keys a catalogue may put its list under, when it is not a bare array. */
export const CATALOG_LIST_KEYS = ['translations', 'bibles'] as const

/** Entries read from one catalogue. */
export const CATALOG_MAX_ENTRIES = 200

/** A translation file must hold at least this many verses to install. */
export const MIN_INSTALL_VERSES = 1000

/** How long the app waits for a catalogue, and for each translation file. */
export const CATALOG_TIMEOUT_SECONDS = 10
export const DOWNLOAD_TIMEOUT_MINUTES = 3

/**
 * A working catalogue: both files are public domain and install as they are
 * (BSB 30,682 verses, ACV 30,698 through the app's own reader, 30 Sep 2026).
 */
export const CATALOG_EXAMPLE = JSON.stringify(
  {
    translations: [
      {
        id: 'BSB',
        name: 'Berean Standard Bible',
        language: 'en',
        copyright: 'Public domain',
        url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/BSB.json'
      },
      {
        id: 'ACV',
        name: 'A Conservative Version',
        language: 'en',
        copyright: 'Public domain',
        url: 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/ACV.json'
      }
    ]
  },
  null,
  2
)

/** The translation-file layouts the app reads (rowsFromUnknown in the desktop's bible/kjv.ts). */
export const FILE_LAYOUTS: ReadonlyArray<{ name: string; code: string }> = [
  {
    name: 'By book and chapter',
    code: [
      '{"books": [',
      '  {"name": "Genesis", "chapters": [',
      '    {"chapter": 1, "verses": [{"verse": 1, "text": "In the beginning…"}]}',
      '  ]}',
      ']}'
    ].join('\n')
  },
  {
    name: 'One row per verse',
    code: '[{"book": "Genesis", "chapter": 1, "verse": 1, "text": "In the beginning…"}]'
  },
  {
    name: 'AutoSermon’s own, with books numbered 1 to 66',
    code: '{"verses": [{"b": 1, "c": 1, "v": 1, "t": "In the beginning…"}]}'
  }
]
