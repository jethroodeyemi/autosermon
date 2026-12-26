/**
 * Whether an item is sung, told from its words (shared/lyrics.ts).
 *
 * Nobody is asked whether an item is a song or a presentation (22 Dec 2026),
 * and Auto still has to know: a song is followed line by line and cleared
 * when the singing stops. An announcement taken for a song would come off the
 * screens with nobody singing it, so in doubt an item is not one.
 *
 * The hymns are in the public domain; the notices and the talk are made up.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import { inSongFolder, kindOf, readsAsLyrics, slideWords, textIsLyrics, tooFewWords } from '../../src/shared/lyrics'
import type { Folder, ServiceItem } from '../../src/shared/types'

const AMAZING_GRACE = [
  'Amazing grace! How sweet the sound\nThat saved a wretch like me!',
  'I once was lost, but now am found;\nWas blind, but now I see.',
  '’Twas grace that taught my heart to fear,\nAnd grace my fears relieved;',
  'How precious did that grace appear\nThe hour I first believed.'
]
const DOXOLOGY = ['Praise God, from whom all blessings flow;\nPraise Him, all creatures here below;', 'Praise Him above, ye heavenly host;\nPraise Father, Son, and Holy Ghost.']
/** One line a slide, and the refrain round again. */
const REFRAIN = ['It is well,', 'It is well', 'With my soul,', 'With my soul,', 'It is well, it is well with my soul.', 'It is well,', 'It is well', 'With my soul,', 'With my soul,', 'It is well, it is well with my soul.']

const SERMON = [
  'Building on firm ground',
  'A foundation is chosen long before the storm arrives. The builder digs down to the rock first, and only then thinks about the walls.',
  '1. Dig deep\n2. Lay the stone\n3. Test the wall',
  'Storms test every house in the same way. What stands was joined to something that does not move.'
]
const TITLES = ['Welcome', 'Our vision', 'Our values', 'Meet the team', 'Next steps', 'Thank you for coming']
const NOTICES = [
  'Autumn picnic\nSaturday 14 June, 12:00\nBring a chair and a dish to share',
  'Youth bake sale\nSunday 22 June after the service\nTickets: £5 at the door',
  'Prayer walk\nMeet at 7:30 by the north gate'
]
const RUNNING_ORDER = ['10:00 Welcome\n10:05 Praise\n10:30 Notices', '10:40 Sermon\n11:20 Response\n11:30 Close']

/** The same in languages whose words have no spaces between them, and in Korean, whose words are long. */
const ELSEWHERE: Record<string, { song: string[]; sermon: string[]; notices: string[] }> = {
  Chinese: {
    song: ['清晨我要歌唱你的慈爱\n黑夜我要述说你的信实', '你是高山上的磐石\n你是深谷里的泉源', '万民都要来敬拜你\n大地都要向你欢呼', '哈利路亚 哈利路亚\n我的心永远赞美你'],
    sermon: [
      '在坚固的根基上建造',
      '根基是在风暴来临之前很久就选定的。建造的人先挖到磐石，然后才考虑墙壁怎样砌起来。',
      '一、深挖\n二、安放基石\n三、检验墙壁',
      '每一座房子都要经历同样的风暴，能站立得住的，是与那不动摇的磐石紧紧相连的。'
    ],
    notices: ['秋季野餐\n6月14日星期六 12:00\n请带椅子和一道菜', '青年义卖\n6月22日主日崇拜后\n票价：20元', '祷告行走\n早上7:30在北门集合']
  },
  Japanese: {
    song: ['朝ごとに あなたを歌います\n夜ごとに 恵みを数えます', 'あなたは高い山の岩\nあなたは深い谷の泉', 'すべての国よ 主をたたえよ\nすべての地よ 喜び歌え', 'ハレルヤ ハレルヤ\n私の心は主をほめます'],
    sermon: [
      '堅い土台の上に建てる',
      '土台は嵐が来るずっと前に選ばれます。建てる人はまず岩まで掘り下げ、それから初めて壁のことを考えるのです。',
      '1．深く掘る\n2．石を据える\n3．壁を確かめる',
      '嵐はどの家にも同じように吹きつけます。立ち続けるものは、動かない岩につながれていたのです。'
    ],
    notices: ['秋のピクニック\n6月14日（土）12:00\n椅子と一品をお持ちください', '青年会バザー\n6月22日 礼拝後\n入場料：500円', '祈りの散歩\n午前7:30 北門に集合']
  },
  Korean: {
    song: ['아침마다 주의 사랑 노래하고\n밤마다 주의 은혜 전하리라', '주는 높은 산의 반석이시요\n주는 깊은 골짜기의 샘이시라', '모든 민족 주를 경배하고\n온 땅이여 주께 외치어라', '할렐루야 할렐루야\n내 마음 주를 찬양하네'],
    sermon: [
      '굳건한 기초 위에 세우기',
      '기초는 폭풍이 오기 오래 전에 선택됩니다. 집을 짓는 사람은 먼저 반석까지 파고 내려가고 그 다음에야 벽을 생각합니다.',
      '1. 깊이 파라\n2. 돌을 놓으라\n3. 벽을 시험하라',
      '폭풍은 모든 집을 똑같이 시험합니다. 서 있는 것은 움직이지 않는 것에 연결되어 있었습니다.'
    ],
    notices: ['가을 소풍\n6월 14일 토요일 12:00\n의자와 음식 하나를 가져오세요', '청년부 바자회\n6월 22일 예배 후\n입장료: 5,000원', '기도 산책\n오전 7:30 북문에서 만남']
  }
}

