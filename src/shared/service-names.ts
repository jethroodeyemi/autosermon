/**
 * What the parts of a service are called in other languages, as their orders
 * of service print them: "Alabanza y adoración", "Predigt", "설교".
 *
 * A session's name says what the app does through it (`segmentKind` in
 * types.ts): follow the songs, listen for verses, or keep time. The names there
 * are English; a name none of them knows is looked up here, in every language,
 * so a church that prints two languages is read in both.
 *
 * One line a kind, in the order they are tried, which matters as it does in
 * English: a closing prayer is the close, and a prayer of thanksgiving is a
 * prayer. A word with "*" at an end is the stem of one, and Chinese, Japanese
 * and Korean are found anywhere in the name.
 */
import { appLanguage } from './i18n'
import type { SegmentKind } from './types'
import { folded } from './words'

type Lines = Array<[SegmentKind, string]>

const NAMES: Record<string, Lines> = {
  es: [
    ['closing', 'clausura|cierre|despedida|bendición*|final|finales|conclusión'],
    ['communion', 'santa cena|cena del señor|comunión|partimiento del pan|eucaristía'],
    ['reading', 'lectura*|versículo para memorizar|texto áureo|texto bíblico'],
    ['prayer', 'oración*|oraciones|intercesión|ruego*|súplica*|llamado al altar|llamamiento|unción|profétic*|declaraci*|clamor'],
    ['thanksgiving', 'acción de gracias|acciones de gracias|agradecimiento*|gratitud'],
    ['word', 'ministración de la palabra|ministerio de la palabra'],
    ['other', 'venta*|recaudación*|informe*|reporte*'],
    ['praise', 'alabanza*|adoración|canto|cantos|canción|canciones|cántico*|himno*|coro|coros|coral|música*|musical'],
    ['word', 'sermón*|mensaje*|predicación*|prédica*|palabra de dios|la palabra|exposición|exhortación|estudio bíblico|enseñanza*|seminario*|taller*|conferencia*|preguntas y respuestas|panel|lección*|devocional*|escuela dominical|reflexión|homilía'],
    ['testimony', 'testimonio*'],
    ['welcome', 'bienvenida*|anuncio*|aviso*|saludo*|presentación de visitas|visitas|introducción|apertura'],
    ['offering', 'ofrenda*|diezmo*|colecta'],
    ['specials', 'dedicación*|presentación de niños|presentación de bebés|presentación de bebé|cumpleaños|boda*|matrimonio*|aniversario*|especial|especiales'],
    ['word', 'palabra*'],
    ['prayer', 'ministración']
  ],
  pt: [
    ['closing', 'encerramento|despedida|bênção*|bênçãos|final|finais|conclusão'],
    ['communion', 'santa ceia|ceia do senhor|ceia|comunhão|partir do pão|eucaristia'],
    ['reading', 'leitura*|versículo do dia|texto bíblico'],
    ['prayer', 'oração*|orações|intercessão|súplica*|apelo|clamor|unção|profétic*|declaraç*'],
    ['thanksgiving', 'ação de graças|ações de graças|agradecimento*|gratidão'],
    ['word', 'ministração da palavra|ministério da palavra'],
    ['other', 'venda*|arrecadação|relatório*|bazar'],
    ['praise', 'louvor*|adoração|cântico*|canto|cantos|canção|canções|hino*|coral|coro|música*|musical'],
    ['word', 'sermão|mensagem|mensagens|pregação|palavra de deus|a palavra|exposição|exortação|estudo bíblico|ensino*|ensinamento*|seminário|oficina|palestra*|perguntas e respostas|painel|lição|devocional|escola dominical|ebd|reflexão|homilia'],
    ['testimony', 'testemunho*'],
    ['welcome', 'boas vindas|aviso*|anúncio*|comunicado*|recepção|saudaç*|introdução|abertura|visitantes'],
    ['offering', 'oferta*|dízimo*|ofertório|coleta'],
    ['specials', 'dedicação|apresentação de crianças|apresentação de criança|apresentação de bebês|apresentação de bebê|aniversário*|aniversariante*|casamento*|bodas|especial|especiais'],
    ['word', 'palavra*|ministração']
  ],
  fr: [
    ['closing', 'clôture|conclusion|bénédiction*|envoi|final|finale|fin du culte'],
    ['communion', 'sainte cène|cène|repas du seigneur|communion|fraction du pain|eucharistie'],
    ['reading', 'lecture*|verset du jour|verset à mémoriser|texte biblique'],
    ['prayer', "prière*|intercession*|supplication*|appel à l'autel|onction|prophétique*|déclaration*"],
    ['thanksgiving', 'action de grâce*|actions de grâce*|remerciement*|reconnaissance|gratitude'],
    ['word', 'ministère de la parole'],
    ['other', 'vente*|collecte de fonds|rapport*|compte rendu'],
    ['praise', 'louange*|adoration|chant|chants|chante*|chantons|cantique*|chorale*|chœur*|choeur*|musique*|musical|hymne*'],
    ['word', 'sermon*|message*|prédication*|la parole|parole de dieu|exhortation*|étude biblique|enseignement*|séminaire*|atelier*|questions réponses|questions et réponses|table ronde|leçon*|méditation*|école du dimanche|homélie'],
    ['testimony', 'témoignage*'],
    ['welcome', 'accueil|bienvenue|annonce*|salutation*|introduction|ouverture'],
    ['offering', 'offrande*|dîme*|collecte*|quête'],
    ['specials', "dédicace*|présentation d'enfant*|présentation des enfants|présentation de l'enfant|anniversaire*|mariage*|spécial*|spéciaux"],
    ['word', 'parole*']
  ],
  de: [
    ['closing', 'abschluss*|abschluß*|schluss*|schluß*|segen*|sendung|verabschiedung|ausklang|nachspiel'],
    ['communion', 'abendmahl*|mahl des herrn|brotbrechen|kommunion|eucharistie'],
    ['reading', 'lesung*|bibellesung*|schriftlesung*|psalmlesung|bibeltext|psalm|evangelium|epistel|losung|tageslosung|wochenspruch'],
    ['prayer', '*gebet|*gebete|gebets*|gebet*|fürbitte*|altarruf|salbung|prophetisch*|proklamation*'],
    ['thanksgiving', 'danksagung*|erntedank*|dankgottesdienst|zeit des dankes'],
    ['word', 'dienst am wort|verkündigung des wortes'],
    ['other', 'verkauf*|spendenaktion|bericht|berichte|flohmarkt'],
    ['praise', 'lobpreis*|anbetung*|lied|lieder|liedern|*slied|*tlied|*nlied|*delied|*blied|*dlied|*klied|*rlied|*lieder|gesang*|gesänge|choral|chor|chöre|*enchor|*erchor|*dchor|*lchor|*echor|*tchor|musik*|*musik|hymne*|vorspiel'],
    ['word', 'predigt*|botschaft*|verkündigung|das wort|wort gottes|auslegung|bibelstudium|bibelstunde|bibelarbeit|lehre|unterricht|seminar*|workshop*|fragen und antworten|fragerunde|podium*|lektion*|andacht*|impuls|input|ansprache|sonntagsschule'],
    ['testimony', 'zeugnis*|erfahrungsbericht*|lebenszeugnis*'],
    ['welcome', 'begrüßung*|begrüssung*|willkommen*|ankündigung*|ansage*|abkündigung*|bekanntmachung*|bekanntgabe*|informationen|infos|info|mitteilung*|eröffnung*|einleitung|einführung|intro'],
    ['offering', 'kollekte*|opfer|opfergabe*|dankopfer|spende|spenden|zehnte*|gabe|gaben|geldsammlung'],
    ['specials', 'kindersegnung*|kinderweihe|einsegnung*|geburtstag*|hochzeit*|trauung*|jubiläum*|besonderes'],
    ['word', 'wort*']
  ],
  it: [
    ['closing', 'chiusura|conclusione|congedo|benedizione*|benedizioni|finale|finali|commiato'],
    ['communion', 'santa cena|cena del signore|comunione|frazione del pane|eucaristia'],
    ['reading', 'lettura*|letture|versetto del giorno|testo biblico'],
    ['prayer', 'preghiera|preghiere|intercessione|intercessioni|supplica|suppliche|appello|unzione|profetic*|dichiarazion*'],
    ['thanksgiving', 'ringraziamento|ringraziamenti|rendimento di grazie|gratitudine'],
    ['word', 'ministero della parola'],
    ['other', 'vendita|vendite|raccolta fondi|rapporto|rapporti|resoconto|resoconti'],
    ['praise', 'lode|lodi|adorazione|canto|canti|cantico|cantici|inno|inni|coro|corale|musica*|musicale|brano|brani|canzone|canzoni'],
    ['word', 'sermone|messaggio|messaggi|predicazione|predica|la parola|parola di dio|esortazione|studio biblico|insegnamento|insegnamenti|seminario|laboratorio|domande e risposte|tavola rotonda|lezione|meditazione|devozionale|scuola domenicale|omelia|riflessione'],
    ['testimony', 'testimonianza|testimonianze'],
    ['welcome', 'benvenuto|benvenuti|annunci|annuncio|avvisi|avviso|comunicazioni|saluto|saluti|introduzione|apertura|accoglienza'],
    ['offering', 'offerta|offerte|decima|decime|colletta'],
    ['specials', 'dedicazione|presentazione dei bambini|presentazione bambini|presentazione del bambino|compleanno|compleanni|matrimonio|matrimoni|anniversario|anniversari|speciale|speciali'],
    ['word', 'parola']
  ],
  nl: [
    ['closing', 'afsluiting*|sluiting|slot*|zegen*|wegzending|afscheid'],
    ['communion', 'avondmaal*|breken van het brood|communie|eucharistie'],
    ['reading', 'schriftlezing*|bijbellezing*|lezing*|psalmlezing|bijbeltekst|tekstlezing|vers van de dag'],
    ['prayer', '*gebed|*gebeden|gebed*|voorbede*|smeekbede*|zalving|profetisch*|proclamatie*|bidstond|bidden'],
    ['thanksgiving', 'dankzegging*|dankdienst*|dankbaarheid|danktijd'],
    ['word', 'bediening van het woord|dienst van het woord'],
    ['other', 'verkoop*|rapport*|verslag*|inzamelingsactie'],
    ['praise', 'aanbidding*|lofprijzing*|lof|lied*|*slied|*tlied|*nlied|*mlied|*dlied|*klied|*rlied|*liederen|zang*|samenzang|zingen|koor*|muziek*|muzikaal|muzikale|hymne*|opwekking*'],
    ['word', 'preek*|prediking*|boodschap*|verkondiging*|het woord|woord van god|overdenking|meditatie|bijbelstudie|onderwijs|seminar*|workshop*|vragen en antwoorden|vragenronde|les|dagopening|toespraak|zondagsschool|spreker'],
    ['testimony', 'getuigenis*'],
    ['welcome', 'welkom*|mededeling*|aankondiging*|afkondiging*|begroeting*|inleiding|introductie|opening*'],
    ['offering', 'collecte*|offer|offergave*|offerande*|gave|gaven|tiende|tienden'],
    ['specials', 'opdragen*|kinderopdracht|verjaardag*|bruiloft*|huwelijk*|jubileum*|trouwdag*|bijzonder*'],
    ['word', 'woord*']
  ],
  pl: [
    ['closing', 'zakończeni*|błogosławieństw*|rozesłani*|pożegnani*|końcow*'],
    ['communion', 'wieczerz*|komuni*|łamani* chleba|eucharysti*'],
    ['reading', 'czytani*|werset dnia|psalm'],
    ['prayer', 'modlitw*|modlitewn*|wstawiennictw*|błagani*|namaszczeni*|prorocz*|deklaracj*|proklamacj*'],
    ['thanksgiving', 'dziękczynieni*|dziękczynn*|podziękowani*|wdzięczno*'],
    ['word', 'posług* słow*|służb* słow*|usług* słow*'],
    ['other', 'sprzedaż*|sprawozdani*|raport*|kiermasz*'],
    ['praise', 'uwielbieni*|chwał*|pieśń|pieśni*|śpiew*|hymn*|chór|chóru|chórem|chóraln*|muzyk*|muzyczn*|piosenk*|utwór|utwor*'],
    ['word', 'kazani*|przesłani*|słow* boż*|zwiastowani*|nauczani*|rozważani*|studium biblijne|studium biblii|wykład*|seminari*|warsztat*|pytania i odpowiedzi|lekcj*|homili*|szkoła niedzielna'],
    ['testimony', 'świadectw*'],
    ['welcome', 'powitani*|przywitani*|ogłoszeni*|pozdrowieni*|wprowadzeni*|wstęp|rozpoczęci*|otwarci*'],
    ['offering', 'ofiar*|dziesięcin*|kolekt*|zbiórk*|dary'],
    ['specials', 'poświęceni*|urodzin*|ślub*|rocznic*|jubileusz*|specjaln*'],
    ['word', 'słow*']
  ],
  ro: [
    ['closing', 'încheiere*|binecuvântare*|binecuvântarea|final*|închidere*|concluzi*'],
    ['communion', 'cina domnului|sfânta cină|cină|împărtășani*|cuminecar*|frângerea pâinii|euharisti*'],
    ['reading', 'citire*|citirea|lectur*|versetul zilei|text biblic'],
    ['prayer', 'rugăciun*|mijlocir*|cereri|chemare la altar|ungere*|profetic*|declarați*'],
    ['thanksgiving', 'mulțumir*|recunoștinț*'],
    ['word', 'slujirea cuvântului|lucrarea cuvântului'],
    ['other', 'vânzar*|vânzări|strângere de fonduri|raport*'],
    ['praise', 'laudă|laude|lauda|închinar*|cântar*|cântări*|cântec*|imn*|cor|corul|corală|muzic*'],
    ['word', 'predic*|mesaj*|cuvântul lui dumnezeu|cuvântul domnului|propovăduir*|îndemn*|studiu biblic|învățătur*|seminar*|atelier*|întrebări și răspunsuri|lecți*|meditați*|devoțional*|școala duminicală|omili*'],
    ['testimony', 'mărturi*'],
    ['welcome', 'bun venit|anunț*|salut*|introducer*|deschider*|întâmpinar*'],
    ['offering', 'dărnici*|colect*|jertf*|zeciuial*|zeciuieli|ofrand*|darul|daruri*'],
    ['specials', 'dedicar*|zi de naștere|ziua de naștere|zile de naștere|aniversar*|aniversăr*|nunt*|nunți|căsători*|cununi*|special*'],
    ['word', 'cuvânt*']
  ],
  ru: [
    ['closing', 'заключени*|заключительн*|завершени*|благословени*|окончани*|закрыти*'],
    ['communion', 'причасти*|вечер* господн*|хлебопреломлени*|евхаристи*'],
    ['reading', 'чтени*|стих дня'],
    ['prayer', 'молитв*|молитвенн*|ходатайств*|прошени*|призыв*|помазани*|пророческ*|провозглашени*|покаяни*'],
    ['thanksgiving', 'благодарени*|благодарственн*|благодарност*'],
    ['word', 'служени* слов*'],
    ['other', 'продаж*|сбор средств|отчет*'],
    ['praise', 'прославлени*|поклонени*|хвал*|пени*|песн*|песен|гимн*|хор|хора|хоров*|музык*|музыкальн*|псалм*'],
    ['word', 'проповед*|слово божье|слово божие|наставлени*|изучени* библии|разбор слова|учени*|семинар*|вопросы и ответы|урок*|размышлени*|воскресная школа|лекци*'],
    ['testimony', 'свидетельств*'],
    ['welcome', 'приветстви*|объявлени*|вступлени*|вступительн*|введени*|открыти*|добро пожаловать|начало'],
    ['offering', 'пожертвовани*|десятин*|приношени*|сбор'],
    ['specials', 'посвящени*|день рождения|дни рождения|именинник*|свадьб*|бракосочетани*|годовщин*|юбиле*'],
    ['word', 'слово|слова']
  ],
  ko: [
    ['closing', '축도|폐회|파송|마침|후주'],
    ['communion', '성찬'],
    ['reading', '봉독|교독|성경읽기|성경 읽기|암송|신앙고백|사도신경'],
    ['word', '말씀선포|말씀 선포|말씀증거|말씀 증거'],
    ['prayer', '기도|중보|간구|통성|주기도문'],
    ['offering', '헌금|봉헌|십일조|헌물|예물'],
    ['thanksgiving', '추수감사|감사예배|감사 예배|감사의 시간'],
    ['other', '판매|바자회|모금'],
    ['praise', '찬양|찬송|경배|성가|찬미|합창|특송|노래|입례송|송영|음악|워십|전주'],
    ['word', '설교|말씀|강해|강론|권면|성경공부|성경 공부|교육|세미나|워크숍|질의응답|교훈|묵상|주일학교|강의|메시지'],
    ['testimony', '간증'],
    ['welcome', '환영|광고|소식|인사|새가족|소개|개회|예배의 부름|예배로의 부름|알림'],
    ['specials', '헌아|유아축복|유아 축복|생일|결혼|기념일|임직|특별']
  ],
  zh: [
    ['specials', '孩童奉献|儿童奉献|婴儿奉献|婴孩奉献|幼儿奉献'],
    ['closing', '散会|结束|祝福|祝祷|差遣|殿乐'],
    ['communion', '圣餐|主餐|擘饼|掰饼'],
    ['reading', '读经|诵读|启应|宣召|金句|背经|信经'],
    ['prayer', '祷告|祈祷|代祷|代求|呼召|膏抹|宣告|认罪|主祷文'],
    ['thanksgiving', '感恩|谢恩|感谢'],
    ['word', '话语服事|话语职事'],
    ['other', '义卖|筹款|销售'],
    ['praise', '敬拜|赞美|诗歌|唱诗|诗班|圣歌|圣诗|献诗|歌唱|颂赞|音乐|合唱|序乐'],
    ['word', '讲道|证道|信息|话语|劝勉|查经|教导|讲座|研讨|工作坊|问答|座谈|课程|灵修|主日学|培灵|布道'],
    ['testimony', '见证'],
    ['welcome', '欢迎|报告|家事|通告|公告|问候|致词|介绍|开场|开幕|消息'],
    ['offering', '奉献|十一|捐献|献金'],
    ['specials', '生日|结婚|婚礼|周年|按立|特别']
  ],
  ja: [
    ['closing', '祝祷|祝禱|閉会|派遣|後奏|終了'],
    ['communion', '聖餐'],
    ['reading', '朗読|交読|拝読|暗唱|招詞|招きの言葉|招きのことば|使徒信条'],
    ['prayer', '祈り|祈祷|祈禱|とりなし|執り成し|宣言|油注ぎ'],
    ['offering', '献金|献げもの|ささげもの'],
    ['thanksgiving', '感謝'],
    ['other', '販売|バザー'],
    ['praise', '賛美|讃美|ワーシップ|聖歌|歌|合唱|音楽|奏楽|前奏|頌栄'],
    ['word', '説教|メッセージ|宣教|みことば|御言葉|奨励|学び|教え|セミナー|ワークショップ|質疑応答|パネル|レッスン|デボーション|教会学校|日曜学校|講演|講義'],
    ['testimony', '証し|証|あかし'],
    ['welcome', '歓迎|お知らせ|報告|挨拶|あいさつ|紹介|開会|新来者|ようこそ'],
    ['specials', '献児|幼児祝福|誕生日|結婚|記念日|特別']
  ],
  vi: [
    ['closing', 'kết thúc|bế mạc|chúc phước|ban phước|phước lành|tan lễ'],
    ['communion', 'tiệc thánh|bẻ bánh'],
    ['reading', 'đọc kinh thánh|đọc lời chúa|đọc thánh kinh|đối đáp|câu gốc'],
    ['prayer', 'cầu nguyện|cầu thay|khẩn nguyện|kêu gọi|xức dầu|tuyên bố|tiên tri'],
    ['thanksgiving', 'tạ ơn|cảm tạ'],
    ['other', 'bán hàng|gây quỹ|báo cáo'],
    ['praise', 'ca ngợi|thờ phượng|ngợi khen|tôn vinh|bài hát|thánh ca|ca đoàn|ban hát|hát|âm nhạc|nhạc'],
    ['word', 'giảng*|bài giảng|sứ điệp|thông điệp|lời chúa|lời của chúa|khích lệ|học kinh thánh|dạy dỗ|hội thảo|hỏi đáp|hỏi và đáp|bài học|tĩnh nguyện|trường chúa nhật'],
    ['testimony', 'làm chứng|lời chứng'],
    ['welcome', 'chào mừng|chào đón|chào thăm|thông báo|thông cáo|giới thiệu|khai mạc|khai lễ|mở đầu'],
    ['offering', 'dâng hiến|phần mười|tiền dâng|quyên góp|lạc hiến'],
    ['specials', 'dâng con|dâng trẻ|sinh nhật|đám cưới|hôn lễ|lễ cưới|hôn nhân|kỷ niệm|đặc biệt'],
    ['word', 'lời']
  ],
  id: [
    ['closing', 'penutup*|berkat|pengutusan'],
    ['communion', 'perjamuan*|komuni|pemecahan roti'],
    ['reading', 'pembacaan*|bacaan*|ayat hafalan|berbalasan|pengakuan iman'],
    ['prayer', 'doa*|berdoa|syafaat|permohonan|panggilan altar|pengurapan|nubuat*|deklarasi*|proklamasi*'],
    ['thanksgiving', 'ucapan syukur|pengucapan syukur|syukur'],
    ['word', 'pelayanan firman|pemberitaan firman'],
    ['other', 'penjualan|penggalangan dana|laporan*'],
    ['praise', 'pujian*|penyembahan|memuji|lagu*|nyanyian*|himne*|kidung*|paduan suara|koor|vokal grup|musik'],
    ['word', 'khotbah*|kotbah*|firman*|pesan*|renungan|pengajaran|pemahaman alkitab|seminar*|lokakarya|tanya jawab|pelajaran|saat teduh|sekolah minggu|nasihat'],
    ['testimony', 'kesaksian*'],
    ['welcome', 'selamat datang|pengumuman*|warta*|sambutan*|salam|pembukaan|perkenalan'],
    ['offering', 'persembahan*|perpuluhan|persepuluhan|kolekte'],
    ['specials', 'penyerahan anak|ulang tahun|pernikahan|pemberkatan nikah|hari jadi|khusus|spesial']
  ],
  tl: [
    ['closing', 'pagtatapos*|pangwakas*|panghuling*|benediksyon|bendisyon|pagpapala|basbas'],
    ['communion', 'banal na hapunan|hapunan ng panginoon|komunyon|huling hapunan'],
    ['reading', 'pagbasa*|pagbabasa*|babasahin'],
    ['prayer', 'panalangin*|pananalangin|dalangin|pamamagitan|pagsusumamo|pagpapahid'],
    ['thanksgiving', 'pasasalamat*'],
    ['word', 'pamamahayag ng salita|paghahayag ng salita'],
    ['other', 'pagtitinda|ulat'],
    ['praise', 'papuri*|pagpupuri|pagsamba|pag-awit|awit|awitin|awitan|himno*|koro|musika*|kanta*'],
    ['word', 'mensahe*|pangangaral*|salita ng diyos|ang salita|pagtuturo|pag-aaral*|tanong at sagot|aralin|debosyon*'],
    ['testimony', 'patotoo*|pagpapatotoo'],
    ['welcome', 'pagbati*|pagtanggap|maligayang pagdating|anunsyo*|patalastas*|pambungad|pagbubukas|panimula'],
    ['offering', 'handog*|kaloob*|ikapu*|koleksyon|pagkakaloob'],
    ['specials', 'pagdedika*|dedikasyon|paghahandog ng bata|kaarawan*|kasal*|anibersaryo*|espesyal*'],
    ['word', 'salita']
  ],
  sw: [
    ['closing', 'kufunga|hitimisho|baraka*|mwisho'],
    ['communion', 'meza ya bwana|chakula cha bwana|ushirika mtakatifu|kuumega mkate|ekaristi'],
    ['reading', 'usomaji*|kusoma biblia|kusoma neno'],
    ['prayer', 'maombi*|sala|sala za|dua*|maombezi|kuomba|upako|unabii|matamko'],
    ['thanksgiving', 'shukrani*|kushukuru'],
    ['word', 'huduma ya neno'],
    ['other', 'mauzo|harambee|ripoti'],
    ['praise', 'sifa*|kuabudu|kusifu|wimbo*|nyimbo*|kwaya*|muziki*|tenzi*'],
    ['word', 'mahubiri*|ujumbe*|neno la mungu|neno la bwana|neno*|mafundisho*|fundisho*|semina*|warsha*|maswali na majibu|somo|tafakari|shule ya jumapili'],
    ['testimony', 'ushuhuda*|shuhuda*'],
    ['welcome', 'karibu*|ukaribisho|makaribisho|matangazo*|tangazo*|salamu*|utangulizi|ufunguzi'],
    ['offering', 'sadaka*|matoleo*|toleo|zaka*|fungu la kumi'],
    ['specials', 'wakfu|siku ya kuzaliwa|harusi|ndoa|maadhimisho|kumbukumbu|maalum']
  ]
}

