/**
 * Words, as everything that compares them sees them, in any alphabet.
 *
 * A quotation is told, a song followed and a slide matched by comparing words,
 * and "a word" was the letters a to z. That is English: "corazón" is not
 * "corazn", and Korean, Russian and Chinese have none of those letters at all.
 *
 * Here a word keeps the letters of its own alphabet. Accents go, on both
 * sides, since a recogniser and a printed Bible do not always agree on them
 * and people type without them. Chinese and Japanese are written with no
 * spaces, so they are cut into words first (`spaced`).
 *
 * Text in the letters a to z comes out of every function here exactly as it
 * did before there was one: the English measurements still hold.
 */

import { simplified } from './chinese'

const ASCII = /^[\x00-\x7f]*$/
/** Letters with no accent to take off that are still written another way. */
const PLAIN: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ı: 'i' }
const PLAIN_LETTER = /[ßæœøđðþłı]/g

/** Lower case, with the accents off. Hangul and kana, which are not accented letters, come back whole. */
export const folded = (text: string): string => {
  const low = text.toLowerCase()
  if (ASCII.test(low)) return low
  return simplified(low)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(PLAIN_LETTER, (c) => PLAIN[c]!)
}

/** One word's letters, folded. */
export const letters = (raw: string): string => {
  const word = folded(raw)
  return ASCII.test(word) ? word.replace(/[^a-z]/g, '') : word.replace(/[^\p{L}\p{M}]/gu, '')
}

/** One word's letters and digits, folded. */
export const lettersAndDigits = (raw: string): string => {
  const word = folded(raw)
  return ASCII.test(word) ? word.replace(/[^a-z0-9]/g, '') : word.replace(/[^\p{L}\p{M}\p{N}]/gu, '')
}

/** The words of a text, folded, everything between them taken as a space. */
export const plainWords = (text: string): string[] => {
  const s = folded(spaced(text))
  return (ASCII.test(s) ? s.replace(/[^a-z0-9]+/g, ' ') : s.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')).split(' ').filter(Boolean)
}

/* ------------------------------------------- scripts written unspaced */

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]/u
const UNSPACED_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]+/gu
/** A run's pieces: a name in katakana whole, everything else a character at a time. */
const PIECE = /[\p{Script=Katakana}ー]+|[\s\S]/gu
/** One character of a run that is not katakana. */
const CHARACTER = /^[\p{Script=Han}\p{Script=Hiragana}々]$/u
/** The same, with the stop that ends its sentence or without. */
const CHARACTER_FIRST = /^([\p{Script=Han}\p{Script=Hiragana}々])[^\p{L}\p{M}\p{N}]*$/u

const STOPS: Record<string, string> = { '。': '. ', '．': '. ', '！': '! ', '？': '? ', '；': '; ', '：': ': ', '，': ', ', '、': ', ' }
/** The stops of Chinese and Japanese as other languages write them, which is what every rule about a sentence looks for. */
export const plainStops = (text: string): string => text.replace(/[。．！？；：，、]/g, (stop) => STOPS[stop]!)

export const isUnspaced = (text: string): boolean => UNSPACED.test(text)

/**
 * Chinese and Japanese with a space between characters; any other text as it
 * is. A character says about what an English word does, so a stretch of so
 * many words is as long a stretch of speech in both. Where the words
 * themselves are compared they are taken two characters at a time (`paired`):
 * a dictionary cuts the same words differently in a verse and in what was
 * heard of it, and pairs always fall in the same places.
 */
export const spaced = (text: string): string =>
  UNSPACED.test(text)
    ? text
        .replace(UNSPACED_RUN, (run: string) => ` ${run.match(PIECE)!.join(' ')} `)
        .replace(/ {2,}/g, ' ')
        // A stop stays with the word before it, as in any other language: alone it was a word, and no rule saw the sentence end.
        .replace(/ (?=[.,;:!?…。．！？；：，、])/g, '')
        .trim()
    : text