const words = (texts: string[], group?: string): Array<{ text: string; group?: string }> => texts.map((text) => ({ text, ...(group ? { group } : {}) }))
const item = (texts: string[], over: Partial<ServiceItem> = {}): ServiceItem => ({ id: 'i', kind: 'presentation', name: 'Item', slides: texts.map((t) => textSlide(t)), ...over }) as ServiceItem

const FOLDERS: Folder[] = [
  { id: 'songs', name: 'Songs', parentId: null },
  { id: 'easter', name: 'Easter', parentId: 'songs' },
  { id: 'hymnal', name: 'Old Hymnal', parentId: null },
  { id: 'talks', name: 'Presentations', parentId: null }
]

describe('words that read as lyrics', () => {
  it.each([
    ['a hymn, two lines a slide', AMAZING_GRACE],
    ['a short hymn', DOXOLOGY],
    ['a refrain a line at a time, round again', REFRAIN]
  ])('%s', (_what, texts) => {
    expect(readsAsLyrics(words(texts))).toBe(true)
  })

  it.each([
    ['a sermon', SERMON],
    ['a title on each slide', TITLES],
    ['notices with dates, times and prices', NOTICES],
    ['a running order', RUNNING_ORDER],
    ['nothing at all', ['', '  ']]
  ])('not %s', (_what, texts) => {
    expect(readsAsLyrics(words(texts))).toBe(false)
  })

  it.each(Object.entries(ELSEWHERE))('and no others, in %s', (_language, { song, sermon, notices }) => {
    expect(readsAsLyrics(words(song))).toBe(true)
    expect(textIsLyrics(song.join('\n\n'))).toBe(true)
    expect(readsAsLyrics(words(sermon))).toBe(false)
    expect(textIsLyrics(sermon.join('\n\n'))).toBe(false)
    expect(readsAsLyrics(words(notices))).toBe(false)
  })

  it('takes sections at their word: a verse and a chorus are a song’s, whatever is in them', () => {
    const short = [
      { text: 'marble heron', group: 'Verse 1' },
      { text: 'cobalt thimble', group: 'Chorus' }
    ]
    expect(readsAsLyrics(short)).toBe(true)
    for (const chorus of ['Chorus', '[Chorus]', '(Chorus 2)', 'CHORUS:', 'Chorus x2', 'Chorus x2:', '[Chorus x2]', 'Chorus (2x)']) {
      expect(readsAsLyrics(words(['[Verse 1]\nmarble heron', `${chorus}\ncobalt thimble`])), chorus).toBe(true)
    }
    // Not a line that goes on: "Chorus of angels" is sung.
    expect(readsAsLyrics(words(['Verse of the day\nmarble heron', 'Chorus of angels\ncobalt thimble']))).toBe(false)
    // A talk has an introduction and an ending too.
    expect(readsAsLyrics([{ text: SERMON[0], group: 'Intro' }, { text: SERMON[1] }, { text: SERMON[3], group: 'Ending' }])).toBe(false)
  })

  it('reads "x2" on a line as how often it is sung, not as a number', () => {
    expect(readsAsLyrics(words(AMAZING_GRACE.map((t) => t.replace(/$/, ' (x2)'))))).toBe(true)
  })

  it('asks less of what is filed with the songs, and still keeps a running order out', () => {
    const chorus = words(['marble heron wading\ncobalt thimble spinning'])
    expect(readsAsLyrics(chorus)).toBe(false)
    expect(readsAsLyrics(chorus, true)).toBe(true)
    expect(readsAsLyrics(words(RUNNING_ORDER), true)).toBe(false)
  })

  it('says when there are too few words to tell', () => {
    expect(tooFewWords(words(['marble heron wading\ncobalt thimble spinning']))).toBe(true)
    expect(tooFewWords(words(AMAZING_GRACE))).toBe(false)
    expect(tooFewWords(words([''])), 'no words at all').toBe(false)
  })
})