/** What a presentation or a session of announcements is called: given in any order, unlike a sermon. */
const ANNOUNCEMENTS =
  'anuncio*|aviso*|anúncio*|comunicado*|annonce*|ankündigung*|abkündigung*|ansage*|bekanntmachung*|bekanntgabe*|mitteilung*|infos|annunci|annuncio|avvisi|avviso|comunicazioni|mededeling*|aankondiging*|afkondiging*|ogłoszeni*|anunț*|объявлени*|광고|소식|알림|报告|通告|公告|家事|お知らせ|報告|thông báo|thông cáo|pengumuman*|warta*|anunsyo*|patalastas*|matangazo*|tangazo*'

/* ------------------------------------------------------------ the match */

/** Scripts whose words are found anywhere in a name, there being no space round them. */
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const wordsOf = (text: string): string[] => folded(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []

/** One entry of a list: its words, each whole or the stem of one. */
interface Entry {
  words: Array<{ text: string; opens: boolean; ends: boolean }>
  joined: boolean
}

const entry = (raw: string): Entry => {
  const parts = raw.trim().split(/[\s'’-]+/)
  return {
    joined: JOINED.test(raw),
    words: parts.map((part) => ({ text: folded(part.replace(/^\*|\*$/g, '')), opens: part.startsWith('*'), ends: part.endsWith('*') }))
  }
}

const isWord = (word: string, want: Entry['words'][number]): boolean =>
  want.opens
    ? want.ends
      ? word.includes(want.text)
      : word.endsWith(want.text)
    : want.ends
      ? word.startsWith(want.text)
      : word === want.text

/** Whether an entry's words are the name's from `at` on. */
const isAt = (entry: Entry, name: string[], at: number): boolean =>
  at + entry.words.length <= name.length && entry.words.every((want, i) => isWord(name[at + i]!, want))

type Line = { kind: SegmentKind; entries: Entry[] }
const read = new Map<string, Line[]>()
const linesOf = (language: string): Line[] => {
  let lines = read.get(language)
  if (!lines) {
    lines = (NAMES[language] ?? []).map(([kind, words]) => ({ kind, entries: words.split('|').map(entry) }))
    read.set(language, lines)
  }
  return lines
}

/**
 * What a language makes of a name: the first of its lines with a word of it,
 * and how many letters of the name it knows in all.
 */
const partIn = (language: string, name: string[]): { kind: SegmentKind; line: number; letters: number } | null => {
  let line = -1
  const told = new Set<number>()
  let joined = 0
  const lines = linesOf(language)
  for (const [n, { entries }] of lines.entries()) {
    for (const e of entries) {
      let hit = false
      if (e.joined) {
        const text = e.words.map((w) => w.text).join('')
        hit = name.some((word) => word.includes(text)) || (e.words.length > 1 && name.join('').includes(text))
        if (hit) joined = Math.max(joined, text.length)
      } else {
        for (let at = 0; at < name.length; at++) {
          if (!isAt(e, name, at)) continue
          hit = true
          for (let i = 0; i < e.words.length; i++) told.add(at + i)
        }
      }
      if (hit && line < 0) line = n
    }
  }
  if (line < 0) return null
  const telling = [...told].filter((at) => !ENGLISH_TOO.has(name[at]!))
  return { kind: lines[line]!.kind, line, letters: joined || telling.reduce((sum, at) => sum + name[at]!.length, 0) }
}

const known = new Map<string, SegmentKind | null>()
/** A name's part, worked out once: a schedule asks for each of its names on every draw. */
const once = (key: string, find: () => SegmentKind | null): SegmentKind | null => {
  const seen = known.get(key)
  if (seen !== undefined) return seen
  const kind = find()
  if (known.size > 1000) known.clear()
  known.set(key, kind)
  return kind
}

/** The part of a service a name in the app's own language describes; null in English, whose names are in types.ts. */
export const partInAppLanguage = (name: string): SegmentKind | null => {
  const language = appLanguage()
  return language in NAMES ? once(`${language}:${name}`, () => partIn(language, wordsOf(name))?.kind ?? null) : null
}

/** A word this short is a different one in the next language: "slot" closes a service in Dutch. */
const TELLING = 5
/** English words as well, which say nothing about which language a name is in: "Opening" is not a Dutch welcome. */
const ENGLISH_TOO = new Set('opening final offer info input intro solo gratitude'.split(' '))

/**
 * The part of a service a name in any other language describes, or null for
 * one no language here has. Where two languages know it, the one that knows
 * more of the name.
 */
export const partInAnyLanguage = (name: string): SegmentKind | null =>
  once(`:${name}`, () => {
    const words = wordsOf(name)
    const joined = words.some((w) => JOINED.test(w))
    let best: ReturnType<typeof partIn> = null
    for (const language of Object.keys(NAMES)) {
      const hit = partIn(language, words)
      if (!hit || (!joined && hit.letters < TELLING)) continue
      if (!best || hit.letters > best.letters || (hit.letters === best.letters && hit.line < best.line)) best = hit
    }
    return best?.kind ?? null
  })

let announced: Entry[] | null = null
/** Whether a name says it is announcements, in a language that is not English. */
export const namesAnnouncements = (name: string): boolean => {
  announced ??= ANNOUNCEMENTS.split('|').map(entry)
  const words = wordsOf(name)
  return announced.some((e) => (e.joined ? words.some((w) => w.includes(e.words[0]!.text)) : words.some((_, at) => isAt(e, words, at))))
}

/** Words that join two others in a heading: "alabanza y adoración", "찬양과 경배". */
const JOINS = new Set('y e et und en i si и va dan at na de do da du des der del di la of and'.split(' '))
const JOINED_JOINS = ['과', '와', 'の', '和', 'と', '및', '与']

let sung: Entry[] | null = null
/**
 * Whether a line is only the name of a part that is sung, as a choir's sheet
 * heads its songs: "Alabanza y adoración", "Lobpreis:", "찬양".
 */
export const headsSongs = (line: string): boolean => {
  if (line.length > 40) return false
  sung ??= Object.values(NAMES).flatMap((lines) =>
    lines.filter(([kind]) => kind === 'praise' || kind === 'thanksgiving' || kind === 'offering').flatMap(([, list]) => list.split('|').map(entry))
  )
  const words = wordsOf(line)
  if (words.every((word) => ENGLISH_TOO.has(word))) return false
  /** Whether what is left of an unspaced word is names of parts and what joins them. */
  const built = (word: string): boolean => {
    if (!word) return true
    const starts = (s: string): boolean => word.startsWith(s) && built(word.slice(s.length))
    return sung!.some((e) => e.joined && starts(e.words.map((w) => w.text).join(''))) || JOINED_JOINS.some((j) => word.length > j.length && starts(j))
  }
  const from = (at: number): boolean => {
    if (at === words.length) return true
    const word = words[at]!
    if (JOINED.test(word)) return !JOINED_JOINS.includes(word[0]!) && (built(word) || (word.length > 2 && JOINED_JOINS.includes(word.at(-1)!) && built(word.slice(0, -1)))) && from(at + 1)
    if (at > 0 && at < words.length - 1 && JOINS.has(word) && from(at + 1)) return true
    return sung!.some((e) => !e.joined && isAt(e, words, at) && from(at + e.words.length))
  }
  return words.length > 0 && from(0)
}