/** `spaced` undone, for words that are shown. */
export const unspaced = (text: string): string =>
  UNSPACED.test(text)
    ? text.replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々。、，！？；：]) +(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々。、，！？；：])/gu, '')
    : text

/** Words of a spaced text, each character of Chinese and Japanese together with the one after it. */
export const paired = (words: string[]): string[] => {
  if (!words.some((w) => CHARACTER.test(w))) return words
  return words.map((w, i) => {
    const next = CHARACTER.test(w) ? CHARACTER_FIRST.exec(words[i + 1] ?? '')?.[1] : undefined
    return next ? `${w}${next}` : w
  })
}

/** The pairs in an unbroken run, with where each begins; the last character alone when the run is only that. */
export const runPairs = (run: string): Array<{ word: string; at: number }> => {
  const pieces: Array<{ word: string; at: number }> = []
  for (const m of run.matchAll(PIECE)) pieces.push({ word: m[0], at: m.index })
  if (pieces.length === 1) return pieces
  const words = paired(pieces.map((x) => x.word))
  return pieces.map((x, i) => ({ word: words[i]!, at: x.at })).filter((x) => !CHARACTER.test(x.word))
}

/** What one character, or one Korean word, says of an English word. Kana are syllables, and Korean joins its particles on. */
const WORTH = { han: 0.6, kana: 0.45, hangul: 1.3 }
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}ー]/u

/**
 * How many words a text is, as many as the same would be in English: for
 * "too short to be a point" and "long enough to be a sermon". Chinese and
 * Japanese have no spaces, and by them a whole paragraph is one word.
 */
export const wordCount = (text: string): number => {
  const words = text.split(/\s+/).filter(Boolean)
  if (ASCII.test(text)) return words.length
  const each = KANA.test(text) ? WORTH.kana : WORTH.han
  return words.reduce((sum, word) => {
    const run = word.match(UNSPACED_RUN)?.join('').length ?? 0
    return sum + (run ? run * each : /\p{Script=Hangul}/u.test(word) ? WORTH.hangul : 1)
  }, 0)
}

/** The words of a name worth finding another name by: over two letters, or two characters where a character is a word. */
export const nameWords = (name: string): string[] =>
  paired(plainWords(name)).filter((w) => w.length > (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(w) ? 1 : 2))

/** Characters in every sentence, which say nothing about which it is. */
const EVERYWHERE = new Set(
  '的了是在我你妳您他她它们們这這那哪就不也和与與把将將给給有要会會说說对對为為之而所以于於从從到都又被让讓使因若如此其并並且或但却卻吗嗎呢吧啊呀来來去里裡个個些么麼什样樣着著过過地得一二三四五六七八九十百千彼私者事物時様方等何今'
)

/* ---------------------------------------------------- words in hiragana */

const HIRAGANA_WORD = /\p{Script=Hiragana}{3}/u
const HIRAGANA_ONLY = /^\p{Script=Hiragana}+$/u
const JOINING = new Set('はがをにでともへのやかねよなぞさ')
/** The ones in every sentence, by how often the Bible has them. */
const JOINING_WORDS = new Set(
  'わたし わたしたち あなた あなたがた あなたたち すべて ければ しかし そして られる られた られて られま えられ えられた えられて じられた せられた ばれた ばれる らせた らせて われわれ われら われる かれる によって による により すなわち をもって および そこで しょう ましょう でしょう だろう ろうと として もろもろ かって ならば について につけ につき こうして ところ ところが ところで だから とおり これら これらの それらの すると できる という といった となり どうして どうか どうぞ しない しよう それで それから それに そのように そのうち そのため このように すれば とすれば したら したがって おのおの ゆえに おまえ ありま あります ありました ありません います いました いません ました ません させる ながら または また ことに あるいは ついに すでに みずから において さった さして ほかに どんな なので ただし てきて かえって さらに ばかり なぜなら ものの けれども ならびに にとって づいて しまう とともに ともに なかった ではない である であって くださる くれる'.split(' ')
)
const inKatakana = (word: string): string => word.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
let cutter: Intl.Segmenter | null = null

