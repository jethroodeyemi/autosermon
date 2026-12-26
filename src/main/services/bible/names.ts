/**
 * The books' names in other languages, as each language's common Bibles
 * print them.
 *
 * The app knows a book by its English name (books.ts) and shows it by its
 * name in the language of the translation it is read from: John 3:16 in the
 * Reina-Valera is on the screens as Juan 3:16 (shared/book-name.ts).
 *
 * One line a language, the 66 books in canonical order, separated by "|". The
 * first name of each is the one shown; the others, after "/", are other names
 * it is typed or said by. A numbered book is written with its number, and
 * spoken.ts makes the ways that number is said.
 */
import { BOOKS } from './books'

const SEEDS: Record<string, string> = {
  es: 'Génesis|Éxodo|Levítico|Números|Deuteronomio|Josué|Jueces|Rut|1 Samuel|2 Samuel|1 Reyes|2 Reyes|1 Crónicas|2 Crónicas|Esdras|Nehemías|Ester|Job|Salmos/Salmo|Proverbios/Proverbio|Eclesiastés|Cantares/Cantar de los Cantares/Cantar de Cantares|Isaías|Jeremías|Lamentaciones|Ezequiel|Daniel|Oseas|Joel|Amós|Abdías|Jonás|Miqueas|Nahúm|Habacuc|Sofonías|Hageo/Ageo|Zacarías|Malaquías|Mateo|Marcos|Lucas|Juan|Hechos/Hechos de los Apóstoles|Romanos|1 Corintios|2 Corintios|Gálatas|Efesios|Filipenses|Colosenses|1 Tesalonicenses|2 Tesalonicenses|1 Timoteo|2 Timoteo|Tito|Filemón|Hebreos|Santiago|1 Pedro|2 Pedro|1 Juan|2 Juan|3 Juan|Judas|Apocalipsis',
  pt: 'Gênesis/Génesis|Êxodo|Levítico|Números|Deuteronômio/Deuteronómio|Josué|Juízes|Rute|1 Samuel|2 Samuel|1 Reis|2 Reis|1 Crônicas/1 Crónicas|2 Crônicas/2 Crónicas|Esdras|Neemias|Ester|Jó|Salmos/Salmo|Provérbios/Provérbio|Eclesiastes|Cânticos/Cântico dos Cânticos/Cantares|Isaías|Jeremias|Lamentações|Ezequiel|Daniel|Oseias|Joel|Amós|Obadias|Jonas|Miqueias|Naum|Habacuque|Sofonias|Ageu|Zacarias|Malaquias|Mateus|Marcos|Lucas|João|Atos/Actos/Atos dos Apóstolos|Romanos|1 Coríntios|2 Coríntios|Gálatas|Efésios|Filipenses|Colossenses|1 Tessalonicenses|2 Tessalonicenses|1 Timóteo|2 Timóteo|Tito|Filemom/Filémon|Hebreus|Tiago|1 Pedro|2 Pedro|1 João|2 João|3 João|Judas|Apocalipse',
  fr: 'Genèse|Exode|Lévitique|Nombres|Deutéronome|Josué|Juges|Ruth|1 Samuel|2 Samuel|1 Rois|2 Rois|1 Chroniques|2 Chroniques|Esdras|Néhémie|Esther|Job|Psaumes/Psaume|Proverbes/Proverbe|Ecclésiaste|Cantique des Cantiques/Cantique|Ésaïe/Isaïe|Jérémie|Lamentations|Ézéchiel|Daniel|Osée|Joël|Amos|Abdias|Jonas|Michée|Nahum|Habacuc/Habakuk|Sophonie|Aggée|Zacharie|Malachie|Matthieu/Mathieu|Marc|Luc|Jean|Actes/Actes des Apôtres|Romains|1 Corinthiens|2 Corinthiens|Galates|Éphésiens|Philippiens|Colossiens|1 Thessaloniciens|2 Thessaloniciens|1 Timothée|2 Timothée|Tite|Philémon|Hébreux|Jacques|1 Pierre|2 Pierre|1 Jean|2 Jean|3 Jean|Jude|Apocalypse',
  de: '1. Mose/Genesis|2. Mose/Exodus|3. Mose/Levitikus|4. Mose/Numeri|5. Mose/Deuteronomium|Josua|Richter|Rut/Ruth|1. Samuel|2. Samuel|1. Könige|2. Könige|1. Chronik|2. Chronik|Esra|Nehemia|Ester/Esther|Hiob/Ijob|Psalmen/Psalm|Sprüche/Sprichwörter|Prediger/Kohelet|Hoheslied/Hohelied|Jesaja|Jeremia|Klagelieder|Hesekiel/Ezechiel|Daniel|Hosea|Joel|Amos|Obadja|Jona|Micha|Nahum|Habakuk|Zefanja/Zephanja|Haggai|Sacharja|Maleachi|Matthäus/Matthäusevangelium|Markus/Markusevangelium|Lukas/Lukasevangelium|Johannes/Johannesevangelium|Apostelgeschichte|Römer/Römerbrief|1. Korinther/1. Korintherbrief|2. Korinther/2. Korintherbrief|Galater/Galaterbrief|Epheser/Epheserbrief|Philipper/Philipperbrief|Kolosser/Kolosserbrief|1. Thessalonicher/1. Thessalonicherbrief|2. Thessalonicher/2. Thessalonicherbrief|1. Timotheus/1. Timotheusbrief|2. Timotheus/2. Timotheusbrief|Titus/Titusbrief|Philemon/Philemonbrief|Hebräer/Hebräerbrief|Jakobus/Jakobusbrief|1. Petrus/1. Petrusbrief|2. Petrus/2. Petrusbrief|1. Johannes/1. Johannesbrief|2. Johannes/2. Johannesbrief|3. Johannes/3. Johannesbrief|Judas/Judasbrief|Offenbarung/Offenbarung des Johannes',
  it: 'Genesi|Esodo|Levitico|Numeri|Deuteronomio|Giosuè|Giudici|Rut/Ruth|1 Samuele|2 Samuele|1 Re|2 Re|1 Cronache|2 Cronache|Esdra|Neemia|Ester|Giobbe|Salmi/Salmo|Proverbi/Proverbio|Ecclesiaste/Qoelet|Cantico dei Cantici/Cantico|Isaia|Geremia|Lamentazioni|Ezechiele|Daniele|Osea|Gioele|Amos|Abdia|Giona|Michea|Naum/Nahum|Abacuc/Habacuc|Sofonia|Aggeo|Zaccaria|Malachia|Matteo|Marco|Luca|Giovanni|Atti/Atti degli Apostoli|Romani|1 Corinzi|2 Corinzi|Galati|Efesini|Filippesi|Colossesi|1 Tessalonicesi|2 Tessalonicesi|1 Timoteo|2 Timoteo|Tito|Filemone|Ebrei|Giacomo|1 Pietro|2 Pietro|1 Giovanni|2 Giovanni|3 Giovanni|Giuda|Apocalisse',
  nl: 'Genesis|Exodus|Leviticus|Numeri|Deuteronomium|Jozua|Richteren/Rechters|Ruth|1 Samuël|2 Samuël|1 Koningen|2 Koningen|1 Kronieken|2 Kronieken|Ezra|Nehemia|Esther/Ester|Job|Psalmen/Psalm|Spreuken|Prediker|Hooglied|Jesaja|Jeremia|Klaagliederen|Ezechiël|Daniël|Hosea|Joël|Amos|Obadja|Jona|Micha|Nahum|Habakuk|Zefanja/Sefanja|Haggaï|Zacharia|Maleachi|Mattheüs/Matteüs|Markus/Marcus|Lukas/Lucas|Johannes|Handelingen|Romeinen|1 Korinthe/1 Korintiërs/1 Korinthiërs|2 Korinthe/2 Korintiërs/2 Korinthiërs|Galaten|Efeze/Efeziërs|Filippenzen|Kolossenzen|1 Thessalonicenzen/1 Tessalonicenzen|2 Thessalonicenzen/2 Tessalonicenzen|1 Timotheüs/1 Timoteüs|2 Timotheüs/2 Timoteüs|Titus|Filemon|Hebreeën|Jakobus|1 Petrus|2 Petrus|1 Johannes|2 Johannes|3 Johannes|Judas|Openbaring/Openbaringen',
  id: 'Kejadian|Keluaran|Imamat|Bilangan|Ulangan|Yosua|Hakim-hakim|Rut|1 Samuel|2 Samuel|1 Raja-raja|2 Raja-raja|1 Tawarikh|2 Tawarikh|Ezra|Nehemia|Ester|Ayub|Mazmur|Amsal|Pengkhotbah|Kidung Agung|Yesaya|Yeremia|Ratapan|Yehezkiel|Daniel|Hosea|Yoel|Amos|Obaja|Yunus|Mikha|Nahum|Habakuk|Zefanya|Hagai|Zakharia|Maleakhi|Matius|Markus|Lukas|Yohanes|Kisah Para Rasul/Kisah Rasul|Roma|1 Korintus|2 Korintus|Galatia|Efesus|Filipi|Kolose|1 Tesalonika|2 Tesalonika|1 Timotius|2 Timotius|Titus|Filemon|Ibrani|Yakobus|1 Petrus|2 Petrus|1 Yohanes|2 Yohanes|3 Yohanes|Yudas|Wahyu',
  ro: 'Geneza/Facerea|Exodul/Exod|Leviticul/Levitic|Numeri|Deuteronomul/Deuteronom|Iosua|Judecătorii/Judecători|Rut|1 Samuel|2 Samuel|1 Împărați|2 Împărați|1 Cronici|2 Cronici|Ezra|Neemia|Estera|Iov|Psalmii/Psalmul/Psalmi|Proverbele/Proverbe|Eclesiastul/Eclesiast|Cântarea Cântărilor|Isaia|Ieremia|Plângerile lui Ieremia/Plângerile/Plângeri|Ezechiel|Daniel|Osea|Ioel|Amos|Obadia|Iona|Mica|Naum|Habacuc|Țefania|Hagai|Zaharia|Maleahi|Matei|Marcu|Luca|Ioan|Faptele Apostolilor/Fapte/Faptele|Romani|1 Corinteni|2 Corinteni|Galateni|Efeseni|Filipeni|Coloseni|1 Tesaloniceni|2 Tesaloniceni|1 Timotei|2 Timotei|Tit|Filimon|Evrei|Iacov|1 Petru|2 Petru|1 Ioan|2 Ioan|3 Ioan|Iuda|Apocalipsa',
  pl: 'Rodzaju/1 Mojżeszowa|Wyjścia/2 Mojżeszowa|Kapłańska/3 Mojżeszowa|Liczb/4 Mojżeszowa|Powtórzonego Prawa/5 Mojżeszowa|Jozuego|Sędziów|Rut|1 Samuela|2 Samuela|1 Królewska/1 Królów|2 Królewska/2 Królów|1 Kronik|2 Kronik|Ezdrasza|Nehemiasza|Estery|Hioba/Joba|Psalmów/Psalm/Psalmy|Przysłów/Przypowieści|Kaznodziei/Koheleta|Pieśń nad Pieśniami|Izajasza|Jeremiasza|Lamentacje/Treny|Ezechiela|Daniela|Ozeasza|Joela|Amosa|Abdiasza|Jonasza|Micheasza|Nahuma|Habakuka|Sofoniasza|Aggeusza|Zachariasza|Malachiasza|Mateusza|Marka|Łukasza|Jana|Dzieje Apostolskie/Dzieje|Rzymian|1 Koryntian|2 Koryntian|Galacjan/Galatów|Efezjan|Filipian|Kolosan|1 Tesaloniczan|2 Tesaloniczan|1 Tymoteusza|2 Tymoteusza|Tytusa|Filemona|Hebrajczyków|Jakuba|1 Piotra|2 Piotra|1 Jana|2 Jana|3 Jana|Judy|Objawienie/Apokalipsa',
  ru: 'Бытие|Исход|Левит|Числа|Второзаконие|Иисус Навин/Иисуса Навина|Судьи/Судей|Руфь|1 Царств|2 Царств|3 Царств|4 Царств|1 Паралипоменон|2 Паралипоменон|Ездра/Ездры|Неемия/Неемии|Есфирь|Иов/Иова|Псалтирь/Псалом/Псалмы|Притчи/Притчей|Екклесиаст/Екклесиаста|Песнь Песней|Исаия/Исаии|Иеремия/Иеремии|Плач Иеремии|Иезекииль/Иезекииля|Даниил/Даниила|Осия/Осии|Иоиль/Иоиля|Амос/Амоса|Авдий/Авдия|Иона/Ионы|Михей/Михея|Наум/Наума|Аввакум/Аввакума|Софония/Софонии|Аггей/Аггея|Захария/Захарии|Малахия/Малахии|От Матфея/Матфея/Матфей|От Марка/Марка/Марк|От Луки/Луки/Лука|От Иоанна/Иоанна/Иоанн|Деяния/Деяния Апостолов|Римлянам/К Римлянам|1 Коринфянам|2 Коринфянам|Галатам/К Галатам|Ефесянам/К Ефесянам|Филиппийцам/К Филиппийцам|Колоссянам/К Колоссянам|1 Фессалоникийцам|2 Фессалоникийцам|1 Тимофею|2 Тимофею|Титу/К Титу|Филимону/К Филимону|Евреям/К Евреям|Иакова|1 Петра|2 Петра|1 Иоанна|2 Иоанна|3 Иоанна|Иуды|Откровение/Откровение Иоанна',
  vi: 'Sáng Thế Ký|Xuất Ê-díp-tô Ký/Xuất Hành|Lê-vi Ký|Dân Số Ký|Phục Truyền Luật Lệ Ký/Phục Truyền|Giô-suê|Các Quan Xét|Ru-tơ|1 Sa-mu-ên|2 Sa-mu-ên|1 Các Vua|2 Các Vua|1 Sử Ký|2 Sử Ký|Ê-xơ-ra|Nê-hê-mi|Ê-xơ-tê|Gióp|Thi Thiên|Châm Ngôn|Truyền Đạo|Nhã Ca|Ê-sai|Giê-rê-mi|Ca Thương|Ê-xê-chi-ên|Đa-ni-ên|Ô-sê|Giô-ên|A-mốt|Áp-đia|Giô-na|Mi-chê|Na-hum|Ha-ba-cúc|Sô-phô-ni|A-ghê|Xa-cha-ri|Ma-la-chi|Ma-thi-ơ|Mác|Lu-ca|Giăng|Công Vụ Các Sứ Đồ/Công Vụ|Rô-ma|1 Cô-rinh-tô|2 Cô-rinh-tô|Ga-la-ti|Ê-phê-sô|Phi-líp|Cô-lô-se|1 Tê-sa-lô-ni-ca|2 Tê-sa-lô-ni-ca|1 Ti-mô-thê|2 Ti-mô-thê|Tít|Phi-lê-môn|Hê-bơ-rơ|Gia-cơ|1 Phi-e-rơ|2 Phi-e-rơ|1 Giăng|2 Giăng|3 Giăng|Giu-đe|Khải Huyền',
  tl: 'Genesis|Exodo|Levitico|Mga Bilang|Deuteronomio|Josue|Mga Hukom|Ruth|1 Samuel|2 Samuel|1 Mga Hari|2 Mga Hari|1 Mga Cronica|2 Mga Cronica|Ezra|Nehemias|Esther|Job|Mga Awit/Awit|Mga Kawikaan/Kawikaan|Mangangaral/Eclesiastes|Awit ng mga Awit|Isaias|Jeremias|Mga Panaghoy/Panaghoy|Ezekiel|Daniel|Hosea|Joel|Amos|Obadias|Jonas|Mikas|Nahum|Habakuk|Zefanias|Hagai|Zacarias|Malakias|Mateo|Marcos|Lucas|Juan|Mga Gawa/Gawa|Mga Taga-Roma/Roma|1 Mga Taga-Corinto/1 Corinto|2 Mga Taga-Corinto/2 Corinto|Mga Taga-Galacia/Galacia|Mga Taga-Efeso/Efeso|Mga Taga-Filipos/Filipos|Mga Taga-Colosas/Colosas|1 Mga Taga-Tesalonica/1 Tesalonica|2 Mga Taga-Tesalonica/2 Tesalonica|1 Timoteo|2 Timoteo|Tito|Filemon|Mga Hebreo/Hebreo|Santiago|1 Pedro|2 Pedro|1 Juan|2 Juan|3 Juan|Judas|Pahayag',
  sw: 'Mwanzo|Kutoka|Mambo ya Walawi/Walawi|Hesabu|Kumbukumbu la Torati/Kumbukumbu|Yoshua|Waamuzi|Ruthu|1 Samweli|2 Samweli|1 Wafalme|2 Wafalme|1 Mambo ya Nyakati/1 Nyakati|2 Mambo ya Nyakati/2 Nyakati|Ezra|Nehemia|Esta|Ayubu|Zaburi|Mithali|Mhubiri|Wimbo Ulio Bora|Isaya|Yeremia|Maombolezo|Ezekieli|Danieli|Hosea|Yoeli|Amosi|Obadia|Yona|Mika|Nahumu|Habakuki|Sefania|Hagai|Zekaria|Malaki|Mathayo|Marko|Luka|Yohana|Matendo/Matendo ya Mitume|Warumi|1 Wakorintho|2 Wakorintho|Wagalatia|Waefeso|Wafilipi|Wakolosai|1 Wathesalonike|2 Wathesalonike|1 Timotheo|2 Timotheo|Tito|Filemoni|Waebrania|Yakobo|1 Petro|2 Petro|1 Yohana|2 Yohana|3 Yohana|Yuda|Ufunuo/Ufunuo wa Yohana',
  ko: '창세기|출애굽기|레위기|민수기|신명기|여호수아|사사기|룻기|사무엘상|사무엘하|열왕기상|열왕기하|역대상|역대하|에스라|느헤미야|에스더|욥기|시편|잠언|전도서|아가|이사야|예레미야|예레미야애가|에스겔|다니엘|호세아|요엘|아모스|오바댜|요나|미가|나훔|하박국|스바냐|학개|스가랴|말라기|마태복음|마가복음|누가복음|요한복음|사도행전|로마서|고린도전서|고린도후서|갈라디아서|에베소서|빌립보서|골로새서|데살로니가전서|데살로니가후서|디모데전서|디모데후서|디도서|빌레몬서|히브리서|야고보서|베드로전서|베드로후서|요한일서/요한1서|요한이서/요한2서|요한삼서/요한3서|유다서|요한계시록/계시록',
  zh: '创世记|出埃及记|利未记|民数记|申命记|约书亚记|士师记|路得记|撒母耳记上|撒母耳记下|列王纪上/列王记上|列王纪下/列王记下|历代志上|历代志下|以斯拉记|尼希米记|以斯帖记|约伯记|诗篇|箴言|传道书|雅歌|以赛亚书|耶利米书|耶利米哀歌|以西结书|但以理书|何西阿书|约珥书|阿摩司书|俄巴底亚书|约拿书|弥迦书|那鸿书|哈巴谷书|西番雅书|哈该书|撒迦利亚书|玛拉基书|马太福音|马可福音|路加福音|约翰福音|使徒行传|罗马书|哥林多前书|哥林多后书|加拉太书|以弗所书|腓立比书|歌罗西书|帖撒罗尼迦前书|帖撒罗尼迦后书|提摩太前书|提摩太后书|提多书|腓利门书|希伯来书|雅各书|彼得前书|彼得后书|约翰一书|约翰二书|约翰三书|犹大书|启示录',
  'zh-hant': '創世記|出埃及記|利未記|民數記|申命記|約書亞記|士師記|路得記|撒母耳記上|撒母耳記下|列王紀上|列王紀下|歷代志上|歷代志下|以斯拉記|尼希米記|以斯帖記|約伯記|詩篇|箴言|傳道書|雅歌|以賽亞書|耶利米書|耶利米哀歌|以西結書|但以理書|何西阿書|約珥書|阿摩司書|俄巴底亞書|約拿書|彌迦書|那鴻書|哈巴谷書|西番雅書|哈該書|撒迦利亞書|瑪拉基書|馬太福音|馬可福音|路加福音|約翰福音|使徒行傳|羅馬書|哥林多前書|哥林多後書|加拉太書|以弗所書|腓立比書|歌羅西書|帖撒羅尼迦前書|帖撒羅尼迦後書|提摩太前書|提摩太後書|提多書|腓利門書|希伯來書|雅各書|彼得前書|彼得後書|約翰一書|約翰二書|約翰三書|猶大書|啟示錄',
  ja: '創世記|出エジプト記|レビ記|民数記|申命記|ヨシュア記|士師記|ルツ記|サムエル記第一/サムエル記上/第一サムエル記|サムエル記第二/サムエル記下/第二サムエル記|列王記第一/列王記上/列王紀上|列王記第二/列王記下/列王紀下|歴代誌第一/歴代誌上/歴代志上|歴代誌第二/歴代誌下/歴代志下|エズラ記|ネヘミヤ記|エステル記|ヨブ記|詩篇/詩編|箴言|伝道者の書/コヘレトの言葉/伝道の書|雅歌|イザヤ書|エレミヤ書|哀歌|エゼキエル書|ダニエル書|ホセア書|ヨエル書|アモス書|オバデヤ書|ヨナ書|ミカ書|ナホム書|ハバクク書|ゼパニヤ書/ゼファニヤ書|ハガイ書|ゼカリヤ書|マラキ書|マタイの福音書/マタイによる福音書/マタイ|マルコの福音書/マルコによる福音書/マルコ|ルカの福音書/ルカによる福音書/ルカ|ヨハネの福音書/ヨハネによる福音書/ヨハネ|使徒の働き/使徒言行録/使徒行伝|ローマ人への手紙/ローマの信徒への手紙/ローマ|コリント人への手紙第一/コリントの信徒への手紙一/第一コリント|コリント人への手紙第二/コリントの信徒への手紙二/第二コリント|ガラテヤ人への手紙/ガラテヤの信徒への手紙/ガラテヤ|エペソ人への手紙/エフェソの信徒への手紙/エペソ|ピリピ人への手紙/フィリピの信徒への手紙/ピリピ|コロサイ人への手紙/コロサイの信徒への手紙/コロサイ|テサロニケ人への手紙第一/テサロニケの信徒への手紙一/第一テサロニケ|テサロニケ人への手紙第二/テサロニケの信徒への手紙二/第二テサロニケ|テモテへの手紙第一/テモテへの手紙一/第一テモテ|テモテへの手紙第二/テモテへの手紙二/第二テモテ|テトスへの手紙/テトス|ピレモンへの手紙/フィレモンへの手紙|ヘブル人への手紙/ヘブライ人への手紙/ヘブル|ヤコブの手紙/ヤコブ|ペテロの手紙第一/ペトロの手紙一/第一ペテロ|ペテロの手紙第二/ペトロの手紙二/第二ペテロ|ヨハネの手紙第一/ヨハネの手紙一/第一ヨハネ|ヨハネの手紙第二/ヨハネの手紙二/第二ヨハネ|ヨハネの手紙第三/ヨハネの手紙三/第三ヨハネ|ユダの手紙/ユダ|ヨハネの黙示録/黙示録'
}

