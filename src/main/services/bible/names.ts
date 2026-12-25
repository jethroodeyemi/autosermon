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

/** Each book's names in a language, the shown one first, by canonical order. */
export const namesIn = (language: string): readonly string[][] => {
  const ready = split.get(language)
  if (ready) return ready
  const names = (SEEDS[language] ?? '').split('|').filter(Boolean).map((book) => book.split('/'))
  split.set(language, names)
  return names
}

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
