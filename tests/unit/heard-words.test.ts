/**
 * What a service says of itself, in every language but English
 * (director/heard-words.ts): a hand-over is heard as one, a song given to the
 * room as one, a petition as one, and a sermon that only uses the same words
 * as neither.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setHeardLanguage } from '../../src/main/services/bible/spoken'
import { heardWords, wordsHeard } from '../../src/main/services/director/heard-words'
import { prayerPoints } from '../../src/main/services/director/prayer'
import { cueKinds } from '../../src/main/services/director/segments'
import { wordTriples } from '../../src/main/services/director/session-model'
import { announcesSong } from '../../src/main/services/director/songs'

afterEach(() => setHeardLanguage(undefined))

interface Said {
  prayer: string
  word: string
  sermon: string
  thanksgiving: string
  welcome: string
  testimony: string
  offering: string
  closing: string
  specials: string
  song: string
  petition: string
  instruction: string
  response: string
  /** Sermon sentences that use the words of a hand-over and are none. */
  plain: string[]
}

const SAID: Record<string, Said> = {
  es: {
    prayer: 'Pongámonos de pie, vamos a orar.',
    word: 'Abran sus Biblias en el libro de Romanos.',
    sermon: 'El título de mi mensaje es la fe que vence.',
    thanksgiving: 'Este es el tiempo de acción de gracias, invito al coro.',
    welcome: 'Bienvenidos a la casa del Señor, y estos son los anuncios.',
    testimony: 'Vamos a escuchar un testimonio.',
    offering: 'Es tiempo de traer los diezmos y las ofrendas.',
    closing: 'La gracia de nuestro Señor Jesucristo sea con todos ustedes.',
    specials: 'Hoy tenemos la presentación del bebé de la familia.',
    song: 'Cantemos juntos al Señor.',
    petition: 'Padre, te pedimos que sanes a cada enfermo en este lugar.',
    instruction: 'Levanten las manos y digan gracias, Señor.',
    response: 'Amén.',
    plain: ['Y así descendió a la ciudad de Jope.', 'Eso es lo que el Señor ha hecho por nosotros.', 'Pablo escribe a los romanos desde Corinto.']
  },
  pt: {
    prayer: 'Vamos ficar de pé, vamos orar.',
    word: 'Abram as suas Bíblias no livro de Romanos.',
    sermon: 'O tema da mensagem de hoje é a fé que vence.',
    thanksgiving: 'É o momento de ação de graças, convido o coral.',
    welcome: 'Sejam bem-vindos à casa do Senhor, e estes são os avisos.',
    testimony: 'Vamos ouvir um testemunho.',
    offering: 'É hora de trazer os dízimos e as ofertas.',
    closing: 'A graça do Senhor Jesus Cristo seja com todos vocês.',
    specials: 'Hoje temos a apresentação do bebê da família.',
    song: 'Vamos cantar juntos ao Senhor.',
    petition: 'Pai, te pedimos que cures cada enfermo neste lugar.',
    instruction: 'Fiquem de pé e digam obrigado, Senhor.',
    response: 'Amém!',
    plain: ['E assim desceu à cidade de Jope.', 'Isso é o que o Senhor fez por nós.', 'Paulo escreve aos romanos de Corinto.']
  },
  fr: {
    prayer: 'Levons-nous, prions ensemble.',
    word: 'Ouvrez vos Bibles dans le livre des Romains.',
    sermon: 'Le titre de mon message est la foi qui triomphe.',
    thanksgiving: "C'est le moment d'action de grâce, j'invite la chorale.",
    welcome: "Bienvenue à l'église, et voici les annonces.",
    testimony: 'Nous allons écouter un témoignage.',
    offering: "C'est le moment d'apporter les dîmes et les offrandes.",
    closing: 'La grâce de notre Seigneur Jésus-Christ soit avec vous tous.',
    specials: "Aujourd'hui nous avons la présentation de l'enfant.",
    song: 'Chantons ensemble au Seigneur.',
    petition: 'Père, nous te demandons de guérir chaque malade dans ce lieu.',
    instruction: 'Levez les mains et dites merci, Seigneur.',
    response: 'Amen.',
    plain: ['Et il descendit à la ville de Joppé.', "C'est ce que le Seigneur a fait pour nous.", 'Paul écrit aux Romains depuis Corinthe.']
  },
  de: {
    prayer: 'Steht bitte auf, lasst uns beten.',
    word: 'Schlagt eure Bibeln auf im Römerbrief.',
    sermon: 'Das Thema meiner Predigt ist der Glaube, der überwindet.',
    thanksgiving: 'Jetzt ist die Zeit der Danksagung, ich bitte den Chor nach vorne.',
    welcome: 'Herzlich willkommen im Gottesdienst, hier sind die Ansagen.',
    testimony: 'Wir hören jetzt ein Zeugnis.',
    offering: 'Wir sammeln jetzt die Kollekte und den Zehnten ein.',
    closing: 'Die Gnade unseres Herrn Jesus Christus sei mit euch allen.',
    specials: 'Heute haben wir eine Kindersegnung.',
    song: 'Lasst uns zusammen singen.',
    petition: 'Vater, wir bitten dich, heile jeden Kranken an diesem Ort.',
    instruction: 'Hebt eure Hände und sagt danke, Herr.',
    response: 'Amen!',
    plain: ['Und er ging hinab in die Stadt Joppe.', 'Das hat der Herr für uns getan.', 'Christus ist das Opfer für unsere Sünden.']
  },
  it: {
    prayer: 'Alziamoci in piedi, preghiamo.',
    word: 'Aprite le vostre Bibbie nel libro dei Romani.',
    sermon: 'Il titolo del mio messaggio è la fede che vince.',
    thanksgiving: 'È il momento di ringraziamento, invito il coro.',
    welcome: 'Benvenuti nella casa del Signore, e questi sono gli annunci.',
    testimony: 'Ascoltiamo una testimonianza.',
    offering: 'È il momento di portare le decime e le offerte.',
    closing: 'La grazia del Signore Gesù Cristo sia con tutti voi.',
    specials: 'Oggi abbiamo la presentazione del bambino.',
    song: 'Cantiamo insieme al Signore.',
    petition: 'Padre, ti chiediamo di guarire ogni malato in questo luogo.',
    instruction: 'Alzate le mani e dite grazie, Signore.',
    response: 'Amen.',
    plain: ['E così scese nella città di Ioppe.', 'Questo è ciò che il Signore ha fatto per noi.', 'Paolo scrive ai Romani da Corinto.']
  },
  nl: {
    prayer: 'Wilt u gaan staan, laten we bidden.',
    word: 'Sla uw Bijbels open bij de brief aan de Romeinen.',
    sermon: 'De titel van mijn boodschap is geloof dat overwint.',
    thanksgiving: 'Dit is het moment van dankzegging, ik nodig het koor uit.',
    welcome: 'Welkom in de kerk, en dit zijn de mededelingen.',
    testimony: 'We luisteren naar een getuigenis.',
    offering: 'Het is tijd voor de collecte en de tienden.',
    closing: 'De genade van onze Heer Jezus Christus zij met u allen.',
    specials: 'Vandaag is er het opdragen van een kindje.',
    song: 'Laten we samen zingen voor de Heer.',
    petition: 'Vader, wij vragen u om elke zieke op deze plaats te genezen.',
    instruction: 'Hef uw handen en zeg mij na, dank u, Heer.',
    response: 'Amen.',
    plain: ['En zo ging hij naar de stad Joppe.', 'Dat is wat de Heer voor ons gedaan heeft.', 'Paulus schrijft aan de Romeinen vanuit Korinthe.']
  },
  pl: {
    prayer: 'Powstańmy, módlmy się.',
    word: 'Otwórzcie swoje Biblie na Liście do Rzymian.',
    sermon: 'Tytuł mojego kazania to wiara, która zwycięża.',
    thanksgiving: 'To jest czas dziękczynienia, zapraszam chór.',
    welcome: 'Witamy was serdecznie w naszym kościele, a oto ogłoszenia.',
    testimony: 'Posłuchajmy teraz świadectwa.',
    offering: 'Teraz zbierzemy kolektę i dziesięcinę.',
    closing: 'Łaska Pana naszego Jezusa Chrystusa niech będzie z wami wszystkimi.',
    specials: 'Dzisiaj mamy błogosławieństwo dzieci.',
    song: 'Zaśpiewajmy razem dla Pana.',
    petition: 'Ojcze, prosimy Cię, uzdrów każdego chorego w tym miejscu.',
    instruction: 'Podnieście ręce i powiedzcie dziękuję, Panie.',
    response: 'Amen.',
    plain: ['I tak zszedł do miasta Joppy.', 'To właśnie Pan dla nas uczynił.', 'Chrystus jest ofiarą za nasze grzechy.', 'Panie i panowie, posłuchajcie tej historii.']
  },
  ro: {
    prayer: 'Să ne ridicăm în picioare, să ne rugăm.',
    word: 'Deschideți Bibliile la cartea Romani.',
    sermon: 'Titlul mesajului meu este credința care biruiește.',
    thanksgiving: 'Este momentul de mulțumire, invit corul.',
    welcome: 'Bine ați venit în casa Domnului, iar acestea sunt anunțurile.',
    testimony: 'Să ascultăm o mărturie.',
    offering: 'Este timpul pentru zeciuială și colectă.',
    closing: 'Harul Domnului nostru Isus Hristos să fie cu voi toți.',
    specials: 'Astăzi avem binecuvântarea copilului.',
    song: 'Să cântăm împreună Domnului.',
    petition: 'Tată, te rugăm să vindeci fiecare bolnav din acest loc.',
    instruction: 'Ridicați mâinile și spuneți mulțumesc, Doamne.',
    response: 'Amin.',
    plain: ['Și așa a coborât în cetatea Iope.', 'Aceasta a făcut Domnul pentru noi.', 'Hristos este jertfa pentru păcatele noastre.']
  },
  ru: {
    prayer: 'Давайте встанем и помолимся.',
    word: 'Откройте ваши Библии на Послании к Римлянам.',
    sermon: 'Тема моей проповеди — вера, которая побеждает.',
    thanksgiving: 'Сейчас время благодарения, приглашаю хор.',
    welcome: 'Добро пожаловать в нашу церковь, а теперь объявления.',
    testimony: 'Послушаем свидетельство.',
    offering: 'Сейчас мы соберём десятину и пожертвования.',
    closing: 'Благодать Господа нашего Иисуса Христа да будет со всеми вами.',
    specials: 'Сегодня у нас благословение ребёнка.',
    song: 'Давайте споём вместе Господу.',
    petition: 'Отец, мы просим Тебя исцелить каждого больного в этом месте.',
    instruction: 'Поднимите руки и скажите спасибо, Господи.',
    response: 'Аминь.',
    plain: ['И он пошёл в город Иоппию.', 'Вот что Господь сделал для нас.', 'Павел пишет римлянам из Коринфа.']
  },
  ko: {
    prayer: '다 같이 일어나서 기도합시다.',
    word: '성경을 펴시기 바랍니다. 로마서입니다.',
    sermon: '오늘 설교 제목은 이기는 믿음입니다.',
    thanksgiving: '이제 감사헌금을 드리겠습니다.',
    welcome: '우리 교회에 오신 여러분을 환영합니다. 광고 말씀드리겠습니다.',
    testimony: '간증을 듣겠습니다.',
    offering: '십일조와 헌금을 드리겠습니다.',
    closing: '주 예수 그리스도의 은혜와 하나님의 사랑이 함께 있을지어다.',
    specials: '오늘은 유아세례가 있습니다.',
    song: '다 함께 찬양합시다.',
    petition: '하나님 아버지, 이곳에 있는 모든 병자를 고쳐 주시옵소서.',
    instruction: '손을 들고 감사하다고 고백합시다.',
    response: '아멘.',
    plain: ['그래서 그는 욥바로 내려갔습니다.', '이것이 주님이 우리를 위해 하신 일입니다.', '바울은 고린도에서 로마서를 썼습니다.']
  },
  zh: {
    prayer: '请大家起立，我们一起祷告。',
    word: '请大家打开圣经，罗马书。',
    sermon: '今天讲道的题目是得胜的信心。',
    thanksgiving: '现在是感恩时间，有请诗班。',
    welcome: '欢迎大家来到我们的教会，下面是报告。',
    testimony: '我们来听一个见证。',
    offering: '现在是奉献的时间。',
    closing: '愿主耶稣基督的恩惠与你们众人同在。',
    specials: '今天有孩童奉献礼。',
    song: '我们一起来唱这首歌。',
    petition: '天父，我们求你医治这里每一个生病的人。',
    instruction: '举起手来，跟我说，感谢主。',
    response: '阿们。',
    plain: ['于是他下到约帕去了。', '这就是主为我们所做的。', '保罗在哥林多写了罗马书。', '他作了那个家的主人。']
  },
  ja: {
    prayer: 'ご起立ください。共にお祈りしましょう。',
    word: '聖書をお開きください。ローマ人への手紙です。',
    sermon: '今日の説教の題は、勝利の信仰です。',
    thanksgiving: 'これから感謝の時です。聖歌隊の賛美をお聞きください。',
    welcome: 'ようこそ教会へ。お知らせがあります。',
    testimony: '証しを聞きましょう。',
    offering: '献金の時間です。',
    closing: '主イエス・キリストの恵みが、皆さんと共にありますように。',
    specials: '今日は献児式があります。',
    song: '一緒に賛美しましょう。',
    petition: '天のお父様、ここにいる病気の人をみな癒してください。',
    instruction: '手を上げて、主に感謝しますと言いましょう。',
    response: 'アーメン。',
    plain: ['それで彼はヨッパに下って行きました。', 'これが主が私たちのためにしてくださったことです。', 'パウロはコリントでローマ書を書きました。']
  },
  vi: {
    prayer: 'Mời hội thánh đứng lên, chúng ta cùng cầu nguyện.',
    word: 'Xin mở Kinh Thánh ra, sách Rô-ma.',
    sermon: 'Tựa đề của bài giảng hôm nay là đức tin đắc thắng.',
    thanksgiving: 'Bây giờ là giờ tạ ơn, mời ban hát.',
    welcome: 'Chào mừng quý vị đến với hội thánh, sau đây là phần thông báo.',
    testimony: 'Chúng ta nghe một lời chứng.',
    offering: 'Đây là lúc dâng hiến và dâng phần mười.',
    closing: 'Nguyện ân điển của Chúa Giê-xu ở cùng tất cả anh chị em.',
    specials: 'Hôm nay có lễ dâng con.',
    song: 'Chúng ta cùng hát ngợi khen Chúa.',
    petition: 'Lạy Cha, chúng con cầu xin Cha chữa lành mọi người bệnh ở đây.',
    instruction: 'Hãy giơ tay lên và nói theo tôi, cảm ơn Chúa.',
    response: 'A-men.',
    plain: ['Vậy ông đi xuống thành Giốp-bê.', 'Đó là điều Chúa đã làm cho chúng ta.', 'Phao-lô viết thư cho người Rô-ma.']
  },
  id: {
    prayer: 'Mari kita berdiri, mari kita berdoa.',
    word: 'Buka Alkitab Saudara di kitab Roma.',
    sermon: 'Judul khotbah hari ini adalah iman yang menang.',
    thanksgiving: 'Sekarang waktu pengucapan syukur, kami mengundang paduan suara.',
    welcome: 'Selamat datang di gereja kami, berikut pengumuman.',
    testimony: 'Mari kita dengarkan kesaksian.',
    offering: 'Saatnya membawa persepuluhan dan persembahan.',
    closing: 'Kasih karunia Tuhan Yesus Kristus menyertai Saudara semua.',
    specials: 'Hari ini ada penyerahan anak.',
    song: 'Mari kita menyanyikan lagu ini bersama.',
    petition: 'Bapa, kami mohon sembuhkanlah setiap orang sakit di tempat ini.',
    instruction: 'Angkat tangan dan katakan terima kasih, Tuhan.',
    response: 'Amin.',
    plain: ['Lalu ia turun ke kota Yope.', 'Itulah yang Tuhan lakukan bagi kita.', 'Paulus menulis kepada jemaat Roma dari Korintus.']
  },
  tl: {
    prayer: 'Tumayo po tayo at manalangin tayo.',
    word: 'Buksan po natin ang ating mga Bibliya sa Roma.',
    sermon: 'Ang pamagat ng aking mensahe ay pananampalatayang nagtatagumpay.',
    thanksgiving: 'Ito ang oras ng pasasalamat, tinatawag ko ang koro.',
    welcome: 'Maligayang pagdating sa ating simbahan, narito ang mga anunsyo.',
    testimony: 'Pakinggan natin ang isang patotoo.',
    offering: 'Oras na para sa ikapu at mga handog.',
    closing: 'Ang biyaya ng ating Panginoong Hesus ay sumainyong lahat.',
    specials: 'Ngayon ay may dedikasyon ng bata.',
    song: 'Umawit tayo sa Panginoon.',
    petition: 'Ama, hinihiling namin na pagalingin mo ang bawat maysakit dito.',
    instruction: 'Itaas natin ang ating mga kamay at sabihin, salamat, Panginoon.',
    response: 'Amen.',
    plain: ['At siya ay bumaba sa bayan ng Joppe.', 'Iyan ang ginawa ng Panginoon para sa atin.', 'Sumulat si Pablo sa mga taga-Roma.']
  },
  sw: {
    prayer: 'Tusimame, tuombe.',
    word: 'Fungueni Biblia zenu katika kitabu cha Warumi.',
    sermon: 'Kichwa cha ujumbe wangu ni imani inayoshinda.',
    thanksgiving: 'Huu ni wakati wa shukrani, tunakaribisha kwaya.',
    welcome: 'Karibuni katika kanisa letu, na haya ni matangazo.',
    testimony: 'Tusikilize ushuhuda.',
    offering: 'Ni wakati wa kutoa zaka na sadaka.',
    closing: 'Neema ya Bwana wetu Yesu Kristo iwe nanyi nyote.',
    specials: 'Leo tuna kuweka wakfu mtoto.',
    song: 'Tuimbe pamoja kwa Bwana.',
    petition: 'Baba, tunakuomba umponye kila mgonjwa mahali hapa.',
    instruction: 'Inueni mikono na semeni asante, Bwana.',
    response: 'Amina.',
    plain: ['Basi akashuka mpaka mji wa Yafa.', 'Hivyo ndivyo Bwana alivyotufanyia.', 'Paulo aliwaandikia Warumi kutoka Korintho.']
  }
}