/**
 * Other names a book is said and written by: the full title, the endings a
 * name takes in a sentence ("w Psalmie 23", "в Псалме 22"), the short form a
 * preacher uses ("ローマ書", "Jan 3,16") and the names other churches have for
 * it. Without the full title "Lamentaciones de Jeremías 3:22" is Jeremiah 3.
 *
 * By the book's place in the canon. A name with "+" after it is a person's as
 * well, and is the book only with a chapter after it: 约翰三章, not 约翰三次.
 */
const ALSO: Record<string, Record<number, string>> = {
  // The plural's "s" is not always heard: "Romano capítulo ocho", and in French never, "Acte trois".
  es: {
    22: 'Cantares de Salomón/Cantar de Salomón',
    25: 'Lamentaciones de Jeremías',
    44: 'Hecho+',
    45: 'Romano+',
    46: '1 Corintio',
    47: '2 Corintio',
    48: 'Gálata',
    49: 'Efesio',
    50: 'Filipense',
    51: 'Colosense',
    52: '1 Tesalonicense',
    53: '2 Tesalonicense',
    58: 'Hebreo+',
    66: 'Apocalipsis de Juan/Apocalipsis de San Juan'
  },
  pt: {
    22: 'Cântico de Salomão/Cantares de Salomão/Cântico',
    25: 'Lamentações de Jeremias',
    35: 'Habacuc',
    44: 'Ato+',
    45: 'Romano+',
    46: '1 Coríntio',
    47: '2 Coríntio',
    48: 'Gálata',
    49: 'Efésio',
    50: 'Filipense',
    51: 'Colossense',
    52: '1 Tessalonicense',
    53: '2 Tessalonicense',
    58: 'Hebreu+',
    66: 'Apocalipse de João/Apocalipse de São João'
  },
  fr: {
    4: 'Nombre+',
    7: 'Juge+',
    11: '1 Roi',
    12: '2 Roi',
    13: '1 Chronique',
    14: '2 Chronique',
    21: 'Ecclésiastes/Qohélet/Qohéleth',
    22: 'Cantique de Salomon',
    25: 'Lamentations de Jérémie',
    44: 'Acte',
    45: 'Romain+',
    46: '1 Corinthien',
    47: '2 Corinthien',
    48: 'Galate',
    49: 'Éphésien',
    50: 'Philippien',
    51: 'Colossien',
    52: '1 Thessalonicien',
    53: '2 Thessalonicien',
    58: 'Hébreu+',
    66: 'Apocalypse de Jean/Apocalypse de saint Jean'
  },
  de: {
    20: 'Sprüche Salomos/Sprüche Salomo',
    21: 'Prediger Salomo/Prediger Salomos',
    22: 'Hohelied Salomos/Hohes Lied',
    25: 'Klagelieder Jeremias/Klagelieder des Jeremia',
    38: 'Secharja',
    66: 'Offenbarung Johannes/Johannesoffenbarung'
  },
  it: {
    21: 'Qohelet',
    22: 'Cantico di Salomone',
    25: 'Lamentazioni di Geremia',
    66: 'Apocalisse di Giovanni/Apocalisse di san Giovanni'
  },
  nl: {
    20: 'Spreuken van Salomo',
    22: 'Hooglied van Salomo',
    25: 'Klaagliederen van Jeremia',
    40: 'Mattheüsevangelie/Matteüsevangelie',
    41: 'Markusevangelie/Marcusevangelie',
    42: 'Lukasevangelie/Lucasevangelie',
    43: 'Johannesevangelie',
    44: 'Handelingen van de Apostelen/Handelingen der Apostelen',
    45: 'Romeinenbrief',
    46: '1 Korinthebrief/1 Korintebrief',
    47: '2 Korinthebrief/2 Korintebrief',
    48: 'Galatenbrief',
    49: 'Efezebrief',
    50: 'Filippenzenbrief',
    51: 'Kolossenzenbrief',
    52: '1 Thessalonicenzenbrief',
    53: '2 Thessalonicenzenbrief',
    54: '1 Timotheüsbrief/1 Timoteüsbrief',
    55: '2 Timotheüsbrief/2 Timoteüsbrief',
    56: 'Titusbrief',
    58: 'Hebreeënbrief',
    59: 'Jakobusbrief',
    60: '1 Petrusbrief',
    61: '2 Petrusbrief',
    62: '1 Johannesbrief',
    63: '2 Johannesbrief',
    64: '3 Johannesbrief',
    65: 'Judasbrief',
    66: 'Openbaring van Johannes'
  },
  id: {
    19: 'Mazmur Daud',
    20: 'Amsal Salomo',
    21: 'Pengkotbah',
    22: 'Kidung',
    25: 'Ratapan Yeremia',
    66: 'Wahyu Yohanes/Wahyu kepada Yohanes'
  },
  ro: {
    1: 'Genezei/Facerii',
    2: 'Exodului/Ieșirea/Ieșire',
    3: 'Leviticului',
    5: 'Deuteronomului',
    7: 'Judecătorilor',
    11: '1 Împăraților',
    12: '2 Împăraților',
    13: '1 Cronicilor',
    14: '2 Cronicilor',
    19: 'Psalmului/Psalm/Psalmilor',
    20: 'Proverbele lui Solomon/Pildele lui Solomon/Pildele/Pilde',
    21: 'Ecleziastul/Ecleziast',
    22: 'Cântarea lui Solomon',
    44: 'Faptelor Apostolilor',
    66: 'Apocalipsa lui Ioan/Apocalipsei'
  },
  pl: {
    1: 'Genesis',
    6: 'Jozue',
    9: '1 Samuel',
    10: '2 Samuel',
    15: 'Ezdrasz',
    16: 'Nehemiasz',
    17: 'Estera',
    18: 'Hiob/Job',
    19: 'Psalmu/Psalmie/Psalmem/Psalmach',
    20: 'Przysłowia/Przysłowiach/Przypowieściach/Przypowieści Salomona/Przypowieściach Salomona',
    21: 'Kaznodzieja/Kohelet',
    22: 'Pieśni nad Pieśniami',
    23: 'Izajasz',
    24: 'Jeremiasz',
    25: 'Lamentacje Jeremiasza/Lamentacjach Jeremiasza/Lamentacjach/Lamentacji/Treny Jeremiasza/Trenach/Trenów',
    26: 'Ezechiel',
    27: 'Daniel',
    28: 'Ozeasz',
    29: 'Joel',
    30: 'Amos',
    31: 'Abdiasz',
    32: 'Jonasz',
    33: 'Micheasz',
    34: 'Nahum',
    35: 'Habakuk',
    36: 'Sofoniasz',
    37: 'Aggeusz',
    38: 'Zachariasz',
    39: 'Malachiasz',
    40: 'Mateusz',
    41: 'Marek',
    42: 'Łukasz',
    43: 'Jan',
    44: 'Dziejach Apostolskich/Dziejów Apostolskich/Dziejach',
    54: '1 Tymoteusz',
    55: '2 Tymoteusz',
    56: 'Tytus',
    57: 'Filemon',
    59: 'Jakub',
    60: '1 Piotr',
    61: '2 Piotr',
    62: '1 Jan',
    63: '2 Jan',
    64: '3 Jan',
    65: 'Juda',
    66: 'Objawieniu/Objawienia/Objawienie Jana/Objawieniu Jana/Objawienia Jana/Objawienie świętego Jana/Objawieniu świętego Jana/Objawienia świętego Jana/Apokalipsie/Apokalipsy/Apokalipsa Jana/Apokalipsa świętego Jana/Apokalipsie świętego Jana/Apokalipsy świętego Jana'
  },
  ru: {
    1: 'Бытия/Бытии',
    2: 'Исхода/Исходе',
    3: 'Левита/Левите',
    4: 'Чисел/Числах',
    5: 'Второзакония/Второзаконии',
    6: 'Навина/Навин',
    7: 'Судьях',
    8: 'Руфи',
    17: 'Есфири/Эсфирь/Эсфири',
    19: 'Псалма/Псалме/Псалму/Псалмов/Псалмах/Псалтири/Псалтырь/Псалтыри',
    20: 'Притчах/Притчи Соломона/Притчах Соломона/Притчей Соломона',
    21: 'Экклезиаст/Экклезиаста/Экклесиаст/Экклесиаста/Екклезиаст/Екклезиаста',
    22: 'Песни Песней/Песня Песней/Песнь Песней Соломона',
    25: 'Плача Иеремии/Плаче Иеремии/Плач',
    40: 'От Матвея/Матвея/Матвей',
    44: 'Деяний/Деяниях/Деяния Святых Апостолов/Деяниях Святых Апостолов/Деяний Святых Апостолов/Деяниях Апостолов/Деяний Апостолов',
    50: 'Филипийцам/К Филипийцам',
    51: 'Колосянам/К Колосянам',
    52: '1 Фесалоникийцам',
    53: '2 Фесалоникийцам',
    59: 'Иаков/Иакову',
    65: 'Иуда',
    66: 'Откровения/Откровении/Откровения Иоанна/Откровении Иоанна/Откровение Иоанна Богослова/Откровения Иоанна Богослова/Откровении Иоанна Богослова/Откровение святого Иоанна Богослова/Откровения святого Иоанна Богослова/Откровении святого Иоанна Богослова/Апокалипсис/Апокалипсиса/Апокалипсисе'
  },
  vi: {
    1: 'Sáng Thế',
    2: 'Xuất Ê-díp-tô/Xuất Ai Cập',
    19: 'Thánh Vịnh',
    20: 'Cách Ngôn',
    22: 'Diễm Ca',
    40: 'Mát-thêu',
    41: 'Mác-cô',
    43: 'Gio-an',
    44: 'Công Vụ Sứ Đồ/Công Vụ Tông Đồ',
    50: 'Phi-líp-pi',
    59: 'Da-cơ+',
    60: '1 Phê-rô',
    61: '2 Phê-rô',
    62: '1 Gio-an',
    63: '2 Gio-an',
    64: '3 Gio-an',
    65: 'Giu-đa',
    66: 'Khải Huyền của Giăng'
  },
  tl: {
    19: 'Salmo/Mga Salmo',
    21: 'Ecclesiastes',
    22: 'Awit ni Solomon/Awit ni Salomon',
    25: 'Panaghoy ni Jeremias/Mga Panaghoy ni Jeremias',
    44: 'Mga Gawa ng mga Apostol/Gawa ng mga Apostol',
    45: 'Taga-Roma/Mga Romano/Romano',
    46: '1 Taga-Corinto/1 Mga Corinto/1 Korinto/1 Taga-Korinto',
    47: '2 Taga-Corinto/2 Mga Corinto/2 Korinto/2 Taga-Korinto',
    48: 'Taga-Galacia',
    49: 'Taga-Efeso',
    50: 'Taga-Filipos',
    51: 'Taga-Colosas',
    52: '1 Taga-Tesalonica',
    53: '2 Taga-Tesalonica',
    65: 'Hudas',
    66: 'Pahayag kay Juan/Pahayag ni Juan/Apocalipsis/Rebelasyon'
  },
  sw: {
    20: 'Methali',
    22: 'Wimbo wa Sulemani',
    25: 'Maombolezo ya Yeremia'
  },
  ko: {
    // 열왕기 as it is said, and heard.
    11: '열한기상',
    12: '열한기하',
    13: '역대기상',
    14: '역대기하',
    22: '아가서',
    23: '이사야서',
    24: '예레미야서',
    25: '애가/예레미야의 애가',
    26: '에스겔서',
    27: '다니엘서',
    28: '호세아서',
    29: '요엘서',
    30: '아모스서',
    31: '오바댜서',
    32: '요나서',
    33: '미가서',
    34: '나훔서',
    35: '하박국서',
    36: '스바냐서',
    37: '학개서',
    38: '스가랴서',
    39: '말라기서',
    40: '마태+',
    41: '마가+',
    43: '요한+'
  },
  zh: {
    6: '约书亚+',
    8: '路得+',
    9: '撒母耳上/撒上+',
    10: '撒母耳下/撒下+',
    11: '列王上/王上+',
    12: '列王下/王下+',
    13: '历代上/代上+',
    14: '历代下/代下+',
    15: '以斯拉+',
    16: '尼希米+',
    17: '以斯帖+',
    18: '约伯+',
    19: '圣咏集/圣咏',
    20: '箴言书',
    23: '以赛亚+',
    24: '耶利米+',
    25: '哀歌',
    26: '以西结+',
    27: '但以理+',
    28: '何西阿+',
    29: '约珥+',
    30: '阿摩司+',
    31: '俄巴底亚+',
    32: '约拿+',
    33: '弥迦+',
    34: '那鸿+',
    35: '哈巴谷+',
    36: '西番雅+',
    37: '哈该+',
    38: '撒迦利亚+',
    39: '玛拉基+',
    40: '马太+/玛窦福音',
    41: '马可+/马尔谷福音',
    42: '路加+',
    43: '约翰+/若望福音',
    44: '宗徒大事录',
    45: '罗马+/罗马人书',
    46: '格林多前书/林前+',
    47: '格林多后书/林后+',
    48: '加拉太+/迦拉达书',
    49: '以弗所+/厄弗所书',
    50: '腓立比+/斐理伯书',
    51: '歌罗西+/哥罗森书',
    52: '帖前+',
    53: '帖后+',
    55: '提后+',
    56: '提多+',
    58: '希伯来+',
    59: '雅各+',
    60: '彼前+',
    61: '彼后+',
    62: '约翰壹书/约翰1书',
    63: '约翰贰书/约翰2书',
    64: '约翰叁书/约翰3书',
    66: '约翰启示录/若望默示录'
  },
  'zh-hant': {
    6: '約書亞+',
    8: '路得+',
    9: '撒母耳上/撒上+',
    10: '撒母耳下/撒下+',
    11: '列王上/王上+',
    12: '列王下/王下+',
    13: '歷代上/代上+',
    14: '歷代下/代下+',
    15: '以斯拉+',
    16: '尼希米+',
    17: '以斯帖+',
    18: '約伯+',
    19: '聖詠集/聖詠',
    20: '箴言書',
    23: '以賽亞+',
    24: '耶利米+',
    25: '哀歌',
    26: '以西結+',
    27: '但以理+',
    28: '何西阿+',
    29: '約珥+',
    30: '阿摩司+',
    31: '俄巴底亞+',
    32: '約拿+',
    33: '彌迦+',
    34: '那鴻+',
    35: '哈巴谷+',
    36: '西番雅+',
    37: '哈該+',
    38: '撒迦利亞+',
    39: '瑪拉基+',
    40: '馬太+/瑪竇福音',
    41: '馬可+/馬爾谷福音',
    42: '路加+',
    43: '約翰+/若望福音',
    44: '宗徒大事錄',
    45: '羅馬+/羅馬人書',
    46: '格林多前書/林前+',
    47: '格林多後書/林後+',
    48: '加拉太+/迦拉達書',
    49: '以弗所+/厄弗所書',
    50: '腓立比+/斐理伯書',
    51: '歌羅西+/哥羅森書',
    52: '帖前+',
    53: '帖後+',
    55: '提後+',
    56: '提多+',
    58: '希伯來+',
    59: '雅各+',
    60: '彼前+',
    61: '彼後+',
    62: '約翰壹書/約翰1書',
    63: '約翰貳書/約翰2書',
    64: '約翰參書/約翰3書',
    66: '約翰啟示錄/啓示錄/若望默示錄'
  },
  ja: {
    9: '第一サムエル',
    10: '第二サムエル',
    11: '第一列王',
    12: '第二列王',
    13: '第一歴代誌/第一歴代志',
    14: '第二歴代誌/第二歴代志',
    20: '箴言書',
    21: 'コヘレト',
    25: 'エレミヤ哀歌/エレミヤの哀歌',
    40: 'マタイ福音書/マタイ伝',
    41: 'マルコ福音書/マルコ伝',
    42: 'ルカ福音書/ルカ伝',
    43: 'ヨハネ福音書/ヨハネ伝',
    45: 'ローマ書/ロマ書/ローマ人への書',
    46: 'コリント人への第一の手紙/コリント人への手紙一/コリント第一/コリント第一の手紙/コリント前書',
    47: 'コリント人への第二の手紙/コリント人への手紙二/コリント第二/コリント第二の手紙/コリント後書',
    48: 'ガラテヤ書',
    49: 'エペソ書/エフェソ書/エフェソ人への手紙/エフェソ',
    50: 'ピリピ書/フィリピ書/フィリピ人への手紙/フィリピ',
    51: 'コロサイ書',
    52: 'テサロニケ人への第一の手紙/テサロニケ人への手紙一/テサロニケ第一/テサロニケ前書',
    53: 'テサロニケ人への第二の手紙/テサロニケ人への手紙二/テサロニケ第二/テサロニケ後書',
    54: 'テモテへの第一の手紙/テモテ第一/テモテ前書',
    55: 'テモテへの第二の手紙/テモテ第二/テモテ後書',
    56: 'テトス書',
    57: 'ピレモン書/フィレモン書/ピレモン/フィレモン',
    58: 'ヘブル書/ヘブライ書/ヘブライ',
    59: 'ヤコブ書',
    60: 'ペテロの第一の手紙/ペテロの手紙一/ペトロの第一の手紙/ペテロ第一/第一ペトロ/ペテロ前書',
    61: 'ペテロの第二の手紙/ペテロの手紙二/ペトロの第二の手紙/ペテロ第二/第二ペトロ/ペテロ後書',
    62: 'ヨハネの第一の手紙/ヨハネ第一/ヨハネ第一の手紙/ヨハネ一書',
    63: 'ヨハネの第二の手紙/ヨハネ第二/ヨハネ第二の手紙/ヨハネ二書',
    64: 'ヨハネの第三の手紙/ヨハネ第三/ヨハネ第三の手紙/ヨハネ三書',
    65: 'ユダ書',
    66: 'ヨハネ黙示録'
  }
}