/**
 * Japanese with its words in hiragana written in katakana, which are words of
 * their own (`spaced`). Pairs of hiragana say nothing, as they are the endings
 * of everything; but a line of a worship song is often in nothing else, and
 * none of it could be followed.
 */
export const kanaWords = (text: string): string => {
  if (!HIRAGANA_WORD.test(text)) return text
  cutter ??= new Intl.Segmenter('ja', { granularity: 'word' })
  let out = ''
  let word = ''
  const end = (): void => {
    out += word.length < 3 || JOINING_WORDS.has(word) ? word : ` ${inKatakana(word)} `
    word = ''
  }
  for (const { segment } of cutter.segment(text)) {
    const kana = HIRAGANA_ONLY.test(segment)
    // A word it does not know comes a character at a time.
    if (kana && segment.length === 1 && !JOINING.has(segment)) {
      word += segment
      continue
    }
    end()
    if (kana && segment.length > 1) {
      word = segment
      end()
    } else out += segment
  }
  end()
  return out
}

/* -------------------------------------------------------- word endings */

const HANGUL = /\p{Script=Hangul}/u
/** The particles Korean writes onto the end of a noun: 하나님이, 하나님을 and 하나님의 are one word. */
const PARTICLE = /(?:에게서|으로부터|에서는|에게는|께서는|에서|에게|께서|으로|까지|부터|이라|라고|하고|이나|이며|이여|은|는|이|가|을|를|의|에|와|과|도|로|만|께)$/

/**
 * A word that is not in Latin letters as it is compared, or null for one that
 * is. '' for one that says nothing: a character on its own, a pair of the
 * characters every sentence has, a Japanese ending in hiragana.
 */
export const otherScriptWord = (word: string): string | null => {
  if (HANGUL.test(word)) {
    const stem = word.replace(PARTICLE, '')
    const kept = stem.length >= 2 ? stem : word
    return kept.length >= 2 ? kept : ''
  }
  if (!UNSPACED.test(word)) return null
  if (word.length < 2 || /^\p{Script=Hiragana}/u.test(word)) return ''
  return EVERYWHERE.has(word[0]!) && (EVERYWHERE.has(word[1]!) || /^[\s\S]\p{Script=Hiragana}/u.test(word)) ? '' : word
}

