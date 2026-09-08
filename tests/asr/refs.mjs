/**
 * Deciding whether two written references name the same passage.
 *
 * Scoring twelve services turned up eleven verses in one of them that "nobody
 * read" — and three of those were `Psalms 37:31` against a ground truth that
 * said `psalm 37:31`. The app writes the book the way its own bible names it
 * and Gemini writes it the way the preacher said it, so a plain string compare
 * marks a correct card wrong and the passage missed at the same time, costing
 * two points for getting it right. A ruler that does that cannot be tuned
 * against.
 *
 * So references are compared as what they are — a book, a chapter and possibly
 * a verse — rather than as text.
 */

/** Books that get written more than one way, reduced to one spelling. */
const ALIASES = new Map(
  Object.entries({
    psalms: 'psalm',
    pss: 'psalm',
    ps: 'psalm',
    revelations: 'revelation',
    rev: 'revelation',
    canticles: 'song',
    songofsongs: 'song',
    songofsolomon: 'song',
    ecclesiates: 'ecclesiastes',
    phillipians: 'philippians',
    gen: 'genesis',
    ex: 'exodus',
    exod: 'exodus',
    lev: 'leviticus',
    num: 'numbers',
    deut: 'deuteronomy',
    deu: 'deuteronomy',
    josh: 'joshua',
    judg: 'judges',
    sam: 'samuel',
    kgs: 'kings',
    chron: 'chronicles',
    chr: 'chronicles',
    neh: 'nehemiah',
    prov: 'proverbs',
    prv: 'proverbs',
    eccl: 'ecclesiastes',
    ecc: 'ecclesiastes',
    isa: 'isaiah',
    jer: 'jeremiah',
    lam: 'lamentations',
    ezek: 'ezekiel',
    eze: 'ezekiel',
    dan: 'daniel',
    hos: 'hosea',
    obad: 'obadiah',
    mic: 'micah',
    nah: 'nahum',
    hab: 'habakkuk',
    zeph: 'zephaniah',
    hag: 'haggai',
    zech: 'zechariah',
    mal: 'malachi',
    matt: 'matthew',
    mat: 'matthew',
    mk: 'mark',
    lk: 'luke',
    jn: 'john',
    rom: 'romans',
    cor: 'corinthians',
    gal: 'galatians',
    eph: 'ephesians',
    phil: 'philippians',
    php: 'philippians',
    col: 'colossians',
    thess: 'thessalonians',
    thes: 'thessalonians',
    tim: 'timothy',
    tit: 'titus',
    philem: 'philemon',
    heb: 'hebrews',
    jas: 'james',
    pet: 'peter',
    ptr: 'peter'
  })
)

/** "1", "I", "First" and "1st" all number a book the same way. */
const ORDINALS = new Map(
  Object.entries({
    i: '1',
    ii: '2',
    iii: '3',
    first: '1',
    second: '2',
    third: '3',
    '1st': '1',
    '2nd': '2',
    '3rd': '3'
  })
)

/**
 * A reference as its parts: `{ book, chapter, verse }`, verse null for a
 * reference that names a whole chapter.
 */
export const parseRef = (raw) => {
  const text = String(raw ?? '')
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // The numbers at the end are the chapter and verse; everything before is the book.
  const m = /^(.*?)\s*(\d+)\s*(?::\s*(\d+))?\s*(?:[-–]\s*(?:\d+:)?(\d+))?\s*$/.exec(text)
  if (!m) return null
  let book = m[1].trim()
  const chapter = Number(m[2])
  const verse = m[3] === undefined ? null : Number(m[3])
  // The end of a range, which used to be thrown away — so a passage read as
  // 39-44 and shown at 40 was scored as the wrong verse.
  const endVerse = m[4] === undefined ? verse : Number(m[4])

  // A leading book number, however it was written.
  let number = ''
  const lead = /^(\S+)\s+(.*)$/.exec(book)
  if (lead && (ORDINALS.has(lead[1]) || /^[123]$/.test(lead[1]))) {
    number = ORDINALS.get(lead[1]) ?? lead[1]
    book = lead[2]
  }
  const bare = book.replace(/[^a-z]/g, '')
  const name = ALIASES.get(bare) ?? bare
  if (!name) return null
  return { book: `${number}${name}`, chapter, verse, endVerse }
}

/**
 * Whether two references name the same passage.
 *
 * A chapter given without a verse covers the chapter, so it matches the app's
 * card for that chapter's opening verse — which is what the detector resolves
 * a bare chapter to, deliberately. Two references that both name a verse have
 * to name the same one: showing Deuteronomy 6:1 when 6:6 was read is a real
 * mistake and is counted as one.
 */
export const sameRef = (a, b) => {
  const x = parseRef(a)
  const y = parseRef(b)
  if (!x || !y) return false
  if (x.book !== y.book || x.chapter !== y.chapter) return false
  if (x.verse === null || y.verse === null) return true
  /*
   * Overlapping, not identical.
   *
   * A passage is read as a range and the app shows one card from inside it:
   * John 11:39-44 was read and John 11:40 went up, which a congregation is
   * reading correctly and the old comparison called a miss. Showing
   * Deuteronomy 6:1 when 6:6 was read still is one — the ranges do not meet.
   */
  return x.verse <= (y.endVerse ?? y.verse) && y.verse <= (x.endVerse ?? x.verse)
}
