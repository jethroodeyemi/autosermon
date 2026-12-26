/**
 * Following a reading verse by verse (src/main/services/bible/read-along.ts),
 * on readings as the recordings have them: read straight through, read in two
 * versions, "next verse", a verse explained rather than read on, a passage
 * announced and then preached.
 */
import { describe, expect, it } from 'vitest'
import { ReadAlong, type ReadAlongMove, type ReadAlongVerse } from '../../src/main/services/bible/read-along'

const PSALM_146: ReadAlongVerse[] = [
  { verse: 7, text: 'Which executeth judgment for the oppressed: which giveth food to the hungry. The LORD looseth the prisoners:' },
  { verse: 8, text: 'The LORD openeth the eyes of the blind: the LORD raiseth them that are bowed down: the LORD loveth the righteous:' },
  { verse: 9, text: 'The LORD preserveth the strangers; he relieveth the fatherless and widow: but the way of the wicked he turneth upside down.' }
]
const REVELATION_3: ReadAlongVerse[] = [
  {
    verse: 1,
    text: 'And unto the angel of the church in Sardis write; These things saith he that hath the seven Spirits of God, and the seven stars; I know thy works, that thou hast a name that thou livest, and art dead.'
  },
  { verse: 2, text: 'Be watchful, and strengthen the things which remain, that are ready to die: for I have not found thy works perfect before God.' },
  {
    verse: 3,
    text: 'Remember therefore how thou hast received and heard, and hold fast, and repent. If therefore thou shalt not watch, I will come on thee as a thief, and thou shalt not know what hour I will come upon thee.'
  },
  { verse: 4, text: 'Thou hast a few names even in Sardis which have not defiled their garments; and they shall walk with me in white: for they are worthy.' }
]
const PROVERBS_3: ReadAlongVerse[] = [
  { verse: 4, text: 'So shalt thou find favour and good understanding in the sight of God and man.' },
  { verse: 5, text: 'Trust in the LORD with all thine heart; and lean not unto thine own understanding.' },
  { verse: 6, text: 'In all thy ways acknowledge him, and he shall direct thy paths.' },
  { verse: 7, text: 'Be not wise in thine own eyes: fear the LORD, and depart from evil.' }
]
const PSALM_24: ReadAlongVerse[] = [
  { verse: 4, text: 'He that hath clean hands, and a pure heart; who hath not lifted up his soul unto vanity, nor sworn deceitfully.' },
  { verse: 5, text: 'He shall receive the blessing from the LORD, and righteousness from the God of his salvation.' }
]
const ISAIAH_26: ReadAlongVerse[] = [
  { verse: 3, text: 'Thou wilt keep him in perfect peace, whose mind is stayed on thee: because he trusteth in thee.' },
  { verse: 4, text: 'Trust ye in the LORD for ever: for in the LORD JEHOVAH is everlasting strength:' }
]
const GENESIS_1: ReadAlongVerse[] = [
  { verse: 1, text: 'In the beginning God created the heaven and the earth.' },
  {
    verse: 2,
    text: 'And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters.'
  },
  { verse: 3, text: 'And God said, Let there be light: and there was light.' }
]
const PSALM_18: ReadAlongVerse[] = [
  { verse: 44, text: 'As soon as they hear of me, they shall obey me: the strangers shall submit themselves unto me.' },
  { verse: 45, text: 'The strangers shall fade away, and be afraid out of their close places.' },
  { verse: 46, text: 'The LORD liveth; and blessed be my rock; and let the God of my salvation be exalted.' }
]
const GENESIS_29: ReadAlongVerse[] = [
  {
    verse: 33,
    text: 'And she conceived again, and bare a son; and said, Because the LORD hath heard that I was hated, he hath therefore given me this son also: and she called his name Simeon.'
  },
  {
    verse: 34,
    text: 'And she conceived again, and bare a son; and said, Now this time will my husband be joined unto me, because I have born him three sons: therefore was his name called Levi.'
  },
  {
    verse: 35,
    text: 'And she conceived again, and bare a son: and she said, Now will I praise the LORD: therefore she called his name Judah; and left bearing.'
  }
]
const MATTHEW_7: ReadAlongVerse[] = [
  { verse: 7, text: 'Ask, and it shall be given you; seek, and ye shall find; knock, and it shall be opened unto you:' },
  { verse: 8, text: 'For every one that asketh receiveth; and he that seeketh findeth; and to him that knocketh it shall be opened.' },
  { verse: 9, text: 'Or what man is there of you, whom if his son ask bread, will he give him a stone?' },
  { verse: 10, text: 'Or if he ask a fish, will he give him a serpent?' },
  {
    verse: 11,
    text: 'If ye then, being evil, know how to give good gifts unto your children, how much more shall your Father which is in heaven give good things to them that ask him?'
  }
]
const DANIEL_6: ReadAlongVerse[] = [
  { verse: 19, text: 'Then the king arose very early in the morning, and went in haste unto the den of lions.' },
  {
    verse: 20,
    text: 'And when he came to the den, he cried with a lamentable voice unto Daniel: and the king spake and said to Daniel, O Daniel, servant of the living God, is thy God, whom thou servest continually, able to deliver thee from the lions?'
  },
  { verse: 21, text: 'Then said Daniel unto the king, O king, live for ever.' }
]
const LUKE_18: ReadAlongVerse[] = [
  { verse: 9, text: 'And he spake this parable unto certain which trusted in themselves that they were righteous, and despised others:' },
  { verse: 10, text: 'Two men went up into the temple to pray; the one a Pharisee, and the other a publican.' },
  {
    verse: 11,
    text: 'The Pharisee stood and prayed thus with himself, God, I thank thee, that I am not as other men are, extortioners, unjust, adulterers, or even as this publican.'
  }
]
const KINGS_18: ReadAlongVerse[] = [
  { verse: 41, text: 'And Elijah said unto Ahab, Get thee up, eat and drink; for there is a sound of abundance of rain.' },
  {
    verse: 42,
    text: 'So Ahab went up to eat and to drink. And Elijah went up to the top of Carmel; and he cast himself down upon the earth, and put his face between his knees,'
  },
  { verse: 43, text: 'And said to his servant, Go up now, look toward the sea. And he went up, and looked, and said, There is nothing. And he said, Go again seven times.' }
]