const KIND = {
  prayer: 'prayer',
  word: 'word',
  sermon: 'word',
  thanksgiving: 'thanksgiving',
  welcome: 'welcome',
  testimony: 'welcome',
  offering: 'offering',
  closing: 'closing',
  specials: 'specials'
} as const

describe.each(Object.entries(SAID))('a service in %s', (language, said) => {
  it.each(Object.entries(KIND))('hears the hand-over to %s', (what, kind) => {
    setHeardLanguage(language)
    expect(cueKinds(said[what as keyof typeof KIND]).map((c) => c.kind)).toContain(kind)
  })

  it('hears nothing in a sentence that hands over to nothing', () => {
    setHeardLanguage(language)
    for (const line of said.plain) {
      expect(cueKinds(line), line).toEqual([])
      expect(prayerPoints(line), line).toEqual([])
      expect(announcesSong(line), line).toBe(false)
    }
  })

  it('hears a song given to the room, and only there', () => {
    setHeardLanguage(language)
    expect(announcesSong(said.song)).toBe(true)
    for (const what of ['prayer', 'word', 'sermon', 'offering', 'closing', 'petition'] as const) expect(announcesSong(said[what]), said[what]).toBe(false)
  })

  it('tells a petition from a call to the room and from its answer', () => {
    setHeardLanguage(language)
    expect(prayerPoints(said.petition)).toHaveLength(1)
    expect(prayerPoints(said.instruction)).toEqual([])
    expect(prayerPoints(said.response)).toEqual([])
  })

  it('counts the words of each part more in that part than in the others', () => {
    setHeardLanguage(language)
    const words = heardWords()!
    const lines = { pray: `${said.prayer} ${said.petition}`, word: `${said.word} ${said.sermon}`, close: said.closing, specials: said.specials, talk: `${said.welcome} ${said.offering}`, thanks: said.thanksgiving }
    for (const [list, own] of Object.entries(lines)) expect(words.count(list as keyof typeof lines, own), `${list}: ${own}`).toBeGreaterThan(0)
    expect(words.count('greet', said.prayer)).toBeGreaterThan(0)
    expect(words.count('pray', said.word)).toBe(0)
    expect(words.count('close', said.sermon)).toBe(0)
  })
})

describe('the English measures', () => {
  it('are left as they were for an English service', () => {
    setHeardLanguage('en')
    expect(heardWords()).toBeNull()
    expect(wordTriples("Don't be afraid, for I'm with you")).toEqual(['dont be afraid', 'be afraid for', 'afraid for im', 'for im with', 'im with you'])
    expect(wordsHeard('one two  three')).toBe(3)
  })

  it('find the lines of a song in any alphabet', () => {
    setHeardLanguage('ru')
    expect(wordTriples('Свят, свят, свят Господь')).toEqual(['свят свят свят', 'свят свят господь'])
    setHeardLanguage('zh')
    expect(wordTriples('奇异恩典何等甘甜')).toHaveLength(4)
    expect(wordsHeard('奇异恩典何等甘甜')).toBeCloseTo(4.8)
  })
})