/**
 * How each language shortens the books, as its Bibles print them and people
 * type them: "Jn 3:16", "Joh 3,16", "Ин 3:16", "요 3:16", "约3:16". Written
 * and typed only (`written` in spoken.ts): said aloud, they are other words.
 * In canonical order; the start of a name is known without being listed.
 */
const SHORT: Record<string, string> = {
  es: 'Gn|Ex|Lv|Nm|Dt|Jos|Jue|Rt|1 S/1 Sm|2 S/2 Sm|1 R|2 R|1 Cr|2 Cr|Esd|Ne|Est|Jb|Sal/Sl|Pr/Prv|Ec/Ecl|Cnt/Ct|Is|Jr/Jer|Lm/Lam|Ez|Dn/Dan|Os|Jl|Am|Abd|Jon|Mi/Miq|Na|Hab|Sof|Hag|Zac|Mal/Ml|Mt|Mr/Mc|Lc|Jn|Hch/Hec|Ro/Rm|1 Co/1 Cor|2 Co/2 Cor|Gá/Gl|Ef|Fil/Flp|Col|1 Ts/1 Tes|2 Ts/2 Tes|1 Ti/1 Tm|2 Ti/2 Tm|Tit/Tt|Flm|He/Hb/Heb|Stg/St|1 P/1 Pe|2 P/2 Pe|1 Jn|2 Jn|3 Jn|Jud/Jd|Ap',
  pt: 'Gn|Ex|Lv|Nm|Dt|Js|Jz|Rt|1 Sm|2 Sm|1 Rs|2 Rs|1 Cr|2 Cr|Ed/Esd|Ne|Et/Est|Jb|Sl|Pv|Ec|Ct|Is|Jr|Lm|Ez|Dn|Os|Jl|Am|Ob|Jn|Mq|Na|Hc|Sf|Ag|Zc|Ml|Mt|Mc|Lc|Jo|At|Rm|1 Co|2 Co|Gl|Ef|Fp|Cl|1 Ts|2 Ts|1 Tm|2 Tm|Tt|Fm|Hb|Tg|1 Pe|2 Pe|1 Jo|2 Jo|3 Jo|Jd|Ap',
  fr: 'Gn|Ex|Lv|Nb|Dt|Jos|Jg|Rt|1 S|2 S|1 R|2 R|1 Ch|2 Ch|Esd|Né|Est|Jb|Ps|Pr|Ec/Qo|Ct|Es/Is|Jr|Lm|Ez|Dn|Os|Jl|Am|Ab|Jon|Mi|Na|Ha|So|Ag|Za|Ml|Mt|Mc|Lc|Jn|Ac|Rm/Ro|1 Co|2 Co|Ga|Ep|Ph|Col|1 Th|2 Th|1 Tm/1 Ti|2 Tm/2 Ti|Tt|Phm|He|Jc|1 P|2 P|1 Jn|2 Jn|3 Jn|Jude|Ap',
  de: '1 Mo/Gen|2 Mo/Ex|3 Mo/Lev|4 Mo/Num|5 Mo/Dtn|Jos|Ri|Rut|1 Sam|2 Sam|1 Kön|2 Kön|1 Chr|2 Chr|Esr|Neh|Est|Hi|Ps|Spr|Pred/Koh|Hld|Jes|Jer|Klgl|Hes/Ez|Dan|Hos|Joel|Am|Ob/Obd|Jon|Mi|Nah|Hab|Zef|Hag|Sach|Mal|Mt|Mk|Lk|Joh|Apg|Röm|1 Kor|2 Kor|Gal|Eph|Phil|Kol|1 Thess|2 Thess|1 Tim|2 Tim|Tit|Phlm|Hebr|Jak|1 Petr|2 Petr|1 Joh|2 Joh|3 Joh|Jud|Offb',
  it: 'Gn|Es|Lv|Nm|Dt|Gs|Gdc|Rt|1 Sam|2 Sam|1 Re|2 Re|1 Cr|2 Cr|Esd|Ne|Est|Gb|Sal|Pr/Prv|Qo/Ec|Ct|Is|Ger|Lam|Ez|Dn|Os|Gl|Am|Abd|Gio|Mi|Na|Ab|Sof|Ag|Zc|Ml|Mt|Mc|Lc|Gv|At|Rm|1 Cor|2 Cor|Gal|Ef|Fil|Col|1 Ts|2 Ts|1 Tm|2 Tm|Tt|Fm|Eb|Gc|1 Pt|2 Pt|1 Gv|2 Gv|3 Gv|Gd|Ap',
  nl: 'Gen|Ex|Lev|Num|Deut/Dt|Joz|Richt/Re|Rt|1 Sam|2 Sam|1 Kon|2 Kon|1 Kron|2 Kron|Ezr|Neh|Esth|Job|Ps|Spr|Pred|Hoogl|Jes|Jer|Klaagl|Ez|Dan|Hos|Joël|Am|Ob|Jon|Mi|Nah|Hab|Zef|Hagg|Zach|Mal|Mt/Matt|Mk/Mar/Mc|Lc/Luk|Joh|Hand|Rom|1 Kor|2 Kor|Gal|Ef|Fil|Kol|1 Thess|2 Thess|1 Tim|2 Tim|Tit|Filem|Hebr|Jak|1 Petr|2 Petr|1 Joh|2 Joh|3 Joh|Jud|Op/Openb',
  id: 'Kej|Kel|Im|Bil|Ul|Yos|Hak|Rut|1 Sam|2 Sam|1 Raj|2 Raj|1 Taw|2 Taw|Ezr|Neh|Est|Ayb|Mzm/Mz|Ams|Pkh|Kid|Yes|Yer|Rat|Yeh|Dan|Hos|Yl|Am|Ob|Yun|Mi|Nah|Hab|Zef|Hag|Za|Mal|Mat|Mrk|Luk|Yoh|Kis|Rm|1 Kor|2 Kor|Gal|Ef|Flp|Kol|1 Tes|2 Tes|1 Tim|2 Tim|Tit|Flm|Ibr|Yak|1 Ptr|2 Ptr|1 Yoh|2 Yoh|3 Yoh|Yud|Why',
  ro: 'Gen|Ex|Lev|Num|Deut|Ios|Jud|Rut|1 Sam|2 Sam|1 Împ|2 Împ|1 Cron|2 Cron|Ezra|Neem|Est|Iov|Ps|Prov|Ecl|Cânt|Is|Ier|Plâng|Ez|Dan|Os|Ioel|Am|Obad|Iona|Mica|Naum|Hab|Țef|Hag|Zah|Mal|Mt|Mc|Lc|In|FA|Rom|1 Cor|2 Cor|Gal|Ef|Fil|Col|1 Tes|2 Tes|1 Tim|2 Tim|Tit|Flm|Evr|Iac|1 Pet|2 Pet|1 In|2 In|3 In|Iuda|Ap',
  pl: 'Rdz|Wj|Kpł|Lb|Pwt|Joz|Sdz|Rt|1 Sm|2 Sm|1 Krl|2 Krl|1 Krn|2 Krn|Ezd|Ne|Est|Hi|Ps|Prz|Koh/Kazn|Pnp|Iz|Jr|Lm|Ez|Dn|Oz|Jl|Am|Ab|Jon|Mi|Na|Ha|So|Ag|Za|Ml|Mt|Mk|Łk|J|Dz|Rz|1 Kor|2 Kor|Ga|Ef|Flp|Kol|1 Tes|2 Tes|1 Tm|2 Tm|Tt|Flm|Hbr|Jk|1 P|2 P|1 J|2 J|3 J|Jud|Ap/Obj',
  ru: 'Быт|Исх|Лев|Чис|Втор|Нав|Суд|Руф|1 Цар|2 Цар|3 Цар|4 Цар|1 Пар|2 Пар|Езд|Неем|Есф|Иов|Пс|Притч/Пр|Еккл/Ек|Песн|Ис|Иер|Плач|Иез|Дан|Ос|Иоил|Ам|Авд|Ион|Мих|Наум|Авв|Соф|Агг|Зах|Мал|Мф|Мк|Лк|Ин|Деян|Рим|1 Кор|2 Кор|Гал|Еф|Флп|Кол|1 Фес|2 Фес|1 Тим|2 Тим|Тит|Флм|Евр|Иак|1 Пет|2 Пет|1 Ин|2 Ин|3 Ин|Иуд|Откр',
  vi: 'Sáng/STK|Xuất|Lê|Dân|Phục|Giôs|Quan|Ru|1 Sa|2 Sa|1 Vua|2 Vua|1 Sử|2 Sử|Exơ|Nê|Êxt|Gióp|Thi|Châm|Truyền|Nhã|Ês|Giê|Ca|Êxê|Đa|Ôs|Giôên|Am|Áp|Giôn|Mi|Na|Ha|Sô|Ag|Xa|Mal|Mat|Mác|Lu|Gi|Công|Rô|1 Cô|2 Cô|Ga|Êph|Phil|Côl|1 Tê|2 Tê|1 Ti|2 Ti|Tít|Phlm|Hê|Gia|1 Phi|2 Phi|1 Gi|2 Gi|3 Gi|Giu|Khải',
  tl: 'Gen|Exo|Lev|Blg|Deut|Jos|Huk|Rut|1 Sam|2 Sam|1 Har|2 Har|1 Cro|2 Cro|Ezr|Neh|Est|Job|Aw|Kaw|Ecl|Sgs|Isa|Jer|Pan|Eze|Dan|Hos|Joel|Amos|Oba|Jon|Mik|Nah|Hab|Zef|Hag|Zac|Mal|Mat/Mt|Mar/Mc|Luc/Lc|Jn|Gaw|Rom/Ro|1 Cor|2 Cor|Gal|Efe|Fil|Col|1 Tes|2 Tes|1 Tim|2 Tim|Tit|Flm|Heb|San|1 Ped|2 Ped|1 Jn|2 Jn|3 Jn|Jud|Pah/Apoc',
  sw: 'Mwa|Kut|Law|Hes|Kum|Yos|Amu|Rut|1 Sam|2 Sam|1 Fal|2 Fal|1 Nya|2 Nya|Ezr|Neh|Est|Ayu|Zab|Mit|Mhu|Wim|Isa|Yer|Omb|Eze|Dan|Hos|Yoe|Amo|Oba|Yon|Mik|Nah|Hab|Sef|Hag|Zek|Mal|Mt|Mk|Lk|Yn|Mdo|Rum|1 Kor|2 Kor|Gal|Efe|Flp|Kol|1 The|2 The|1 Tim|2 Tim|Tit|Flm|Ebr|Yak|1 Pet|2 Pet|1 Yn|2 Yn|3 Yn|Yud|Ufu',
  ko: '창|출|레|민|신|수|삿|룻|삼상|삼하|왕상|왕하|대상|대하|스|느|에|욥|시|잠|전|아|사|렘|애|겔|단|호|욜|암|옵|욘|미|나|합|습|학|슥|말|마|막|눅|요|행|롬|고전|고후|갈|엡|빌|골|살전|살후|딤전|딤후|딛|몬|히|약|벧전|벧후|요일|요이|요삼|유|계',
  zh: '创|出|利|民|申|书|士|得|撒上|撒下|王上|王下|代上|代下|拉|尼|斯|伯|诗|箴|传|歌|赛|耶|哀|结|但|何|珥|摩|俄|拿|弥|鸿|哈|番|该|亚|玛|太|可|路|约|徒|罗|林前|林后|加|弗|腓|西|帖前|帖后|提前|提后|多|门|来|雅|彼前|彼后|约一/约壹|约二/约贰|约三/约叁|犹|启',
  'zh-hant': '創|出|利|民|申|書|士|得|撒上|撒下|王上|王下|代上|代下|拉|尼|斯|伯|詩|箴|傳|歌|賽|耶|哀|結|但|何|珥|摩|俄|拿|彌|鴻|哈|番|該|亞|瑪|太|可|路|約|徒|羅|林前|林後|加|弗|腓|西|帖前|帖後|提前|提後|多|門|來|雅|彼前|彼後|約一/約壹|約二/約貳|約三/約參|猶|啟/啓',
  ja: '創|出|レビ|民|申|ヨシ|士|ルツ|1 サム|2 サム|1 列|2 列|1 歴|2 歴|エズ|ネヘ|エス|ヨブ|詩|箴|伝|雅|イザ|エレ|哀|エゼ|ダニ|ホセ|ヨエ|アモ|オバ|ヨナ|ミカ|ナホ|ハバ|ゼパ/ゼファ|ハガ|ゼカ|マラ|マタ|マコ|ルカ|ヨハ|使|ロマ|1 コリ|2 コリ|ガラ|エペ/エフェ|ピリ/フィリ|コロ|1 テサ|2 テサ|1 テモ|2 テモ|テト|ピレ/フィレ|ヘブ|ヤコ|1 ペテ/1 ペト|2 ペテ/2 ペト|1 ヨハ|2 ヨハ|3 ヨハ|ユダ|黙'
}

