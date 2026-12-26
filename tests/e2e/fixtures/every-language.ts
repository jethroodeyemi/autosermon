/**
 * A church in each of the app's languages, for the specs that go through them
 * all: a few verses, how a book is written in short, and a song.
 *
 * The verses are from Bibles in the public domain, or in our own words where a
 * language has none; the songs are ours.
 */
export interface LanguageFixture {
  code: string
  /** For the test's title. */
  name: string
  /** As the app shows the books. */
  romans: string
  john: string
  /** John 3:17, as somebody in a hurry types it. */
  typed: string
  verses: Array<{ b: number; c: number; v: number; t: string }>
  /** Slides of two lines each. */
  song: string[]
}

export const EVERY_LANGUAGE: LanguageFixture[] = [
  {
    code: 'es',
    name: 'Spanish',
    romans: 'Romanos',
    john: 'Juan',
    typed: 'Jn 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Porque de tal manera amó Dios al mundo, que ha dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.' },
      { b: 43, c: 3, v: 17, t: 'Porque no envió Dios á su Hijo al mundo para que condene al mundo, mas para que el mundo sea salvo por él.' },
      { b: 43, c: 3, v: 18, t: 'El que en él cree, no es condenado; mas el que no cree, ya es condenado, porque no creyó en el nombre del unigénito Hijo de Dios.' },
      { b: 45, c: 8, v: 1, t: 'AHORA pues, ninguna condenación hay para los que están en Cristo Jesús, los que no andan conforme á la carne, mas conforme al espíritu.' },
      { b: 45, c: 8, v: 28, t: 'Y sabemos que á los que á Dios aman, todas las cosas les ayudan á bien, es á saber, á los que conforme al propósito son llamados.' },
      { b: 45, c: 8, v: 29, t: 'Porque á los que antes conoció, también predestinó para que fuesen hechos conformes á la imagen de su Hijo, para que él sea el primogénito entre muchos hermanos;' },
      { b: 19, c: 23, v: 1, t: 'Salmo de David. JEHOVÁ es mi pastor; nada me faltará.' },
      { b: 19, c: 23, v: 2, t: 'En lugares de delicados pastos me hará yacer: junto á aguas de reposo me pastoreará.' }
    ],
    song: [
      'Santo eres tú, Señor de todo\nAlzamos la voz a tu nombre',
      'Tu gracia nos sigue cada día\nJamás nos dejas en soledad',
      'Por eso cantamos hasta el alba\nY al mundo contamos lo que has hecho'
    ]
  },
  {
    code: 'pt',
    name: 'Portuguese',
    romans: 'Romanos',
    john: 'João',
    typed: 'Jo 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Porque Deus amou ao mundo de tal maneira, que deu o seu Filho unigênito; para que todo aquele que nele crê não pereça, mas tenha a vida eterna.' },
      { b: 43, c: 3, v: 17, t: 'Porque Deus não mandou seu Filho ao mundo para que condenasse ao mundo; mas sim para que o mundo por ele fosse salvo;' },
      { b: 43, c: 3, v: 18, t: 'Quem nele crer não é condenado; mas quem não crê já está condenado; pois não tem crido no nome do unigênito Filho de Deus.' },
      { b: 45, c: 8, v: 1, t: 'Portanto, agora, nenhuma condenação há para os que estão em Cristo Jesus.' },
      { b: 45, c: 8, v: 28, t: 'E sabemos que todas as coisas juntamente contribuem para o bem daqueles que amam a Deus, dos que são chamados segundo o seu propósito.' },
      { b: 45, c: 8, v: 29, t: 'Pois aos que desde antes conheceu, também os predestinou para serem conformes à imagem do seu Filho, para que ele seja o primogênito entre muitos irmãos.' },
      { b: 19, c: 23, v: 1, t: 'Salmo de Davi: O SENHOR é meu pastor, nada me faltará.' },
      { b: 19, c: 23, v: 2, t: 'Ele me faz deitar em pastos verdes, e me leva a águas quietas.' }
    ],
    song: [
      'Santo és tu, Senhor de tudo\nErguemos a voz ao teu nome',
      'A tua graça nos segue a cada dia\nTu nunca nos deixas sozinhos',
      'Por isso cantamos até o amanhecer\nE ao mundo contamos o que fizeste'
    ]
  },
  {
    code: 'fr',
    name: 'French',
    romans: 'Romains',
    john: 'Jean',
    typed: 'Jn 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Car Dieu a tant aimé le monde qu’il a donné son Fils unique, afin que quiconque croit en lui ne périsse point, mais qu’il ait la vie éternelle.' },
      { b: 43, c: 3, v: 17, t: 'Dieu, en effet, n’a pas envoyé son Fils dans le monde pour qu’il juge le monde, mais pour que le monde soit sauvé par lui.' },
      { b: 43, c: 3, v: 18, t: 'Celui qui croit en lui n’est point jugé ; mais celui qui ne croit pas est déjà jugé, parce qu’il n’a pas cru au nom du Fils unique de Dieu.' },
      { b: 45, c: 8, v: 1, t: 'Il n’y a donc maintenant aucune condamnation pour ceux qui sont en Jésus-Christ.' },
      { b: 45, c: 8, v: 28, t: 'Nous savons, du reste, que toutes choses concourent au bien de ceux qui aiment Dieu, de ceux qui sont appelés selon son dessein.' },
      { b: 45, c: 8, v: 29, t: 'Car ceux qu’il a connus d’avance, il les a aussi prédestinés à être semblables à l’image de son Fils, afin que son Fils fût le premier-né entre plusieurs frères.' },
      { b: 19, c: 23, v: 1, t: 'Cantique de David. L’Éternel est mon berger : je ne manquerai de rien.' },
      { b: 19, c: 23, v: 2, t: 'Il me fait reposer dans de verts pâturages, Il me dirige près des eaux paisibles.' }
    ],
    song: [
      'Tu es saint, Seigneur de tout\nNous élevons la voix vers ton nom',
      'Ta grâce nous suit chaque jour\nTu ne nous laisses jamais seuls',
      'Alors nous chantons jusqu’au matin\nEt disons au monde ce que tu as fait'
    ]
  },
  {
    code: 'de',
    name: 'German',
    romans: 'Römer',
    john: 'Johannes',
    typed: 'Joh 3,17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Denn also hat Gott die Welt geliebt, daß er seinen eingeborenen Sohn gab, auf daß jeder, der an ihn glaubt, nicht verloren gehe, sondern ewiges Leben habe.' },
      { b: 43, c: 3, v: 17, t: 'Denn Gott hat seinen Sohn nicht in die Welt gesandt, auf daß er die Welt richte, sondern auf daß die Welt durch ihn errettet werde.' },
      { b: 43, c: 3, v: 18, t: 'Wer an ihn glaubt, wird nicht gerichtet; wer aber nicht glaubt, ist schon gerichtet, weil er nicht geglaubt hat an den Namen des eingeborenen Sohnes Gottes.' },
      { b: 45, c: 8, v: 1, t: 'Also ist jetzt keine Verdammnis für die, welche in Christo Jesu sind.' },
      { b: 45, c: 8, v: 28, t: 'Wir wissen aber, daß denen, die Gott lieben, alle Dinge zum Guten mitwirken, denen, die nach Vorsatz berufen sind.' },
      { b: 45, c: 8, v: 29, t: 'Denn welche er zuvorerkannt hat, die hat er auch zuvorbestimmt, dem Bilde seines Sohnes gleichförmig zu sein, damit er der Erstgeborene sei unter vielen Brüdern.' },
      { b: 19, c: 23, v: 1, t: 'Ein Psalm von David. Jehova ist mein Hirte, mir wird nichts mangeln.' },
      { b: 19, c: 23, v: 2, t: 'Er lagert mich auf grünen Auen, er führt mich zu stillen Wassern.' }
    ],
    song: [
      'Heilig bist du, Herr über alles\nWir erheben die Stimme zu deinem Namen',
      'Deine Gnade folgt uns jeden Tag\nDu lässt uns niemals allein',
      'Darum singen wir bis zum Morgen\nUnd erzählen der Welt, was du getan hast'
    ]
  },
  {
    code: 'it',
    name: 'Italian',
    romans: 'Romani',
    john: 'Giovanni',
    typed: 'Gv 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Poiché Iddio ha tanto amato il mondo, che ha dato il suo unigenito Figliuolo, affinché chiunque crede in lui non perisca, ma abbia vita eterna.' },
      { b: 43, c: 3, v: 17, t: 'Infatti Iddio non ha mandato il suo Figliuolo nel mondo per giudicare il mondo, ma perché il mondo sia salvato per mezzo di lui.' },
      { b: 43, c: 3, v: 18, t: 'Chi crede in lui non è giudicato; chi non crede è già giudicato, perché non ha creduto nel nome dell’unigenito Figliuol di Dio.' },
      { b: 45, c: 8, v: 1, t: 'Non v’è dunque ora alcuna condanna per quelli che sono in Cristo Gesù;' },
      { b: 45, c: 8, v: 28, t: 'Or noi sappiamo che tutte le cose cooperano al bene di quelli che amano Dio, i quali son chiamati secondo il suo proponimento.' },
      { b: 45, c: 8, v: 29, t: 'Perché quelli che Egli ha preconosciuti, li ha pure predestinati ad esser conformi all’immagine del suo Figliuolo, ond’egli sia il primogenito fra molti fratelli;' },
      { b: 19, c: 23, v: 1, t: 'Salmo di Davide. L’Eterno è il mio pastore, nulla mi mancherà.' },
      { b: 19, c: 23, v: 2, t: 'Egli mi fa giacere in verdeggianti paschi, mi guida lungo le acque chete.' }
    ],
    song: [
      'Santo sei tu, Signore di tutto\nAlziamo la voce al tuo nome',
      'La tua grazia ci segue ogni giorno\nTu non ci lasci mai soli',
      'Per questo cantiamo fino al mattino\nE al mondo diciamo ciò che hai fatto'
    ]
  },
  {
    code: 'nl',
    name: 'Dutch',
    romans: 'Romeinen',
    john: 'Johannes',
    typed: 'Joh 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Want alzo lief heeft God de wereld gehad, dat Hij Zijn eniggeboren Zoon gegeven heeft, opdat een iegelijk die in Hem gelooft, niet verderve, maar het eeuwige leven hebbe.' },
      { b: 43, c: 3, v: 17, t: 'Want God heeft Zijn Zoon niet gezonden in de wereld, opdat Hij de wereld veroordelen zou, maar opdat de wereld door Hem zou behouden worden.' },
      { b: 43, c: 3, v: 18, t: 'Die in Hem gelooft, wordt niet veroordeeld, maar die niet gelooft, is alrede veroordeeld, dewijl hij niet heeft geloofd in den Naam des eniggeboren Zoons van God.' },
      { b: 45, c: 8, v: 1, t: 'Zo is er dan nu geen verdoemenis voor degenen, die in Christus Jezus zijn, die niet naar het vlees wandelen, maar naar den Geest.' },
      { b: 45, c: 8, v: 28, t: 'En wij weten, dat dengenen, die God liefhebben, alle dingen medewerken ten goede, namelijk dengenen, die naar Zijn voornemen geroepen zijn.' },
      { b: 45, c: 8, v: 29, t: 'Want die Hij te voren gekend heeft, die heeft Hij ook te voren verordineerd, den beelde Zijns Zoons gelijkvormig te zijn, opdat Hij de Eerstgeborene zij onder vele broederen.' },
      { b: 19, c: 23, v: 1, t: 'Een psalm van David. De HEERE is mijn Herder, mij zal niets ontbreken.' },
      { b: 19, c: 23, v: 2, t: 'Hij doet mij nederliggen in grazige weiden; Hij voert mij zachtjes aan zeer stille wateren.' }
    ],
    song: [
      'Heilig bent U, Heer over alles\nWij heffen onze stem tot Uw naam',
      'Uw genade volgt ons elke dag\nU laat ons nooit alleen',
      'Daarom zingen wij tot de morgen\nEn vertellen de wereld wat U deed'
    ]
  },
  {
    code: 'pl',
    name: 'Polish',
    romans: 'Rzymian',
    john: 'Jana',
    typed: 'J 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Albowiem tak Bóg umiłował świat, że Syna swego jednorodzonego dał, aby każdy, kto weń wierzy, nie zginął, ale miał żywot wieczny.' },
      { b: 43, c: 3, v: 17, t: 'Boć nie posłał Bóg Syna swego na świat, aby sądził świat, ale aby świat był zbawiony przezeń.' },
      { b: 43, c: 3, v: 18, t: 'Kto wierzy weń, nie będzie osądzony; ale kto nie wierzy, już jest osądzony, iż nie uwierzył w imię jednorodzonego Syna Bożego.' },
      { b: 45, c: 8, v: 1, t: 'Przetoż teraz żadnego potępienia nie masz tym, który będąc w Chrystusie Jezusie nie według ciała chodzą, ale według Ducha.' },
      { b: 45, c: 8, v: 28, t: 'A wiemy, iż tym, którzy miłują Boga, wszystkie rzeczy dopomagają ku dobremu, to jest tym, którzy według postanowienia Bożego powołani są.' },
      { b: 45, c: 8, v: 29, t: 'Albowiem, które on przejrzał, te też przenaznaczył, aby byli przypodobani obrazowi Syna jego, żeby on był pierworodnym między wieloma braćmi,' },
      { b: 19, c: 23, v: 1, t: 'Psalm Dawidowy. Pan jest pasterzem moim, na niczem mi nie zejdzie.' },
      { b: 19, c: 23, v: 2, t: 'Na paszach zielonych postawił mię; a do wód cichych prowadzi mię.' }
    ],
    song: [
      'Święty jesteś, Panie wszystkiego\nWznosimy głos do Twego imienia',
      'Twoja łaska idzie za nami każdego dnia\nNigdy nie zostawiasz nas samych',
      'Dlatego śpiewamy aż do świtu\nI mówimy światu, co uczyniłeś'
    ]
  },
  {
    code: 'ro',
    name: 'Romanian',
    romans: 'Romani',
    john: 'Ioan',
    typed: 'In 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Atât de mult a iubit Dumnezeu lumea, încât L-a dat pe singurul Său Fiu, ca oricine crede în El să nu piară, ci să aibă viață veșnică.' },
      { b: 43, c: 3, v: 17, t: 'Dumnezeu nu Și-a trimis Fiul în lume ca să judece lumea, ci pentru ca lumea să fie mântuită prin El.' },
      { b: 43, c: 3, v: 18, t: 'Cine crede în El nu este judecat; dar cine nu crede a fost deja judecat, pentru că nu a crezut în numele Fiului lui Dumnezeu.' },
      { b: 45, c: 8, v: 1, t: 'Acum dar nu mai este nicio osândire pentru cei care sunt în Hristos Isus.' },
      { b: 45, c: 8, v: 28, t: 'Știm că toate lucrurile lucrează împreună spre binele celor care Îl iubesc pe Dumnezeu, al celor chemați după planul Său.' },
      { b: 45, c: 8, v: 29, t: 'Căci pe cei pe care i-a cunoscut dinainte, i-a și rânduit dinainte să fie asemenea chipului Fiului Său.' },
      { b: 19, c: 23, v: 1, t: 'Domnul este păstorul meu, nu voi duce lipsă de nimic.' },
      { b: 19, c: 23, v: 2, t: 'El mă odihnește în pășuni verzi și mă duce la ape liniștite.' }
    ],
    song: [
      'Sfânt ești Tu, Domn peste toate\nÎnălțăm glasul spre Numele Tău',
      'Harul Tău ne urmează zi de zi\nNiciodată nu ne lași singuri',
      'De aceea cântăm până dimineața\nȘi spunem lumii ce ai făcut'
    ]
  },
  {
    code: 'ru',
    name: 'Russian',
    romans: 'Римлянам',
    john: 'От Иоанна',
    typed: 'Ин 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Ибо так возлюбил Бог мир, что отдал Сына Своего Единородного, дабы всякий верующий в Него, не погиб, но имел жизнь вечную.' },
      { b: 43, c: 3, v: 17, t: 'Ибо не послал Бог Сына Своего в мир, чтобы судить мир, но чтобы мир спасен был чрез Него.' },
      { b: 43, c: 3, v: 18, t: 'Верующий в Него не судится, а неверующий уже осужден, потому что не уверовал во имя Единородного Сына Божия.' },
      { b: 45, c: 8, v: 1, t: 'Итак нет ныне никакого осуждения тем, которые во Христе Иисусе живут не по плоти, но по духу,' },
      { b: 45, c: 8, v: 28, t: 'Притом знаем, что любящим Бога, призванным по Его изволению, все содействует ко благу.' },
      { b: 45, c: 8, v: 29, t: 'Ибо кого Он предузнал, тем и предопределил быть подобными образу Сына Своего, дабы Он был первородным между многими братиями.' },
      { b: 19, c: 22, v: 1, t: 'Господь - Пастырь мой; я ни в чем не буду нуждаться:' },
      { b: 19, c: 22, v: 2, t: 'Он покоит меня на злачных пажитях и водит меня к водам тихим,' }
    ],
    song: [
      'Свят Ты, Господь над всем\nМы поднимаем голос к имени Твоему',
      'Твоя милость идёт за нами каждый день\nТы никогда не оставишь нас одних',
      'Поэтому мы поём до самого утра\nИ расскажем миру о делах Твоих'
    ]
  },
  {
    code: 'ko',
    name: 'Korean',
    romans: '로마서',
    john: '요한복음',
    typed: '요 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: '하나님이 세상을 이처럼 사랑하사 독생자를 주셨으니 이는 저를 믿는 자마다 멸망치 않고 영생을 얻게 하려 하심이니라' },
      { b: 43, c: 3, v: 17, t: '하나님이 그 아들을 세상에 보내신 것은 세상을 심판하려 하심이 아니요 저로 말미암아 세상이 구원을 받게 하려 하심이라' },
      { b: 43, c: 3, v: 18, t: '저를 믿는 자는 심판을 받지 아니하는 것이요 믿지 아니하는 자는 하나님의 독생자의 이름을 믿지 아니하므로 벌써 심판을 받은 것이니라' },
      { b: 45, c: 8, v: 1, t: '그러므로 이제 그리스도 예수 안에 있는 자에게는 결코 정죄함이 없나니' },
      { b: 45, c: 8, v: 28, t: '우리가 알거니와 하나님을 사랑하는 자 곧 그 뜻대로 부르심을 입은 자들에게는 모든 것이 합력하여 선을 이루느니라' },
      { b: 45, c: 8, v: 29, t: '하나님이 미리 아신 자들로 또한 그 아들의 형상을 본받게 하기 위하여 미리 정하셨으니 이는 그로 많은 형제 중에서 맏아들이 되게 하려 하심이니라' },
      { b: 19, c: 23, v: 1, t: '다윗의 시 여호와는 나의 목자시니 내가 부족함이 없으리로다' },
      { b: 19, c: 23, v: 2, t: '그가 나를 푸른 초장에 누이시며 쉴만한 물 가으로 인도하시는도다' }
    ],
    song: [
      '거룩하신 주님 만유의 주여\n주의 이름 향해 소리 높이네',
      '주의 은혜 날마다 따르니\n우리를 홀로 두지 않으시네',
      '새벽이 올 때까지 노래하며\n주가 하신 일을 세상에 전하리'
    ]
  },
  {
    code: 'zh',
    name: 'Chinese',
    romans: '罗马书',
    john: '约翰福音',
    typed: '约 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: '「 神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不致灭亡，反得永生。' },
      { b: 43, c: 3, v: 17, t: '因为 神差他的儿子降世，不是要定世人的罪（或译：审判世人；下同），乃是要叫世人因他得救。' },
      { b: 43, c: 3, v: 18, t: '信他的人，不被定罪；不信的人，罪已经定了，因为他不信 神独生子的名。' },
      { b: 45, c: 8, v: 1, t: '如今，那些在基督耶稣里的就不定罪了。' },
      { b: 45, c: 8, v: 28, t: '我们晓得万事都互相效力，叫爱 神的人得益处，就是按他旨意被召的人。' },
      { b: 45, c: 8, v: 29, t: '因为他预先所知道的人，就预先定下效法他儿子的模样，使他儿子在许多弟兄中作长子。' },
      { b: 19, c: 23, v: 1, t: '（大卫的诗。）耶和华是我的牧者，我必不致缺乏。' },
      { b: 19, c: 23, v: 2, t: '他使我躺卧在青草地上，领我在可安歇的水边。' }
    ],
    song: [
      '圣洁的主 万有的主宰\n我们向你的名高声歌唱',
      '你的恩典天天跟随我们\n你从不撇下我们孤单',
      '所以我们歌唱直到天亮\n向世界述说你的作为'
    ]
  },
  {
    code: 'ja',
    name: 'Japanese',
    romans: 'ローマ人への手紙',
    john: 'ヨハネの福音書',
    typed: 'ヨハ 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: '神はそのひとり子を賜わったほどに、この世を愛して下さった。それは御子を信じる者がひとりも滅びないで、永遠の命を得るためである。' },
      { b: 43, c: 3, v: 17, t: '神が御子を世につかわされたのは、世をさばくためではなく、御子によって、この世が救われるためである。' },
      { b: 43, c: 3, v: 18, t: '彼を信じる者は、さばかれない。信じない者は、すでにさばかれている。神のひとり子の名を信じることをしないからである。' },
      { b: 45, c: 8, v: 1, t: 'こういうわけで、今やキリスト・イエスにある者は罪に定められることがない。' },
      { b: 45, c: 8, v: 28, t: '神は、神を愛する者たち、すなわち、ご計画に従って召された者たちと共に働いて、万事を益となるようにして下さることを、わたしたちは知っている。' },
      { b: 45, c: 8, v: 29, t: '神はあらかじめ知っておられる者たちを、更に御子のかたちに似たものとしようとして、あらかじめ定めて下さった。それは、御子を多くの兄弟の中で長子とならせるためであった。' },
      { b: 19, c: 23, v: 1, t: '主はわたしの牧者であって、わたしには乏しいことがない。' },
      { b: 19, c: 23, v: 2, t: '主はわたしを緑の牧場に伏させ、いこいのみぎわに伴われる。' }
    ],
    song: [
      '聖なる主 すべてのものの主\nその御名に声を上げよう',
      'あなたの恵みは日ごとに追いかけ\n決してひとりにはしない',
      'だから夜明けまで歌おう\nあなたのみわざを世界に告げよう'
    ]
  },
  {
    code: 'vi',
    name: 'Vietnamese',
    romans: 'Rô-ma',
    john: 'Giăng',
    typed: 'Gi 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Vì Ðức Chúa Trời yêu thương thế gian, đến nỗi đã ban Con một của Ngài, hầu cho hễ ai tin Con ấy không bị hư mất mà được sự sống đời đời.' },
      { b: 43, c: 3, v: 17, t: 'Vả, Ðức Chúa Trời đã sai Con Ngài xuống thế gian, chẳng phải để đoán xét thế gian đâu, nhưng hầu cho thế gian nhờ Con ấy mà được cứu.' },
      { b: 43, c: 3, v: 18, t: 'Ai tin Ngài thì chẳng bị đoán xét đâu; ai không tin thì đã bị đoán xét rồi, vì không tin đến danh Con một Ðức Chúa Trời.' },
      { b: 45, c: 8, v: 1, t: 'Cho nên hiện nay chẳng còn có sự đoán phạt nào cho những kẻ ở trong Ðức Chúa Jêsus Christ;' },
      { b: 45, c: 8, v: 28, t: 'Vả, chúng ta biết rằng mọi sự hiệp lại làm ích cho kẻ yêu mến Ðức Chúa Trời, tức là cho kẻ được gọi theo ý muốn Ngài đã định.' },
      { b: 45, c: 8, v: 29, t: 'Vì Ngài cũng đã định sẵn để nên giống như hình bóng Con Ngài, hầu cho Con nầy được làm Con cả ở giữa nhiều anh em;' },
      { b: 19, c: 23, v: 1, t: 'Ðức Giê-hô-va là Ðấng chăn giữ tôi: tôi sẽ chẳng thiếu thốn gì.' },
      { b: 19, c: 23, v: 2, t: 'Ngài khiến tôi an nghỉ nơi đồng cỏ xanh tươi, Dẫn tôi đến mé nước bình tịnh.' }
    ],
    song: [
      'Ngài là thánh, Chúa của muôn loài\nChúng con cất tiếng ngợi danh Ngài',
      'Ân điển Ngài theo con mỗi ngày\nNgài chẳng bao giờ bỏ con một mình',
      'Nên chúng con hát đến rạng đông\nVà kể cho thế gian việc Ngài làm'
    ]
  },
  {
    code: 'id',
    name: 'Indonesian',
    romans: 'Roma',
    john: 'Yohanes',
    typed: 'Yoh 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Sebab begitu besar kasih Allah akan dunia, sampai Anak-Nya yang tunggal Ia berikan, agar siapa pun yang percaya kepada-Nya tidak binasa melainkan hidup selamanya.' },
      { b: 43, c: 3, v: 17, t: 'Allah mengirim Anak-Nya ke dunia bukan untuk menghukum dunia, tetapi agar dunia diselamatkan oleh-Nya.' },
      { b: 43, c: 3, v: 18, t: 'Siapa percaya kepada-Nya tidak dihukum; siapa tidak percaya sudah berada di bawah hukuman.' },
      { b: 45, c: 8, v: 1, t: 'Maka sekarang tidak ada lagi hukuman bagi mereka yang ada di dalam Kristus Yesus.' },
      { b: 45, c: 8, v: 28, t: 'Kita tahu bahwa dalam segala hal Allah bekerja untuk kebaikan orang yang mengasihi Dia, yang dipanggil menurut rencana-Nya.' },
      { b: 45, c: 8, v: 29, t: 'Sebab mereka yang dikenal-Nya sejak semula, Ia tentukan juga untuk menjadi serupa dengan gambar Anak-Nya.' },
      { b: 19, c: 23, v: 1, t: 'TUHAN gembalaku, aku tidak akan kekurangan apa pun.' },
      { b: 19, c: 23, v: 2, t: 'Ia membaringkan aku di padang yang hijau dan menuntun aku ke air yang tenang.' }
    ],
    song: [
      'Kuduslah Engkau, Tuhan atas semua\nKami angkat suara bagi nama-Mu',
      'Kasih-Mu mengikuti kami setiap hari\nTak pernah Kau tinggalkan kami sendiri',
      'Maka kami bernyanyi sampai pagi\nDan ceritakan pada dunia karya-Mu'
    ]
  },
  {
    code: 'tl',
    name: 'Filipino',
    romans: 'Mga Taga-Roma',
    john: 'Juan',
    typed: 'Jn 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Sapagka\'t gayon na lamang ang pagsinta ng Dios sa sanglibutan, na ibinigay niya ang kaniyang bugtong na Anak, upang ang sinomang sa kaniya\'y sumampalataya ay huwag mapahamak, kundi magkaroon ng buhay na walang hanggan.' },
      { b: 43, c: 3, v: 17, t: 'Sapagka\'t hindi sinugo ng Dios ang Anak sa sanglibutan upang hatulan ang sanglibutan; kundi upang ang sanglibutan ay maligtas sa pamamagitan niya.' },
      { b: 43, c: 3, v: 18, t: 'Ang sumasampalataya sa kaniya ay hindi hinahatulan; ang hindi sumasampalataya ay hinatulan na, sapagka\'t hindi siya sumampalataya sa pangalan ng bugtong na Anak ng Dios.' },
      { b: 45, c: 8, v: 1, t: 'Ngayon nga\'y wala nang anomang hatol sa mga na kay Cristo Jesus.' },
      { b: 45, c: 8, v: 28, t: 'At nalalaman natin na ang lahat ng mga bagay ay nagkakalakip na gumagawa sa ikabubuti ng mga nagsisiibig sa Dios, sa makatuwid baga\'y niyaong mga tinawag alinsunod sa kaniyang nasa.' },
      { b: 45, c: 8, v: 29, t: 'Sapagka\'t yaong mga nang una pa\'y kaniyang nakilala, ay itinalaga naman niya na maging katulad ng larawan ng kaniyang Anak, upang siya ang maging panganay sa maraming magkakapatid:' },
      { b: 19, c: 23, v: 1, t: 'Ang Panginoon ay aking pastor; hindi ako mangangailangan.' },
      { b: 19, c: 23, v: 2, t: 'Kaniyang pinahihiga ako sa sariwang pastulan: pinapatnubayan niya ako sa siping ng mga tubig na pahingahan,' }
    ],
    song: [
      'Banal Ka, Panginoon ng lahat\nItinataas namin ang tinig sa ngalan Mo',
      'Ang biyaya Mo ay sumusunod araw-araw\nHindi Mo kami iniiwang mag-isa',
      'Kaya aawit kami hanggang umaga\nAt sasabihin sa mundo ang ginawa Mo'
    ]
  },
  {
    code: 'sw',
    name: 'Swahili',
    romans: 'Warumi',
    john: 'Yohana',
    typed: 'Yn 3:17',
    verses: [
      { b: 43, c: 3, v: 16, t: 'Mungu aliupenda ulimwengu sana, akamtoa Mwana wake wa pekee, ili yeyote anayemwamini asiangamie bali aishi milele.' },
      { b: 43, c: 3, v: 17, t: 'Mungu hakumtuma Mwana wake ulimwenguni kuuhukumu ulimwengu, ila ulimwengu uokolewe kupitia kwake.' },
      { b: 43, c: 3, v: 18, t: 'Anayemwamini hahukumiwi, lakini asiyemwamini amekwisha kuhukumiwa.' },
      { b: 45, c: 8, v: 1, t: 'Basi sasa hakuna tena hukumu kwa wale walio ndani ya Kristo Yesu.' },
      { b: 45, c: 8, v: 28, t: 'Tunajua kwamba katika mambo yote Mungu hufanya kazi kwa ajili ya mema ya wale wanaompenda, walioitwa kwa kusudi lake.' },
      { b: 45, c: 8, v: 29, t: 'Kwa maana wale aliowajua tangu mwanzo, aliwachagua pia wafanane na mfano wa Mwana wake.' },
      { b: 19, c: 23, v: 1, t: 'Bwana ndiye mchungaji wangu, sitapungukiwa na kitu.' },
      { b: 19, c: 23, v: 2, t: 'Hunilaza penye majani mabichi, huniongoza kando ya maji matulivu.' }
    ],
    song: [
      'Wewe ni mtakatifu, Bwana wa vyote\nTunapaza sauti kwa jina lako',
      'Neema yako yatufuata kila siku\nHutuachi kamwe peke yetu',
      'Kwa hiyo tutaimba hadi asubuhi\nNa kuuambia ulimwengu uliyotenda'
    ]
  }
]