describe('text about to be imported', () => {
  it('is lyrics, is not, or is too short to say', () => {
    expect(textIsLyrics(AMAZING_GRACE.join('\n\n'))).toBe(true)
    expect(textIsLyrics(AMAZING_GRACE.join('\r\n\r\n'))).toBe(true)
    expect(textIsLyrics(SERMON.join('\n\n'))).toBe(false)
    expect(textIsLyrics('Welcome to church')).toBeNull()
    expect(textIsLyrics('')).toBeNull()
  })
})

describe('an item’s kind', () => {
  it('follows its words each time it is saved', () => {
    const typed = kindOf(item(AMAZING_GRACE), FOLDERS)
    expect(typed).toEqual({ kind: 'song', kindFrom: 'words' })
    // Its lyrics replaced by a talk, it is a presentation again.
    expect(kindOf(item(SERMON, typed), FOLDERS)).toEqual({ kind: 'presentation' })
  })

  it('stays a song that is known to be one, whatever its words', () => {
    expect(kindOf(item(NOTICES, { kind: 'song' }), FOLDERS)).toEqual({ kind: 'song' })
  })

  it('is a song with a CCLI number', () => {
    expect(kindOf(item(['marble heron'], { ccli: '22025' }), FOLDERS)).toEqual({ kind: 'song', kindFrom: 'words' })
    expect(kindOf(item(['marble heron'], { ccli: '  ' }), FOLDERS)).toEqual({ kind: 'presentation' })
  })

  it('takes a short chorus for a song in a folder of songs, or in one inside it', () => {
    const chorus = ['marble heron wading\ncobalt thimble spinning']
    expect(kindOf(item(chorus, { folderId: 'talks' }), FOLDERS).kind).toBe('presentation')
    for (const folderId of ['songs', 'easter', 'hymnal']) expect(kindOf(item(chorus, { folderId }), FOLDERS).kind, folderId).toBe('song')
    expect(kindOf(item(RUNNING_ORDER, { folderId: 'songs' }), FOLDERS).kind).toBe('presentation')
  })

  it('leaves scripture and media as they are', () => {
    expect(kindOf(item(AMAZING_GRACE, { kind: 'scripture' }), FOLDERS)).toEqual({ kind: 'scripture' })
    expect(kindOf(item([], { kind: 'media' }), FOLDERS)).toEqual({ kind: 'media' })
  })

  it('reads the words on a slide and the section it is in, not its notes or a picture', () => {
    const slide = { ...textSlide('marble heron'), group: 'Chorus', notes: 'Hold for the choir' }
    expect(slideWords(slide)).toEqual({ text: 'marble heron', group: 'Chorus' })
  })
})

describe('a folder of songs', () => {
  it('is one named for songs, or in one that is', () => {
    expect(inSongFolder('songs', FOLDERS)).toBe(true)
    expect(inSongFolder('easter', FOLDERS)).toBe(true)
    expect(inSongFolder('talks', FOLDERS)).toBe(false)
    expect(inSongFolder(null, FOLDERS)).toBe(false)
    expect(inSongFolder('gone', FOLDERS)).toBe(false)
  })

  it('does not go round for ever in folders that hold each other', () => {
    const loop: Folder[] = [
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' }
    ]
    expect(inSongFolder('a', loop)).toBe(false)
  })
})