interface Heard extends ReadAlongMove {
  /** The words said when it moved. */
  at: string
}

const ROMANS_4: ReadAlongVerse[] = [
  { verse: 18, text: 'Who against hope believed in hope, that he might become the father of many nations, according to that which was spoken, So shall thy seed be.' },
  { verse: 19, text: 'And being not weak in faith, he considered not his own body now dead, when he was about an hundred years old, neither yet the deadness of Sara’s womb:' },
  { verse: 20, text: 'He staggered not at the promise of God through unbelief; but was strong in faith, giving glory to God;' }
]

const GENESIS_4: ReadAlongVerse[] = [
  { verse: 3, text: 'And in process of time it came to pass, that Cain brought of the fruit of the ground an offering unto the LORD.' },
  { verse: 4, text: 'And Abel, he also brought of the firstlings of his flock and of the fat thereof. And the LORD had respect unto Abel and to his offering:' }
]

/**
 * A paragraph said a word at a time, as the recogniser hands it over, then
 * settled. The clock runs on a third of a second a word.
 */
const say = (follower: ReadAlong, id: string, text: string, clock: { now: number }): Heard[] => {
  const words = text.split(/\s+/)
  const moves: Heard[] = []
  for (let i = 1; i <= words.length; i += 1) {
    clock.now += 330
    const said = words.slice(0, i).join(' ')
    const move = follower.hear(id, said, false, clock.now)
    if (move) moves.push({ ...move, at: said })
  }
  clock.now += 500
  const move = follower.hear(id, text, true, clock.now)
  if (move) moves.push({ ...move, at: text })
  return moves
}