/** The other ways a Bible's file writes its language: three letters, or the name. */
const CODES: Record<string, string> = {
  spa: 'es', spanish: 'es', 'español': 'es', castellano: 'es',
  por: 'pt', portuguese: 'pt', 'português': 'pt',
  fra: 'fr', fre: 'fr', french: 'fr', 'français': 'fr',
  deu: 'de', ger: 'de', german: 'de', deutsch: 'de',
  ita: 'it', italian: 'it', italiano: 'it',
  nld: 'nl', dut: 'nl', dutch: 'nl', nederlands: 'nl',
  ind: 'id', indonesian: 'id', indonesia: 'id', 'bahasa indonesia': 'id',
  ron: 'ro', rum: 'ro', romanian: 'ro', 'română': 'ro',
  pol: 'pl', polish: 'pl', polski: 'pl',
  rus: 'ru', russian: 'ru', 'русский': 'ru',
  vie: 'vi', vietnamese: 'vi', 'tiếng việt': 'vi',
  tgl: 'tl', fil: 'tl', tagalog: 'tl', filipino: 'tl',
  swa: 'sw', swh: 'sw', swahili: 'sw', kiswahili: 'sw',
  kor: 'ko', korean: 'ko', '한국어': 'ko',
  zho: 'zh', chi: 'zh', cmn: 'zh', chinese: 'zh', '中文': 'zh',
  jpn: 'ja', japanese: 'ja', '日本語': 'ja'
}