/** Whether a word is written in letters English word endings mean something in. */
export const isLatin = (word: string): boolean => ASCII.test(word) || /^[\p{Script=Latin}\p{N}'’]+$/u.test(word)

/* ------------------------------------------------ the service's language */

/** Words of each language in every sentence, which say nothing about which verse, song or slide it is. */
const COMMON: Record<string, string> = {
  es: 'el la los las un una unos unas y e o u de del al a en con por para sin sobre entre hasta desde que quien quienes cual cuales cuyo como cuando donde porque pues si no ni ya muy mas menos tan tanto todo toda todos todas este esta estos estas ese esa esos esas aquel aquella aquellos aquellas esto eso aquello yo tu el ella ello nosotros vosotros ellos ellas usted ustedes me te se nos os le les lo mi mis tus su sus nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras ser es son era eran fue fueron sea sean sera seran soy eres somos sido siendo estar esta estan estaba estaban estoy ha han he has hemos habia habian haber hay hubo sino tambien asi entonces aqui alli ahi ahora vez cosa cosas dijo dice decir dicho aun aunque cada otro otra otros otras',
  pt: 'o a os as um uma uns umas e ou de do da dos das ao aos em no na nos nas num numa com por pelo pela pelos pelas para pra sem sobre entre ate desde que quem qual quais cujo como quando onde porque pois se nao nem ja muito mais menos tao tanto todo toda todos todas este esta estes estas esse essa esses essas aquele aquela aqueles aquelas isto isso aquilo eu tu ele ela nos vos eles elas voce voces me te lhe lhes lo la meu minha meus minhas teu tua teus tuas seu sua seus suas nosso nossa nossos nossas vosso vossa ser e sao era eram foi foram seja sejam sera serao sou somos sido estar esta estao estava estavam estou ha tem tinha tinham ter havia mas tambem assim entao aqui ali agora vez coisa coisas disse diz dizer ainda cada outro outra outros outras',
  fr: "le la les l un une des du de d et ou au aux en dans par pour sans sur entre avec jusque depuis que qu qui quoi dont ou comme quand parce car donc si ne pas n plus moins tres tout toute tous toutes ce c cet cette ces cela ceci ca je j tu il elle on nous vous ils elles me m te t se s lui leur leurs y mon ma mes ton ta tes son sa ses notre nos votre vos etre est sont etait etaient fut furent soit soient sera seront suis es sommes etes ete etant avoir ai as a avons avez ont avait avaient aura auront mais aussi ainsi alors ici la maintenant fois chose choses dit dire dis encore chaque autre autres celui celle ceux celles meme faire fait",
  de: 'der die das den dem des ein eine einen einem einer eines und oder aber auch in im ins an am auf aus bei mit nach von vom zu zum zur fur durch uber unter vor zwischen bis ohne gegen um dass weil wenn als wie wo wer was wem wen welche welcher welches denn doch so nur noch schon sehr mehr nicht kein keine keinen nun da dann hier dort jetzt ich du er sie es wir ihr mich dich sich uns euch ihm ihn ihnen mein meine meinen meinem meiner dein deine deinen deinem deiner sein seine seinen seinem seiner ihre ihren ihrem ihrer unser unsere unseren euer eure euren ist sind war waren sei seid bin bist gewesen wird werden wurde wurden wirst werde hat haben hatte hatten habe hast habt kann konnen soll sollen will wollen muss dieser diese dieses diesen diesem jener jene alle alles allen aller sprach spricht sagt sagte sagen sache mal',
  it: "il lo la i gli le l un uno una e ed o ma di d del dello della dei degli delle a al allo alla ai agli alle da dal dalla dai dagli dalle in nel nello nella nei negli nelle con su sul sulla per tra fra senza fino che chi cui quale quali come quando dove perche poiche se non ne ci si gia molto piu meno tanto tutto tutta tutti tutte questo questa questi queste quello quella quelli quelle quel cio io tu egli lui lei esso noi voi essi loro mi ti vi me te mio mia miei mie tuo tua tuoi tue suo sua suoi sue nostro nostra nostri nostre vostro vostra vostri vostre essere e sono era erano fu furono sia siano sara saranno sei siamo siete stato stata avere ho hai ha abbiamo avete hanno aveva avevano anche cosi allora qui li ora adesso volta cosa cose disse dice dire detto ancora ogni altro altra altri altre",
  nl: 'de het een en of maar van in op aan bij met naar uit voor door over onder tot tussen zonder tegen om dat die dit deze wie wat waar wanneer als hoe omdat want dus zo ook nog al zeer meer niet geen nu dan toen hier daar ik jij je u hij zij ze wij we jullie mij me jou hem haar ons hen hun zich mijn jouw uw zijn onze ben bent is was waren geweest worden wordt werd werden heb hebt heeft hebben had hadden kan kunnen zal zullen zult wil willen moet moeten alle alles zei zegt zeggen gezegd ding keer elk elke ander andere er',
  id: 'yang dan di ke dari pada dalam dengan untuk oleh atau tetapi tapi namun karena sebab bahwa jika jikalau apabila ketika saat supaya agar maka lalu juga pun lah saja sudah telah akan sedang belum tidak bukan jangan ini itu tersebut sini situ sana aku saya kami kita engkau kamu kau anda dia ia mereka nya ku mu apa siapa mana bagaimana semua segala setiap para seorang sebuah satu ada adalah ialah menjadi bagi kepada terhadap antara sampai seperti lebih sangat hal lagi kata berkata sekarang demikian',
  ro: 'un o unui unei unor cel cea cei cele al a ai ale si sau dar iar ci de la in din pe cu pentru prin peste sub fara pana intre dupa spre ca sa care cine ce cum cand unde daca deci nu nici mai mult foarte tot toata toti toate acest aceasta acesti aceste acel acea acei acele asta eu tu el ea noi voi ei ele ma te se ne va le imi iti isi lui lor meu mea mei mele tau ta tai tale sau sai sale nostru noastra vostru voastra este e sunt era erau fost fi fie am ai are avem aveti au avea astfel atunci aici acolo acum lucru zis zice alt alta alti alte fiecare',
  pl: 'i a oraz lub albo ale lecz w we z ze na do od po o u za przez przed przy pod nad dla bez miedzy ku ze ze ktory ktora ktore ktorzy ktorego ktorej kto co jak kiedy gdy gdzie bo poniewaz gdyz jesli wiec nie ni juz bardzo wiecej tak tez takze tylko jeszcze ten ta to te ci tego tej tym tych temu tamten ja ty on ona ono my wy oni one mnie mi cie ci go mu jej ich im nas nam was wam sie siebie moj moja moje twoj twoja twoje swoj swoja swoje jego nasz nasza wasz wasza jest sa byl byla bylo byli bedzie beda jestem jestes byc ma maja mial wszystko wszyscy wszystkie kazdy rzekl mowi powiedzial teraz tu tam oto rzecz',
  ru: 'и а но или в во на с со к ко о об от до из у за по под над при для без между через что чтобы который которая которое которые кто как когда где потому ибо если то так же ли бы не ни уже еще очень более тоже также только этот эта это эти того этого тем тот та те сей сие я ты он она оно мы вы они меня мне тебя тебе его ему ее ей нас нам вас вам их им себя себе мой моя мое мои твой твоя твое твои свой своя свое свои наш наша ваш ваша есть был была было были будет будут быть все всё весь вся всех всем каждый сказал говорит говорил сказать теперь тут там вот дело',
  vi: 'va cua cac la nhung cho khong co da trong mot nguoi voi duoc nay do kia thi ma nhu khi neu vi boi tu den toi o tai ve ra vao len xuong di lai cung rat hon se dang con nua hay hoac nen ta toi chung minh anh em chi ong ba no ho may ai gi nao sao dau moi tat ca noi rang day roi luc viec dieu',
  tl: 'ang ng mga sa at o ni nina kay kina na ay pa ba po din rin lang lamang man nga kung kapag nang dahil sapagkat upang para hindi huwag wala may mayroon ito iyon iyan nito niyon dito diyan doon ako ikaw ka siya kami tayo kayo sila ko mo niya namin natin ninyo nila akin iyo kaniya kanya kaniyang kanyang amin atin inyo kanila aking iyong ating inyong kanilang isang isa lahat bawat ano sino alin paano saan kailan sinabi sabi ngayon gaya bagay',
  sw: 'na ya wa kwa ni la za cha vya katika kwamba kama lakini au ili hata tena pia sana tu si hii huu hiyo huyu hao hawa hizi hilo ile yule wale mimi wewe yeye sisi ninyi wao yangu yako yake yetu yenu yao wangu wako wake wetu wenu langu lako lake letu kuwa alikuwa walikuwa ndiyo ndio wote yote kila moja basi sasa hapa huko akasema alisema wakasema jambo mambo',
  ko: '그리고 그러나 그러므로 그래서 하지만 또한 우리 우리가 우리는 너희 그들 그가 그는 내가 나는 네가 너는 이는 이것 그것 저것 있는 있다 있습니다 하는 한다 합니다 했습니다 되는 된다 모든 이제 지금 여기 거기 말씀 때에 것이 것은 것을 이런 그런 때문',
  zh: '我们 我們 你们 你們 他们 他們 她们 她們 它们 自己 这个 這個 那个 那個 这些 這些 那些 这样 這樣 那样 那樣 什么 什麼 怎么 怎麼 因为 因為 所以 但是 可是 如果 就是 不是 没有 沒有 一个 一個 可以 不能 不可 现在 現在 时候 時候 已经 已經 并且 並且 以及 或者 还是 還是 说道 說道 今天',
  ja: 'わたし 私たち わたしたち あなた あなたがた あなたたち かれら 彼ら これら それら ところ 自分 このこと そのこと である であって ではない なければ しかし そして それから また'
}

/** The words a church says whatever is being preached: the names of God and the words of worship. */
const PULPIT: Record<string, string> = {
  es: 'dios señor jesús jesucristo cristo padre espíritu santo santa nombre orar oración oremos alabar alabanza alabado gloria gloriosa glorificar bendecir bendición bendito gracias aleluya amén poderoso iglesia palabra palabras mañana hoy gracia hermanos hermano',
  pt: 'deus senhor jesus cristo pai espírito santo santa nome orar oração oremos louvar louvor louvado glória glorificar abençoar bênção bendito obrigado graças aleluia amém poderoso igreja palavra palavras manhã hoje graça irmãos irmão',
  fr: 'dieu seigneur jésus christ père esprit saint sainte nom prier prière prions louer louange gloire glorifier bénir bénédiction béni merci alléluia amen puissant église parole paroles matin aujourd hui grâce frères',
  de: 'gott gottes herr herrn jesus christus vater geist heilig heilige heiligen heiliger name namen beten gebet loben lob preisen ehre herrlichkeit segen segnen gesegnet danke danken halleluja amen mächtig gemeinde kirche wort worte morgen heute gnade brüder geschwister',
  it: 'dio signore gesù cristo padre spirito santo santa nome pregare preghiera preghiamo lodare lode gloria glorificare benedire benedizione benedetto grazie alleluia amen potente chiesa parola parole mattina oggi grazia fratelli',
  nl: 'god gods heer heere here jezus christus vader geest heilig heilige naam bidden gebed loven lof prijzen glorie eer heerlijkheid zegen zegenen gezegend dank danken halleluja amen machtig kerk gemeente woord woorden morgen vandaag genade broeders',
  id: 'allah tuhan yesus kristus bapa roh kudus nama berdoa doa puji pujian memuji kemuliaan mulia memuliakan memberkati berkat terima kasih haleluya amin gereja jemaat firman perkataan pagi hari kasih karunia saudara',
  ro: 'dumnezeu domnul domnului isus hristos tatăl duhul sfânt sfântul numele nume rugăm rugăciune laudă lăudat slavă slava glorie binecuvânta binecuvântare mulțumim mulțumesc aleluia amin puternic biserica cuvântul cuvânt dimineața astăzi azi har harul frați',
  pl: 'bóg boga bogu pan pana panu jezus jezusa chrystus chrystusa ojciec duch święty imię modlić modlitwa chwała chwalić błogosławić błogosławiony dzięki dziękuję alleluja amen kościół słowo słowa rano dzisiaj dziś łaska bracia',
  ru: 'бог бога богу господь господа господу иисус иисуса христос христа отец дух святой святого имя молиться молитва хвала славить слава славу благословить благословение спасибо аллилуйя аминь церковь слово слова утро сегодня благодать братья',
  vi: 'đức chúa trời jêsus giêsu christ kitô cha thánh linh danh cầu nguyện ngợi khen vinh hiển phước cảm tạ ơn halêlugia amen hội lời sáng hôm nay ân điển',
  tl: 'dios diyos panginoon panginoong jesus cristo ama espiritu santo banal pangalan manalangin panalangin purihin papuri luwalhati kaluwalhatian pagpalain pagpapala salamat aleluya amen iglesia simbahan salita umaga biyaya kapatid',
  sw: 'mungu bwana yesu kristo baba roho mtakatifu jina kuomba maombi sifa sifuni utukufu bariki baraka asante haleluya amina kanisa neno asubuhi leo neema ndugu',
  ko: '하나님 하느님 주님 여호와 예수 예수님 그리스도 아버지 성령 성령님 거룩 이름 기도 찬양 찬송 영광 축복 감사 감사합니다 할렐루야 아멘 교회 말씀 아침 오늘 은혜 여러분 성도',
  zh: '上帝 耶和华 耶和華 耶稣 耶穌 基督 天父 父神 圣灵 聖靈 主耶稣 主耶穌 名字 祷告 禱告 赞美 讚美 荣耀 榮耀 祝福 感谢 感謝 哈利路亚 哈利路亞 阿们 阿們 教会 教會 早上 今天 恩典 弟兄 姊妹 姐妹',
  ja: '神様 主イエス イエス キリスト 天の父 聖霊 御名 祈り 祈ります 賛美 栄光 祝福 感謝 ハレルヤ アーメン 教会 今日 恵み 兄弟 姉妹 御言葉'
}

const wordSet = (words: string | undefined): Set<string> =>
  new Set((words ?? '').split(' ').flatMap((w) => (isUnspaced(w) ? runPairs(w).map((x) => x.word) : [letters(w)])).filter(Boolean))

const NONE: ReadonlySet<string> = new Set()
let common: ReadonlySet<string> = NONE
let pulpit: ReadonlySet<string> = NONE
let numbers: ReadonlySet<string> = NONE
let syllables = false

/** The words of the language the service is in; nothing for English, whose own lists are where they are used. */
export const setServiceWords = (language: string | null, numberWords: readonly string[] = []): void => {
  const base = language === 'zh-hant' ? 'zh' : (language ?? '')
  syllables = base === 'vi'
  common = COMMON[base] ? wordSet(COMMON[base]) : NONE
  pulpit = PULPIT[base] ? new Set([...wordSet(PULPIT[base])].map((w) => otherScriptWord(w) ?? w)) : NONE
  numbers = numberWords.length ? new Set(numberWords.flatMap((w) => folded(w).split(/[^\p{L}]+/u)).filter((w) => w.length > 2)) : NONE
}

/** Whether the service's language writes each syllable as a word, as Vietnamese does: most of what tells two apart is then the vowel. */
export const inSyllables = (): boolean => syllables
/** Whether a folded word is in every sentence of the service's language. */
export const isCommonWord = (word: string): boolean => common.has(word)
const commonIn = new Map<string, ReadonlySet<string>>()
/** The same of any language. */
export const isCommonIn = (language: string, word: string): boolean => {
  if (!commonIn.has(language)) commonIn.set(language, wordSet(COMMON[language]))
  return commonIn.get(language)!.has(word)
}
/** English's own, for telling it from the rest; not in COMMON, whose lists are for the services that are not in English. */
const COMMON_ENGLISH =
  'the and of to that this these those with for have has had was were are is it its he she him his they them their we our you your i my me but not from by at be been being will would can could should shall may might must do does did what which who whom when where why how there here then than so if because as an a in on or all any some no into about after before out up down over just very more most said says say saying know think want go going come let us one two'

/** What tells one language from the others by its words (see `inOtherWords`, nvidia/worker.ts). */
export interface LanguageWords {
  /** In every sentence of the language itself. */
  own: string[]
  /** In every sentence of each other one, and no word of its own. */
  others: string[][]
}
export const wordsToTellBy = (language: string, others: readonly string[]): LanguageWords => {
  const own = wordSet(COMMON[language])
  return {
    own: [...own],
    others: [COMMON_ENGLISH, ...others.filter((l) => l !== language).map((l) => COMMON[l])].flatMap((list) => (list ? [[...wordSet(list)].filter((w) => !own.has(w))] : []))
  }
}
/** Whether a folded word is a number in the service's language. */
export const isNumberWord = (word: string): boolean => numbers.has(word)
/** The pulpit's words in the service's language, folded. */
export const pulpitWords = (): ReadonlySet<string> => pulpit