describe('following a reading', () => {
  it('moves on as a range is read straight through, and stops at its end', () => {
    // Psalm 146:7-8 (1 Nov): the end of one verse running into the next.
    const follower = new ReadAlong(PSALM_146, { first: 7, last: 8 }, 7)
    const clock = { now: 0 }
    const moves = say(
      follower,
      'p1',
      'the Bible says which executeth judgment for the oppressed which giveth food to the hungry the Lord loses the prisoners the Lord opens the eyes of the blind the Lord raises them that are bowed down the Lord loves the righteous',
      clock
    )
    expect(moves.map((m) => m.verse)).toEqual([8])
    // As the reader finishes verse 7, not before its last words.
    expect(moves[0]!.at).toMatch(/prisoners( the)?( Lord)?( opens)?$/)
    expect(follower.shown).toBe(8)
  })

  it('follows a reader who reads each verse twice, in two versions', () => {
    // Revelation 3:1-3 (25 Oct): King James, then the same from the NIV.
    const follower = new ReadAlong(REVELATION_3, { first: 1, last: 3 }, 1)
    const clock = { now: 0 }
    const first = say(
      follower,
      'p1',
      'and unto the angel of the church in Sardis write these things saith he that hath the seven spirits of God and the seven stars I know thy works that thou hast a name that thou livest and art dead',
      clock
    )
    expect(first.map((m) => [m.verse, m.why])).toEqual([[2, 'end']])
    const second = say(
      follower,
      'p2',
      'NIV says you have a reputation of being alive but you are dead he says be watchful and strengthen the things which remain and is about to die for I have not found your deeds complete in the sight of my God',
      clock
    )
    expect(second).toEqual([])
    const third = say(follower, 'p3', 'remember therefore what you have received and heard hold it fast and repent', clock)
    expect(third.map((m) => m.verse)).toEqual([3])
    expect(third[0]!.at).toMatch(/^remember therefore( what)?( you)?( have)?( received)?$/)
  })

  it('goes back to the verse read when the reader stops a verse short of the range named', () => {
    // Psalm 24:1-5 asked for (12 Dec audit): verse 4 read, and then the preacher preached on it.
    const follower = new ReadAlong(PSALM_24, { first: 1, last: 5 }, 4)
    const clock = { now: 0 }
    const read = say(follower, 'p1', 'he that hath clean hands and a pure heart who hath not lifted up his soul unto vanity nor sworn deceitfully', clock)
    expect(read.map((m) => [m.verse, m.why])).toEqual([[5, 'end']])
    const preached = say(follower, 'p2', 'so you see this is about how we live every day when nobody is watching us at work or at home', clock)
    expect(preached.map((m) => [m.verse, m.why])).toEqual([[4, 'back']])
    expect(follower.shown).toBe(4)
  })

  it('takes "next verse" past the end of the range, and nothing else past it', () => {
    // Proverbs 3:4-5 asked for, and the preacher read on (25 Oct).
    const follower = new ReadAlong(PROVERBS_3, { first: 4, last: 5 }, 4)
    const clock = { now: 0 }
    expect(say(follower, 'p1', 'so shalt thou find favour and understanding in the sight of God and man', clock).map((m) => m.verse)).toEqual([5])
    expect(say(follower, 'p2', 'trust in the Lord with all your heart and lean not on your own understanding', clock)).toEqual([])
    const next = say(follower, 'p3', 'next verse he said in all your ways acknowledge him and he shall direct your paths', clock)
    expect(next.map((m) => m.verse)).toEqual([6])
    expect(next[0]!.at).toMatch(/^next verse he said in all( your)?( ways)?$/)
  })

  it('stays on a verse being explained, though its close is the next one\'s opening', () => {
    // Isaiah 26:3 (18 Oct): "because he trusteth in thee" ends it, "Trust ye in the LORD" begins 26:4.
    const follower = new ReadAlong(ISAIAH_26, { first: 3, last: 3 }, 3)
    const clock = { now: 0 }
    const moves = [
      ...say(follower, 'p1', 'thou wilt keep him in perfect peace whose mind is stayed on thee', clock),
      ...say(follower, 'p2', 'whose mind is what stayed on thee the reason why he will do that is because you trusted in him that is the reason', clock)
    ]
    expect(moves).toEqual([])
    expect(follower.shown).toBe(3)
  })

  it('does not take the words that closed a verse for the next one\'s opening', () => {
    // Genesis 1:1 ends "and the earth"; 1:2 begins "And the earth".
    const follower = new ReadAlong(GENESIS_1, { first: 1, last: 1 }, 1)
    const clock = { now: 0 }
    expect(say(follower, 'p1', 'in the beginning God created the heavens and the earth and what was the', clock)).toEqual([])
  })

  it('follows past the range on the next verse\'s own words', () => {
    // Psalm 18 "from verse 44" (15 Nov): 44 and 45 both have "the strangers shall".
    const follower = new ReadAlong(PSALM_18, { first: 44, last: 44 }, 44)
    const clock = { now: 0 }
    expect(say(follower, 'p1', 'as soon as they hear of me they shall obey me the strangers shall submit themselves unto me', clock)).toEqual([])
    const moves = say(follower, 'p2', 'the strangers shall fade away and be afraid out of their close places', clock)
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[45, 'next']])
  })

  it('tells verses that open alike apart by "verse 34", or by their own words', () => {
    // Genesis 29:33, 34 and 35 all open "And she conceived again, and bare a son" (25 Oct).
    const said = new ReadAlong(GENESIS_29, { first: 33, last: 33 }, 33)
    const clock = { now: 0 }
    const marked = say(said, 'p1', 'verse thirty four and she conceived again and bare a son and said now this time', clock)
    expect(marked.map((m) => m.verse)).toEqual([34])
    // As soon as a word follows the number (8 Dec verse audit: "verse 7" said, and the screens waited for the verse's words).
    expect(marked[0]!.at).toBe('verse thirty four and')

    const unsaid = new ReadAlong(GENESIS_29, { first: 33, last: 33 }, 33)
    const words = say(unsaid, 'p1', 'and she conceived again and bare a son and said now this time will my husband be joined unto me', { now: 0 })
    expect(words.map((m) => m.verse)).toEqual([34])
    // On "now", the first word 34 has that 33 has not.
    expect(words[0]!.at).toMatch(/and said now$/)
  })

  it('goes back a verse only on settled words', () => {
    const follower = new ReadAlong(REVELATION_3, { first: 1, last: 3 }, 2)
    const words =
      'and unto the angel of the church in Sardis write these things saith he that hath the seven spirits of God and the seven stars'
    const all = words.split(' ')
    for (let i = 1; i <= all.length; i += 1) expect(follower.hear('p1', all.slice(0, i).join(' '), false, i * 330)).toBeNull()
    expect(follower.hear('p1', words, true, 20_000)).toEqual({ verse: 1, why: 'jump' })
  })

  it('moves once on the words that moved it', () => {
    const follower = new ReadAlong(PSALM_146, { first: 7, last: 9 }, 7)
    const clock = { now: 0 }
    const text = 'the Lord looseth the prisoners the Lord openeth the eyes of the blind'
    expect(say(follower, 'p1', text, clock).map((m) => m.verse)).toEqual([8])
    // The same paragraph handed over again, settled, as the recogniser does.
    expect(follower.hear('p1', text, true, clock.now + 500)).toBeNull()
  })

  it('does not go back before the verse just named as the one to start at', () => {
    // Luke 18:11 (8 Dec): verse 10 summed up on the way to reading 11.
    const follower = new ReadAlong(LUKE_18, { first: 11, last: 11 }, 11)
    const text = 'In Matthew chapter 18 sorry Luke chapter 18 the Bible is speaking from verse 11 that two people who went to the temple to pray'
    expect(follower.hear('p1', text, true, 1_000)).toBeNull()
    expect(follower.shown).toBe(11)
  })

  it('nor when the words that named it were spent putting it up', () => {
    // As the replay of 8 Dec had it: 11 up from the unsettled words, then the same paragraph settled.
    const follower = new ReadAlong(LUKE_18, { first: 11, last: 11 }, 11)
    follower.skip(
      'p1',
      'These are good reasons to come before God. Chapter eighteen. In Matthew chapter eighteen, sorry, Luke chapter eighteen the Bible is speaking from verse eleven'
    )
    const settled =
      'These are good reasons to come before God. Matthew chapter 18 in Matthew chapter 18 sorry Luke chapter 18 the Bible is speaking from verse 11 that two people who went to the temple to pray'
    expect(follower.hear('p1', settled, true, 4_000)).toBeNull()
    expect(follower.shown).toBe(11)
  })

  it('stays put while a passage announced is preached rather than read', () => {
    // Luke 18:9-14 (4 Oct): the passage's words come back scattered.
    const follower = new ReadAlong(LUKE_18, { first: 9, last: 14 }, 9)
    const clock = { now: 0 }
    const moves = say(
      follower,
      'p1',
      'why the Pharisees came just like the tax collector it was right to be in the temple but when what you do in the synagogue matters the act of surrender matters the tax collector looked down and could not even face God Lord show me mercy I know I am not perfect',
      clock
    )
    expect(moves).toEqual([])
  })

  it('follows a modern version read past the verse asked for, though its small words differ', () => {
    // Matthew 7:7 asked for (6 Dec), the King James up, and the preacher read on from a modern version:
    // "For everyone who asks receives" for "For every one that asketh receiveth".
    const follower = new ReadAlong(MATTHEW_7, { first: 7, last: 7 }, 7)
    const clock = { now: 0 }
    const moves = say(
      follower,
      'p1',
      'ask and it will be given to you seek and you will find knock and the door will be open to you for everyone who asks receives and one who seeks finds',
      clock
    )
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[8, 'next']])
    expect(moves[0]!.at).toMatch(/for everyone who asks( receives)?( and)?$/)
  })

  it('follows the next verse read from its middle', () => {
    // Daniel 6:19 up (25 Oct): the preacher skips 6:20's opening and reads its question.
    const follower = new ReadAlong(DANIEL_6, { first: 19, last: 19 }, 19)
    const clock = { now: 0 }
    expect(say(follower, 'p1', 'what would make somebody wake up very early in the morning', clock)).toEqual([])
    const moves = say(follower, 'p2', 'oh Daniel servant of the living God is your God whom you serve continually able to deliver you from the lions', clock)
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[20, 'next']])
  })

  it('reads the King James and today\'s words as the same', () => {
    // "thou hast" and "you have", "saith" and "says", "loveth" and "loves".
    const follower = new ReadAlong(PSALM_146, { first: 8, last: 9 }, 8)
    const moves = say(
      follower,
      'p1',
      'the Lord opens the eyes of the blind the Lord raises them that are bowed down the Lord loves the righteous the Lord preserves the strangers',
      { now: 0 }
    )
    expect(moves.map((m) => m.verse)).toEqual([9])
  })

  /*
   * 9 Aug (verse audit, 8 Dec night): 1 Kings 18:41-45 was announced and the
   * story told, not read; a minute later the preacher quoted the close of 41,
   * "there is a sound of abundance of rain", and 18:42 went up for two
   * minutes. The close moves the screen on only for a verse heard from its
   * opening, or a long run of it.
   */
  it('does not move on at the close of a verse quoted, only of one read', () => {
    const quoted = new ReadAlong(KINGS_18, { first: 41, last: 43 }, 41)
    expect(
      say(quoted, 'p1', 'And the man of God understood. That God has done something. He said, get ready. There is a sound of the abundance of rain.', { now: 0 })
    ).toEqual([])
    expect(quoted.shown).toBe(41)
    const read = new ReadAlong(KINGS_18, { first: 41, last: 43 }, 41)
    const moves = say(read, 'p1', 'And Elijah said unto Ahab, Get thee up, eat and drink; for there is a sound of abundance of rain.', { now: 0 })
    expect(moves.map((m) => [m.verse, m.why])).toEqual([[42, 'end']])
  })

  it('still moves on at each close of a passage read straight through', () => {
    const follower = new ReadAlong(KINGS_18, { first: 41, last: 43 }, 41)
    const moves = say(
      follower,
      'p1',
      'And Elijah said unto Ahab, Get thee up, eat and drink; for there is a sound of abundance of rain. So Ahab went up to eat and to drink. And Elijah went up to the top of Carmel; and he cast himself down upon the earth, and put his face between his knees, And said to his servant, Go up now, look toward the sea.',
      { now: 0 }
    )
    expect(moves.map((m) => [m.verse, m.why])).toEqual([
      [42, 'end'],
      [43, 'end']
    ])
  })

  /*
   * 28 Jun (verse audit, 9 Dec): the verses of Romans 4 were called out by
   * number for the congregation to read, "Yes, nineteen.", and the follower
   * waited for each verse's opening words, four to nine seconds behind.
   */
  it('moves on when the next verse is called by its number', () => {
    const follower = new ReadAlong(ROMANS_4, { first: 18, last: 18 }, 18)
    const clock = { now: 0 }
    expect(say(follower, 'p1', 'Who against hope believed in hope that he might become the father of many nations according to that which was spoken so shall thy seed be', clock)).toEqual([])
    expect(say(follower, 'p2', 'Yes, nineteen. Let us read it together', clock).map((m) => m.verse)).toEqual([19])
  })

  // 14 Jun (verse audit, 9 Dec): "verse 3. Three and verse four" named the two together, with 3 up and not yet read.
  it('does not move on at "3 and verse 4" with 3 up', () => {
    const follower = new ReadAlong(GENESIS_4, { first: 3, last: 4 }, 3)
    expect(say(follower, 'p1', 'Now verse 3. Three and verse four. When it was time for the harvest', { now: 0 })).toEqual([])
  })

  // 25 Dec, a Russian reading: 3:3 went up on its opening, and the words of 3:2, settling as a paragraph of their own, took the screens back for a moment.
  it('is not taken back by words it has used, settling as a new paragraph', () => {
    const john3 = [
      { verse: 2, text: 'The same came to Jesus by night, and said unto him, Rabbi, we know that thou art a teacher come from God: for no man can do these miracles that thou doest, except God be with him.' },
      { verse: 3, text: 'Jesus answered and said unto him, Verily, verily, I say unto thee, Except a man be born again, he cannot see the kingdom of God.' },
      { verse: 4, text: 'Nicodemus saith unto him, How can a man be born when he is old?' }
    ]
    const follower = new ReadAlong(john3, { first: 2, last: 4 }, 2)
    const settled = 'The same came to Jesus by night and said unto him Rabbi'
    const settling = 'we know that thou art a teacher come from God for no man can do these miracles that thou doest except God'
    expect(follower.hear('p1', `${settled} ${settling} Jesus answered and said`, false, 1000)).toMatchObject({ verse: 3, why: 'next' })
    expect(follower.hear('p1', settled, true, 1500)).toBeNull()
    expect(follower.hear('p2', settling, true, 1500)).toBeNull()
    expect(follower.hear('p2', `${settling} Jesus answered and said unto him Verily`, false, 1700)).toBeNull()
    // Read again after that, it is gone back to.
    expect(follower.hear('p3', `The same came to Jesus by night and said unto him Rabbi ${settling}`, true, 20_000)).toMatchObject({ verse: 2 })
  })
})