/** The languages the books have names in, beside English. */
export const NAMED_LANGUAGES: readonly string[] = Object.keys(SEEDS)

/** A language as `NAMED_LANGUAGES` has it ("es-419", "SPA" and "Spanish" are all "es"); null when it is not one of them. */
export const namedLanguage = (raw: string | undefined): string | null => {
  const said = (raw ?? '').trim().toLowerCase().replace(/_/g, '-')
  if (!said) return null
  const [first = '', ...rest] = said.split('-')
  const code = CODES[said] ?? CODES[first] ?? first
  if (code === 'zh' && rest.some((part) => part === 'hant' || part === 'tw' || part === 'hk' || part === 'mo')) return 'zh-hant'
  return code in SEEDS ? code : null
}

const split = new Map<string, string[][]>()

/** Each book's names in a language, the shown one first, by canonical order. One with "+" after it is a person's too (`ALSO`). */
export const namesIn = (language: string): readonly string[][] => {
  const ready = split.get(language)
  if (ready) return ready
  const names = (SEEDS[language] ?? '')
    .split('|')
    .filter(Boolean)
    .map((book, i) => [...book.split('/'), ...(ALSO[language]?.[i + 1]?.split('/') ?? [])])
  split.set(language, names)
  return names
}

/** How each book is shortened in a language (`SHORT`), by canonical order. */
export const shortNamesIn = (language: string): readonly string[][] =>
  (SHORT[language] ?? '')
    .split('|')
    .filter(Boolean)
    .map((book) => book.split('/'))

/** Characters only traditional Chinese has, common enough that a chapter of it holds some. */
const TRADITIONAL = /[創說們個來國還這時後]/

/**
 * The language whose names a translation's books are shown in; null for
 * English, or one with no names here. A Chinese Bible that says only "zh" is
 * told apart by its own words.
 */
export const languageOfBooks = (language: string | undefined, words = ''): string | null => {
  const named = namedLanguage(language)
  return named === 'zh' && TRADITIONAL.test(words) ? 'zh-hant' : named
}

/** A book's name in a language, or undefined where it is the English one. */
export const localName = (language: string | null, bookIndex: number): string | undefined => {
  if (!language) return undefined
  const name = namesIn(language)[bookIndex - 1]?.[0]
  return name && name !== BOOKS[bookIndex - 1]?.name ? name : undefined
}

/* ------------------------------------------- the language of a text */

/** The commonest short words of each language, most of them no other language here has. */
const COMMON: Record<string, string> = {
  en: 'the and of that to unto shall he his they was for with not you',
  es: 'el los las y del que en por con una su sus dijo no él',
  pt: 'o os as e do da que em não com um uma seu ele disse',
  fr: 'le les et des du que dans il vous est pour ne une qui au',
  de: 'der die das und den dem er sie nicht ist zu von mit ich ihr',
  it: 'il gli e di che della non per con è nel egli si dei al',
  nl: 'de het en een van dat hij zijn niet in is met te ik zij',
  id: 'dan yang di ia itu kepada mereka akan tidak dari orang untuk dengan ini aku',
  ro: 'și şi în a care pe lui cu nu din să că pentru este au',
  pl: 'i w na się nie do z że jest a który od ku jego był',
  vi: 'và của các người là cho không có đã trong những ta ngài thì mà',
  tl: 'ang ng sa at mga na siya ay kaniyang hindi inyong sila niya kung ako',
  sw: 'na ya wa kwa ni katika yake wao hao yeye kama lakini wake mungu bwana'
}
const COMMON_SETS = Object.entries(COMMON).map(([language, words]) => ({ language, words: new Set(words.split(' ')) }))

/**
 * The language a passage of text is written in, or null when it cannot be
 * told. For Bibles that do not say: a table or a text file, and most files
 * passed between churches.
 */
export const languageOfText = (text: string): string | null => {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (letters < 60) return null
  const share = (script: RegExp): number => (text.match(script)?.length ?? 0) / letters
  if (share(/\p{Script=Hangul}/gu) > 0.4) return 'ko'
  if (share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.15) return 'ja'
  if (share(/\p{Script=Han}/gu) > 0.5) return 'zh'
  if (share(/\p{Script=Cyrillic}/gu) > 0.5) return /[іїєґ]/i.test(text) ? null : 'ru'
  const words = text.toLowerCase().normalize('NFC').match(/\p{L}+/gu) ?? []
  const counted = COMMON_SETS.map((c) => ({ language: c.language, share: words.filter((w) => c.words.has(w)).length / words.length }))
  counted.sort((a, b) => b.share - a.share)
  const [first, second] = counted
  return first!.share >= 0.12 && first!.share >= second!.share * 1.3 ? first!.language : null
}
