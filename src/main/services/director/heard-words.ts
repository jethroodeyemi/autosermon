/**
 * What a service says of itself, in every language but English: the words that
 * go with prayer, notices, preaching and a close (session-model.ts), the
 * phrases that hand over from one part to the next (segments.ts), a song given
 * to the room (songs.ts), and a petition (prayer.ts).
 *
 * The English lists were measured on recorded services and stay beside the
 * code that uses them. These say the same things in each language, so that the
 * weights learned in English hold: over 28 services the parts were followed
 * 93.9% right with the lists and 88.8% with none.
 *
 * Every list is a pattern over folded text (lower case, accents off, Chinese
 * simplified). `*` after a letter is any ending. What is left out is left out
 * on purpose: "ofiara" and "jertfă" are the sacrifice preached about before
 * they are the collection, "Marie" is Mary before she is married.
 */
import { folded, spaced, wordCount } from '@shared/words'
import type { SegmentKind } from '@shared/types'
import { namedLanguage } from '../bible/names'
import { heardLanguage } from '../bible/spoken'

/** The session model's word lists, by the names its weights know them by. */
export type Lexicon = 'pray' | 'talk' | 'word' | 'close' | 'thanks' | 'specials' | 'greet'

interface Words extends Record<Lexicon, string> {
  /** The phrases said in one part of a service only, as CUES has them in segments.ts. */
  letUsPray: string
  openBibles: string
  sermon: string
  applause: string
  thanksgiving: string
  welcome: string
  testimony: string
  offering: string
  closing: string
  occasion: string
  /** A leader handing a song to the room. */
  song: string
  address: string
  petition: string
  instruction: string
  response: string
}

const CUES: Array<[keyof Words, SegmentKind, number]> = [
  ['letUsPray', 'prayer', 0.85],
  ['openBibles', 'word', 0.9],
  ['sermon', 'word', 0.8],
  ['applause', 'praise', 0.5],
  ['thanksgiving', 'thanksgiving', 0.9],
  ['welcome', 'welcome', 0.8],
  ['testimony', 'welcome', 0.6],
  ['offering', 'offering', 0.7],
  ['closing', 'closing', 0.9],
  ['occasion', 'specials', 0.8]
]

const WORDS: Record<string, Words> = {
  es: {
    pray: 'oremos|vamos a orar|oramos|orar|oro|orando|oracion*|en el (?:poderoso |precioso )*nombre de jesus|nombre de jesus|amen|padre celestial|padre|declaramos|declaro|decretamos|decreto|espiritu santo|gracias (?:senor|jesus|padre|dios)|te (?:damos gracias|alabamos|bendecimos)',
    talk: 'buenos dias|buenas tardes|buenas noches|bienvenid*|primera vez|visitantes?|visitas|invitados|anuncios?|cumpleanos|aniversarios?|program*|reunion*|sabado|viernes|de la (?:tarde|noche)|ujieres|sobres|en linea|plataforma|registr*|inscrib*|inscripcion*|departamento*|presupuesto|ofrendas?|diezmos?|donacion*|donar|sientense|tomen asiento|aplaus*|aplaud*|de pie|por favor|coro|gracias',
    word: 'la biblia dice|biblias?|escrituras?|capitulos?|versiculos?|libro de|abran|busquen|el texto|mensaje|titulo|tema|sermon|predic*|puntos?|numero (?:uno|dos|tres)|primero|segundo|tercero|en primer lugar|amados|escuchen|historia|iglesia',
    close: 'la gracia (?:de nuestro|del) senor|comunion del espiritu santo|bendicion (?:final|pastoral|apostolica)|vayan (?:en paz|con dios)|dios (?:los|les|te) bendiga|que tengan un[a]? (?:buen*|bendecid*|feliz|excelente|lind*) (?:semana|dia|domingo|tarde|noche)|nos vemos|proxima semana|proximo domingo|segundo servicio|clausura|despedi*|por los siglos|pastor*',
    thanks: 'acci(?:on|ones) de gracias|danz*|bail*|celebr*|pasen? (?:al frente|adelante)|enero|febrero|marzo|abril|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre',
    specials: 'cumpleanos|cumpleaner*|quinceaner*|aniversarios?|dedicacion*|presentacion (?:del|de los|de la|de) (?:bebe|nin[oa]s?)|bodas?|casad[oa]s?|matrimonios?|bebes?|recien nacid*',
    greet: 'buenos dias|buenas tardes|buenas noches|alabado sea (?:el senor|dios)|gloria a dios|oremos|vamos a orar|inclinemos|inclinen|pongamonos de pie|ponganse de pie|de pie|sientense|pueden sentarse|tomen asiento|bienvenid*',
    letUsPray: 'oremos|vamos a orar|inclinemos (?:nuestros|nuestras) (?:rostros|cabezas)|inclinen (?:su|sus) (?:rostros?|cabezas?)|en el nombre de jesus oramos',
    openBibles: 'abran? (?:sus|su) biblias?|busquen (?:conmigo )?en (?:sus|su) biblias?|abran conmigo|nuestro texto (?:de hoy|de esta manana|para hoy)',
    sermon: 'titulo (?:de|del) (?:mi |este |el )?(?:mensaje|sermon|predicacion)|mensaje (?:de hoy|se titula)|predicar|predicacion*|predicando',
    applause: 'un (?:fuerte )?aplauso (?:para|a|al) (?:el )?(?:senor|dios|cristo|jesus)|adorenle|adoremosle|alabenle',
    thanksgiving: 'tiempo de accion de gracias|nuestra accion de gracias|ofrenda de accion de gracias|culto de accion de gracias|invito al coro|llamo al coro',
    welcome: 'bienvenid[oa]s? (?:a|al) .{0,30}(?:iglesia|casa|reunion|servicio|culto)|por primera vez|visitantes?|anuncios',
    testimony: 'testimonios?',
    offering: 'ofrendas?|diezmos?',
    closing: 'bendicion (?:final|pastoral|apostolica)|la gracia (?:de nuestro|del) senor jesucristo|vayan en paz|nos vemos (?:la proxima|el proximo)|hasta (?:la proxima semana|el proximo domingo)',
    occasion: 'presentacion (?:del|de la|de los|de) (?:bebe|nin[oa]s?)|feliz cumpleanos|aniversario de (?:bodas|matrimonio)',
    song: 'cantemos|vamos a cantar|canten? conmigo|cantar conmigo|(?:ayudennos|acompanennos|ayudenos) con (?:este|esta|ese|esa) (?:canto|cancion|himno|alabanza)|levantemos (?:este|un) (?:canto|cantico)',
    address: 'padre|senor|dios|jesus|cristo|espiritu santo|todopoderoso|jehova',
    petition: 'te (?:pedimos|pido|rogamos|ruego|suplicamos|damos gracias|alabamos|bendecimos)|oramos|declaramos|decretamos|recibimos|rechazamos|cancelamos|ordenamos|permite|concede*|danos|envia|sana|sanalos|libera*|restaura|abre|cierra|destruye|rompe|visita|recuerda|perdona*|bendice*|protege*|provee|establece',
    instruction: 'ponganse de pie|pongamonos de pie|sientense|levanten|levantemos|diganle|digan|repitan conmigo|abran (?:sus|su)|aplaudan|griten|miren|a la cuenta de',
    response: 'amen|aleluya|gloria a dios|gracias jesus|gracias senor|si senor|asi sea|gloria'
  },
  pt: {
    pray: 'oremos|vamos orar|oramos|orar|orando|oracao|oracoes|em nome de jesus|nome de jesus|amem|pai celestial|pai|declaramos|declaro|decretamos|decreto|espirito santo|obrigad[oa] (?:senhor|jesus|pai|deus)|te (?:agradecemos|louvamos|bendizemos)',
    talk: 'bom dia|boa tarde|boa noite|bem[- ]vind*|primeira vez|visitantes?|convidados?|avisos?|anuncios?|aniversari*|program*|reuniao|reunioes|sabado|sexta|da (?:tarde|noite)|diaconos?|introdutor*|envelopes?|online|on-line|plataforma|cadastr*|inscri*|registr*|departamento*|orcamento|ofertas?|dizimos?|doacao|doacoes|doar|sentem*|podem (?:se )?sentar|palmas|de pe|em pe|por favor|coral|obrigad[oa]',
    word: 'a biblia diz|biblias?|escrituras?|capitulos?|versiculos?|livro de|abram|o texto|mensagem|titulo|tema|sermao|preg(?:ar|ou|acao|acoes|ando|ador)|pontos?|numero (?:um|dois|tres)|primeiro|segundo|terceiro|em primeiro lugar|amados|escutem|ouc?am|historia|igreja',
    close: 'a graca (?:de nosso|do) senhor|comunhao do espirito santo|bencao (?:apostolica|final)|vao (?:em paz|na paz|com deus)|deus (?:os|te|vos) abencoe|deus abencoe|tenham um[a]? (?:bo[am]|abencoad*|otim*|feliz|excelente) (?:semana|dia|domingo|tarde|noite)|nos vemos|ate (?:a proxima|o proximo|domingo)|proxima semana|proximo domingo|segundo culto|encerr*|despedi*|para todo o sempre|pastor*',
    thanks: 'ac(?:ao|oes) de gracas|danc*|celebr*|venham? (?:a frente|aqui na frente)|janeiro|fevereiro|marco|abril|junho|julho|agosto|setembro|outubro|novembro|dezembro',
    specials: 'aniversari*|apresentacao (?:do|da|de|dos) (?:bebe|criancas?|nenem)|dedicacao|casamentos?|casad[oa]s?|casal|bebes?|nenem|recem[- ]nascid*|bodas',
    greet: 'bom dia|boa tarde|boa noite|paz do senhor|louvado seja (?:o senhor|deus)|gloria a deus|oremos|vamos orar|inclinem*|curvem*|fiquem? (?:de|em) pe|vamos ficar (?:de|em) pe|podem (?:se )?(?:sentar|assentar)|sentem-se|assentem-se|de pe|em pe|bem[- ]vind*',
    letUsPray: 'oremos|vamos orar|(?:curvemos|inclinemos) (?:nossas|as) cabecas|em nome de jesus (?:nos )?oramos',
    openBibles: 'abram? (?:as |a )?(?:suas |sua |nossas |nossa )?biblias?|abram comigo|nosso texto (?:de hoje|desta manha|para hoje)',
    sermon: '(?:titulo|tema) d(?:a|e|esta|este|o) (?:minha |nossa )?(?:mensagem|pregacao|sermao)|a mensagem de hoje|pregar|pregacao|pregando',
    applause: 'aplausos? (?:para|ao|a) (?:o )?(?:senhor|deus|jesus)|salva de palmas (?:para|ao|a) (?:o )?(?:senhor|deus|jesus)|adorem ao senhor|louvem ao senhor',
    thanksgiving: '(?:momento|culto|oferta) de acao de gracas|chamo o coral|convido o coral',
    welcome: 'bem[- ]vind[oa]s? (?:a|ao|aos|na|nesta) .{0,30}(?:casa|igreja|culto)|pela primeira vez|visitantes?|avisos|anuncios',
    testimony: 'testemunhos?',
    offering: 'ofertas?|dizimos?',
    closing: 'bencao (?:apostolica|final)|a graca (?:de nosso|do) senhor jesus|vao (?:em|na) paz|ate (?:a proxima semana|o proximo domingo|domingo que vem)|nos vemos (?:na proxima|no proximo)',
    occasion: 'apresentacao (?:do|da|de) (?:bebe|criancas?)|feliz aniversario|parabens (?:pra|para) voce|bodas de',
    song: 'vamos cantar|cantemos|cantem? comigo|cantem (?:conosco|esse|este)|ajudem-nos com (?:esse|este) (?:hino|louvor)|vamos louvar com',
    address: 'pai|senhor|deus|jesus|cristo|espirito santo|todo[- ]poderoso|jeova',
    petition: 'te (?:pedimos|peco|rogamos|suplicamos|agradecemos|louvamos|bendizemos)|pedimos|oramos|clamamos|declaramos|decretamos|recebemos|rejeitamos|cancelamos|ordenamos|permite|concede|da-nos|envia|cura|liberta*|restaura|abre|fecha|destroi|quebra|visita|lembra|perdoa*|abencoa*|protege*|prove|estabelece',
    instruction: 'fiquem? (?:de|em) pe|sentem|levantem?|digam?|repitam? comigo|abram (?:as|suas)|batam palmas|gritem|olhem|vamos ficar',
    response: 'amem|aleluia|gloria a deus|obrigado jesus|obrigado senhor|sim senhor|assim seja|gloria'
  },
  fr: {
    pray: "prions|je prie|prier|prieres?|priez|au nom de jesus|nom de jesus|amen|pere celeste|pere|nous (?:declarons|decretons|proclamons)|je (?:declare|decrete)|saint[- ]esprit|merci (?:seigneur|jesus|pere)|nous te (?:remercions|louons|benissons)",
    talk: "bonjour|bonsoir|bienvenues?|bienvenus?|premiere fois|visiteurs?|invites|annonces?|anniversaires?|programmes?|reunions?|samedi|vendredi|heures|protocole|enveloppes?|en ligne|plateforme|inscri*|enregistr*|departement*|budget|offrandes?|dimes?|dons?|asseyez*|assis|applaud*|debout|s'il vous plait|chorale|merci",
    word: "la bible dit|bibles?|ecritures?|chapitres?|versets?|livre de|ouvrez|ouvrons|tournons|le texte|message|titre|theme|sermon|predic*|prech*|points?|numero (?:un|deux|trois)|premierement|deuxiemement|troisiemement|bien[- ]aimes?|ecoutez|histoire|eglise",
    close: "la grace (?:de notre|du) seigneur|communion du saint[- ]esprit|benediction (?:finale|apostolique|pastorale)|allez en paix|que dieu (?:vous|te) benisse|(?:bonne|excellente|belle) (?:semaine|journee|soiree)|bon dimanche|semaine prochaine|dimanche prochain|(?:deuxieme|second) culte|cloture*|au revoir|aux siecles des siecles|pasteurs?",
    thanks: "actions? de graces?|dans(?:er|ons|ez|ant)|celebr*|fet(?:er|ons|ez)|avancez|venez devant|janvier|fevrier|mars|avril|juin|juillet|aout|septembre|octobre|novembre|decembre",
    specials: "anniversaires?|presentation (?:de |du |des |d')(?:l')?(?:bebe|enfants?)|dedicaces?|mariages?|maries|mariees?|bebes?|nouveau[- ]nes?|noces",
    greet: "bonjour|bonsoir|gloire (?:a dieu|au seigneur)|louez l'eternel|prions|inclinons|inclinez|levons-nous|levez-vous|mettons-nous debout|mettez-vous debout|asseyez-vous|vous pouvez vous asseoir|veuillez vous (?:lever|asseoir)|debout|bienvenues?|bienvenus",
    letUsPray: "(?<!nous )prions|(?:inclinons|courbons) (?:nos|la) tetes?|levons-nous pour (?:prier|la priere)|au nom de jesus nous (?:prions|avons prie)",
    openBibles: "ouvrez (?:vos|votre|la) bibles?|ouvrons (?:nos|la) bibles?|prenez vos bibles|tournez avec moi|notre texte (?:d'aujourd'hui|de ce matin|du jour)",
    sermon: "(?:titre|theme) (?:de|du) (?:mon |ce |notre )?(?:message|sermon|predication)|message (?:d'aujourd'hui|s'intitule)|precher|predications?",
    applause: "applaudiss(?:ez|ons) (?:le seigneur|dieu|jesus)|acclam(?:ez|ons) (?:le seigneur|l'eternel|dieu|jesus)|adorez-le",
    thanksgiving: "(?:moment|offrande|culte) d'actions? de graces?|j'(?:appelle|invite) la chorale",
    welcome: "bienvenue (?:a|dans|au) .{0,30}(?:eglise|maison|culte)|pour la premiere fois|premiere fois (?:parmi|avec) nous|visiteurs?|annonces",
    testimony: 'temoignages?',
    offering: 'offrandes?|dimes?',
    closing: "benediction (?:finale|apostolique|pastorale)|la grace (?:de notre|du) seigneur jesus|allez en paix|a (?:la semaine prochaine|dimanche prochain)",
    occasion: "presentation (?:de |du |des |d')(?:l')?(?:bebe|enfants?)|(?:joyeux|bon) anniversaire|anniversaire de mariage",
    song: "chantons|chantez avec (?:moi|nous)|aidez-nous avec ce (?:chant|cantique)|entonnons|elevons ce chant",
    address: 'pere|seigneur|dieu|jesus|christ|saint[- ]esprit|tout[- ]puissant|eternel|jehovah',
    petition: "nous te (?:prions|demandons|supplions|remercions|louons|benissons)|nous (?:demandons|prions|declarons|decretons|recevons|rejetons|annulons|commandons)|je (?:prie|demande|declare|decrete)|permets|accorde*|donne-nous|donne|envoie|gueris*|delivre*|restaure|ouvre|ferme|detruis|brise|visite|souviens-toi|pardonne*|benis*|protege*|pourvois|etablis",
    instruction: "levez-vous|levons-nous|asseyez-vous|levez (?:la|vos|les) mains?|dites|repetez apres moi|ouvrez (?:vos|votre)|applaudissez|criez|regardez|tournez-vous",
    response: "amen|alleluia|gloire a dieu|merci jesus|merci seigneur|oui seigneur|qu'il en soit ainsi|gloire"
  },
  de: {
    pray: 'lasst uns beten|wir beten|ich bete|beten|betet|gebete?s?|im namen jesu|in jesu namen|namen (?:von )?jesus|namen jesu|amen|himmlischer vater|vater|wir (?:erklaren|proklamieren|verkunden)|ich proklamiere|heilige[rn] geiste?s?|danke (?:herr|jesus|vater)|wir danken dir|ich danke dir',
    talk: 'guten morgen|guten tag|guten abend|willkommen|zum ersten mal|besucher|gaste|ansagen?|ankundigung*|abkundigung*|bekanntmachung*|geburtstag*|jubilaum*|jahrestag*|programm*|treffen|versammlung|samstag|sonnabend|freitag|uhr|ordner|umschlag*|online|plattform|anmeld*|registrier*|abteilung*|budget|kollekte*|opfergaben?|zehnten?|spenden?|platz nehmen|nehmt platz|setzt euch|setzen sie sich|applaus|klatsch*|steht auf|bitte|chor|danke|vielen dank',
    word: 'die bibel sagt|bibeln?|bibelstelle*|schrift|schriften|kapitel|verse?s?|buch|schlagt|der text|botschaft|titel|thema|predigt*|predig*|punkte?|nummer (?:eins|zwei|drei)|erstens|zweitens|drittens|geliebten?|hort|geschichte|gemeinde|kirche',
    close: 'die gnade unseres herrn|gemeinschaft des heiligen geistes|schlusssegen|geht (?:hin )?in frieden|gott segne (?:euch|dich|sie)|der herr segne (?:euch|dich)|(?:gesegnete*|schone*|gute*) (?:woche|sonntag)|auf wiedersehen|nachste woche|nachsten sonntag|zweite[rn]? gottesdienst|abschluss|verabschied*|in ewigkeit|pastor*|pfarrer*',
    thanks: 'danksagung*|dankopfer|erntedank*|tanz*|feier*|kommt nach vorne?|januar|februar|marz|april|juni|juli|august|september|oktober|november|dezember',
    specials: 'geburtstag*|jubilaum*|hochzeit*|verheiratet|ehepaar|kindersegnung*|babys?|saugling*|neugeboren*|taufe|taufling*',
    greet: 'guten morgen|guten tag|guten abend|gelobt sei (?:der herr|gott)|preist den herrn|lasst uns (?:nun |jetzt )?(?:beten|aufstehen)|wir wollen beten|neigt|steht (?:bitte )?auf|wir stehen auf|erhebt euch|setzt euch|nehmt (?:bitte )?platz|ihr (?:konnt|durft) euch setzen|willkommen',
    letUsPray: 'lasst uns (?:nun |jetzt |zusammen |gemeinsam )?beten|wir wollen (?:nun |jetzt |zusammen |gemeinsam )?beten|neigt (?:eure|die) haupter|in jesu namen beten wir',
    openBibles: '(?:schlagt|offnet) (?:bitte |mit mir )*(?:eure |die )?bibeln?|schlagt mit mir|unser (?:bibel|predigt)?text (?:heute|fur heute|ist)',
    sermon: '(?:titel|thema) (?:meiner|unserer|der|dieser) (?:heutigen )?(?:botschaft|predigt)|predigen?|predigt',
    applause: '(?:gebt|applaus fur) (?:dem herrn|den herrn|gott|jesus|ihm)(?: einen (?:grossen )?applaus)?|betet ihn an',
    thanksgiving: 'zeit (?:der|fur die) danksagung|dankopfer|ich (?:rufe|bitte) den chor',
    welcome: 'willkommen (?:in|zu|zum|bei) .{0,30}(?:gemeinde|kirche|gottesdienst|haus)|zum ersten mal (?:hier|bei uns|da)|erstbesucher|ansagen|abkundigungen|bekanntmachungen|ankundigungen',
    testimony: 'zeugnis(?:se)?',
    offering: 'kollekte|opfergaben?|den zehnten|opfer (?:einsammeln|sammeln|zusammenlegen)',
    closing: 'schlusssegen|die gnade unseres herrn|geht (?:hin )?in frieden|bis (?:zum )?nachsten sonntag|bis nachste woche',
    occasion: 'kindersegnung|alles gute zum geburtstag|hochzeitstag|taufe (?:von|des|der)',
    song: 'lasst uns (?:nun |jetzt |zusammen |gemeinsam )?singen|wir singen (?:jetzt|nun|zusammen|gemeinsam)|singt (?:alle )?mit|helft uns mit diesem lied',
    address: 'vater|herr|gott|jesus|christus|heiliger geist|allmachtiger|jehova|abba',
    petition: 'wir (?:bitten|danken|beten|erklaren|proklamieren|empfangen|gebieten|preisen|loben)|ich (?:bitte|bete|proklamiere|danke)|lass|schenke?|gib|sende|heile|befreie|offne|schliesse|zerstore|zerbrich|besuche|gedenke|vergib|segne|beschutze|bewahre|versorge|starke',
    instruction: 'steht (?:bitte )?auf|setzt euch|hebt (?:eure|die) hande|sagt|sprecht mir nach|wiederholt|schlagt (?:eure|die)|klatscht|ruft|schaut|dreht euch|lasst uns aufstehen',
    response: 'amen|halleluja|ehre sei gott|danke jesus|danke herr|ja herr|so sei es|preis dem herrn'
  },
  it: {
    pray: 'preghiamo|pregare|pregate|preghier[ae]|pregando|nel (?:potente |prezioso |santo )*nome di gesu|nome di gesu|amen|padre celeste|padre|dichiariamo|dichiaro|proclamiamo|decretiamo|spirito santo|grazie (?:signore|gesu|padre)|ti (?:ringraziamo|lodiamo|benediciamo)',
    talk: "buongiorno|buon giorno|buonasera|buona sera|benvenut[oaie]|prima volta|visitator[ei]|ospiti|annunci|avvisi|complean*|anniversari*|programm*|riunion[ei]|sabato|venerdi|del pomeriggio|di sera|uscieri|bust[ae]|online|piattaforma|registr*|iscri*|dipartiment*|bilancio|offert[ae]|decim[ae]|donazion[ei]|donare|sedetevi|accomodatevi|applaus*|applaud*|in piedi|per favore|coro|corale|grazie",
    word: 'la bibbia dice|bibbi[ae]|scrittur[ae]|capitol[oi]|versett[oi]|libro di|aprite|apriamo|il testo|messaggio|titolo|tema|sermone|predic*|punt[oi]|numero (?:uno|due|tre)|primo|secondo|terzo|in primo luogo|amati|diletti|ascoltate|storia|chiesa',
    close: 'la grazia del (?:nostro )?signore|comunione dello spirito santo|benedizione (?:finale|apostolica|pastorale)|andate in pace|dio (?:vi|ti) benedica|buona? (?:settimana|domenica|giornata|serata)|ci vediamo|alla prossima|prossima settimana|domenica prossima|prossima domenica|secondo culto|chiusura|congedo|arrivederci|nei secoli dei secoli|pastor[ei]',
    thanks: 'ringraziamento|rendimento di grazie|danz*|ball(?:o|are|iamo|ate)|celebr*|festeggi*|venite (?:avanti|davanti)|gennaio|febbraio|marzo|aprile|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre',
    specials: 'complean*|anniversari*|dedicazion[ei]|presentazione (?:del|dei|della) (?:bambin[oiae]|neonat[oiae])|matrimoni[oi]?|spos[iaoe]|nozze|neonat[oiae]|battesim[oi]',
    greet: 'buongiorno|buon giorno|buonasera|buona sera|pace del signore|sia lodato (?:il signore|dio)|gloria a dio|preghiamo|chiniamo|chinate|alziamoci|alzatevi|in piedi|sedetevi|potete sedervi|accomodatevi|benvenut[oaie]',
    letUsPray: '(?<!noi )preghiamo|chiniamo (?:il capo|la testa|i nostri capi)|alziamoci (?:in piedi )?per pregare',
    openBibles: '(?:aprite|apriamo|prendete) (?:le vostre |la vostra |le nostre |la nostra |le |la )?bibbi[ae]|aprite con me|il nostro testo (?:di oggi|di questa mattina)',
    sermon: 'titolo (?:del|della|di questo|di questa) (?:mio |mia )?(?:messaggio|sermone|predicazione)|messaggio (?:di oggi|si intitola)|predicare|predicazion[ei]',
    applause: 'applauso (?:al|per il) signore|applauso a (?:dio|gesu)|applaudite il signore|adoratelo|lodatelo',
    thanksgiving: '(?:momento|offerta|culto) di ringraziamento|(?:invito|chiamo) il coro',
    welcome: 'benvenut[oaie] (?:nella|alla|a|nel|al|in) .{0,30}(?:chiesa|casa|culto)|per la prima volta|visitator[ei]|annunci|avvisi',
    testimony: 'testimonianz[ae]',
    offering: 'offert[ae]|decim[ae]',
    closing: 'benedizione (?:finale|apostolica|pastorale)|la grazia del (?:nostro )?signore gesu|andate in pace|ci vediamo (?:domenica|la prossima)|a domenica prossima|alla prossima settimana',
    occasion: 'presentazione (?:del|dei|della) bambin[oiae]|buon compleanno|anniversario di matrimonio',
    song: 'cantiamo|cantate con (?:me|noi)|aiutateci con questo (?:canto|inno)|innalziamo questo canto',
    address: 'padre|signore|dio|gesu|cristo|spirito santo|onnipotente|geova|eterno',
    petition: 'ti (?:preghiamo|chiediamo|supplichiamo|ringraziamo|lodiamo|benediciamo)|preghiamo|dichiariamo|proclamiamo|riceviamo|rifiutiamo|concedi*|dacci|dona*|manda|guarisci*|libera*|restaura|apri|chiudi|distruggi|spezza|visita|ricordati|perdona*|benedici*|proteggi*|provvedi|stabilisci',
    instruction: 'alziamoci|alzatevi|sedetevi|alzate le mani|dite|ripetete (?:dopo di|con) me|aprite (?:le|la)|applaudite|gridate|guardate|giratevi',
    response: 'amen|alleluia|gloria a dio|grazie gesu|grazie signore|si signore|cosi sia|gloria'
  },
  nl: {
    pray: "laten we bidden|laat ons bidden|wij bidden|we bidden|ik bid|bidden|bidt|gebed(?:en)?|naam van jezus|in jezus'? ?naam|amen|hemelse vader|vader|(?:wij|we) (?:verklaren|proclameren|danken u)|heilige geest|dank u (?:heer|jezus|vader|wel heer)",
    talk: 'goedemorgen|goede morgen|goedemiddag|goedenavond|welkom|eerste keer|bezoekers?|gasten|mededeling*|aankondiging*|afkondiging*|verjaardag*|jubileum*|programma*|vergadering*|bijeenkomst*|zaterdag|vrijdag|uur|kosters?|envelop*|online|platform|aanmeld*|registr*|inschrijv*|afdeling*|begroting|collecten?|offerande*|tienden?|giften?|doneer*|donatie*|gaat? (?:u )?zitten|applaus|klappen|gaan staan|alstublieft|graag|koor|dank u wel|dank je wel|bedankt',
    word: 'de bijbel zegt|bijbels?|bijbelgedeelte|schriftgedeelte|schrift|hoofdstuk*|vers|verzen|boek|sla|de tekst|boodschap|titel|thema|preek|preken|predik*|punten?|nummer (?:een|twee|drie)|ten eerste|ten tweede|ten derde|geliefden?|luister|verhaal|kerk|gemeente',
    close: 'de genade van (?:onze|de) (?:heer|heere|here)|gemeenschap (?:van|met) de heilige geest|zegenbede|gaa?t? (?:heen )?in vrede|god zegene? (?:u|jullie|je)|(?:goede|gezegende|fijne|mooie) (?:week|zondag|dag)|tot (?:volgende|ziens|de volgende)|volgende week|volgende zondag|tweede dienst|afsluit*|tot in eeuwigheid|dominee|voorganger|pastor',
    thanks: 'dankzegging*|dankdag|dankoffer*|dansen|dans|vieren|viering|gevierd|komt? naar voren|januari|februari|maart|april|juni|juli|augustus|september|oktober|november|december',
    specials: "verjaardag*|jarigen?|jubileum*|trouwdag|huwelijk*|getrouwd|bruiloft|bruidspaar|opgedragen|opdragen van|baby'?s?|pasgeboren*|doop|gedoopt",
    greet: 'goedemorgen|goede morgen|goedemiddag|goedenavond|prijs de heer|laten we (?:samen |nu )?(?:bidden|gaan staan|staan|opstaan)|laat ons bidden|buig|gaat? (?:u )?(?:staan|zitten)|wilt u gaan staan|sta op|u kunt gaan zitten|neem plaats|welkom',
    letUsPray: 'laten we (?:samen |nu )?bidden|laat ons bidden|we gaan (?:samen |nu )?bidden|buig (?:uw|je|jullie) hoofd*',
    openBibles: "(?:sla|open|pak) (?:uw|je|jullie|de) bijbels?|sla met mij|onze tekst (?:van vandaag|voor vandaag|van vanmorgen)",
    sermon: '(?:titel|thema) van (?:mijn|deze|de) (?:boodschap|preek)|preken|preek|prediking',
    applause: 'applaus voor (?:de heer|god|jezus)|geef (?:de heer|god|jezus|hem) (?:een )?(?:groot )?applaus|aanbid hem',
    thanksgiving: 'moment van dankzegging|dankoffer|ik (?:roep|vraag|nodig) het koor',
    welcome: 'welkom (?:in|bij|op) .{0,30}(?:kerk|gemeente|dienst|huis)|voor het eerst|voor de eerste keer|mededelingen|aankondigingen|afkondigingen',
    testimony: 'getuigenis(?:sen)?',
    offering: 'collecte|offerande|tienden',
    closing: 'zegenbede|de genade van (?:onze|de) (?:heer|heere|here) jezus|gaa?t? (?:heen )?in vrede|tot volgende (?:week|zondag)',
    occasion: 'opdragen van|gefeliciteerd met (?:je|uw|jullie) (?:verjaardag|huwelijk*)|trouwdag',
    song: 'laten we (?:samen |nu )?zingen|zing (?:allemaal )?mee|zing met (?:mij|ons)|help ons met dit lied|we zingen (?:nu|samen)',
    address: 'vader|heer|here|heere|god|jezus|christus|heilige geest|almachtige|jehova|abba',
    petition: '(?:wij|we) (?:bidden|vragen|danken|verklaren|proclameren|ontvangen|prijzen)|ik (?:bid|vraag|dank)|laat|geef|schenk|zend|genees|bevrijd|herstel|open|sluit|vernietig|verbreek|bezoek|gedenk|vergeef|zegen|bescherm|voorzie|vestig',
    instruction: 'gaat? (?:u )?(?:staan|zitten)|hef (?:uw|je|jullie) handen|zeg mij na|herhaal|sla (?:uw|je)|klap|roep|kijk|draai',
    response: 'amen|halleluja|glorie aan god|dank u jezus|dank u heer|ja heer|zo zij het|prijs de heer'
  },
  pl: {
    pray: 'modlmy sie|modlimy sie|modle sie|modlic|modlitw*|pomodlmy sie|imi(?:e|eniu) jezusa|amen|ojcze niebieski|ojcze|oglaszamy|oglaszam|deklarujemy|duch* swiet*|dziekujemy ci|dziekuje ci|dzieki ci',
    talk: 'dzien dobry|dobry wieczor|witam*|witaj*|serdecznie|po raz pierwszy|pierwszy raz|gosci*|ogloszeni*|urodzin*|rocznic*|program*|spotkani*|zebrani*|sobot*|piatek|piatku|godzini*|porzadkow*|kopert*|online|platform*|rejestr*|zapisy|budzet*|dziesiecin*|darowizn*|kolekt*|usiasc|usiadzcie|brawa|oklask*|wstan*|prosze|chor|dziekuje|dziekujemy',
    word: 'biblia mowi|bibli[aiey]*|pism[oaie]*|rozdzial*|werset*|wiersz*|ksieg*|otworz*|tekst*|przeslani*|poselstw*|tytul*|temat*|kazani*|glosi*|glosz*|punkt*|numer (?:jeden|dwa|trzy)|po pierwsze|po drugie|po trzecie|umilowani|posluchaj*|sluchajcie|histori*|kosciol*|zbor*',
    close: 'laska (?:naszego )?pana|spolecznosc ducha|blogoslawienstwo (?:koncowe|apostolskie)|idzcie w pokoju|niech (?:was |cie )?(?:bog|pan) (?:was |cie )?blogoslawi|blogoslawione[jg]o? (?:tygodnia|niedzieli|dnia)|dobrego tygodnia|do zobaczenia|do widzenia|za tydzien|przyszl* tygodniu|nastepn* niedziel*|drugie nabozenstwo|zakoncz*|na wieki wiekow|pastor*|ksiadz',
    thanks: 'dziekczynieni*|taniec|tancz*|swietujmy|swietowa*|podejdzcie do przodu|styczni*|lut(?:y|ego|ym)|mar(?:zec|ca|cu)|kwie(?:cien|tnia|tniu)|czerw(?:iec|ca|cu)|lip(?:iec|ca|cu)|sierp(?:ien|nia|niu)|wrze(?:sien|snia|sniu)|pazdziernik*|listopad*|grud(?:zien|nia|niu)',
    specials: 'urodzin*|rocznic*|slub*|malzen*|blogoslawienstwo dziec*|niemowl*|noworod*|jubilat*|chrzest|chrzt*',
    greet: 'dzien dobry|dobry wieczor|chwala (?:panu|bogu)|niech bedzie pochwalony|szczesc boze|modlmy sie|pomodlmy sie|pochylmy|sklonmy|powstanmy|prosze (?:wstac|usiasc|o powstanie)|wstanmy|wstancie|usiadzcie|mozemy usiasc|mozecie usiasc|witam*|witajcie',
    letUsPray: 'modlmy sie|pomodlmy sie|(?:pochylmy|sklonmy) (?:nasze )?glowy|powstanmy do modlitwy',
    openBibles: '(?:otworzcie|otworzmy|wezcie) (?:swoje |wasze |nasze )?bibli[ea]|nasz (?:dzisiejszy )?tekst',
    sermon: '(?:tytul|temat) (?:mojego |dzisiejszego |tego )*(?:kazania|przeslania|poselstwa)|kazani[aeu]*|glosic',
    applause: '(?:brawa|oklaski) dla (?:pana|boga|jezusa)|wielbijcie go|uwielbiajmy go',
    thanksgiving: 'czas dziekczynienia|nabozenstwo dziekczynne|ofiara dziekczynna|(?:zapraszam|prosze) chor',
    welcome: '(?:witam|witaj)* .{0,40}(?:kosciele|zborze|nabozenstwie|domu)|po raz pierwszy (?:u nas|z nami|tutaj)|ogloszenia|ogloszen',
    testimony: 'swiadectw*',
    offering: 'kolekt[aeyi]*|dziesiecin*|zbiorka|zbieramy ofiar*|czas (?:na )?ofiar*',
    closing: 'blogoslawienstwo (?:koncowe|apostolskie)|laska (?:naszego )?pana (?:naszego )?jezusa|idzcie w pokoju|do zobaczenia (?:za tydzien|w przyszl*|w niedziel*)',
    occasion: 'blogoslawienstwo dziec*|wszystkiego najlepszego|rocznic* slubu|sto lat',
    song: 'zaspiewajmy|spiewajmy|spiewajcie (?:ze mna|z nami|razem)|pomozcie nam (?:z|w) tej piesni',
    address: 'ojcze|panie(?! i panowie)|boze|jezu|jezus|chryste|duchu swiety|wszechmogacy|jehowo',
    petition: 'prosimy (?:cie|ciebie)|prosze cie|modlimy sie|dziekujemy|oglaszamy|deklarujemy|przyjmujemy|odrzucamy|rozkazujemy|blagamy|pozwol|daj|udziel|zeslij|uzdrow*|uwolnij|odnow|otworz|zamknij|zniszcz|zlam|nawiedz|pamietaj|przebacz*|blogoslaw*|chron|ustanow|niech',
    instruction: 'wstanmy|wstancie|powstanmy|usiadzcie|podniescie|powiedzcie|powtarzajcie za mna|otworzcie|klaszczcie|krzyknijcie|spojrzcie|odwroccie',
    response: 'amen|alleluja|chwala bogu|chwala panu|dziekuje jezu|dzieki ci panie|tak panie|niech sie tak stanie'
  },
  ro: {
    pray: 'sa ne rugam|ne rugam|ma rog|rugaciun*|rugati-va|numele (?:lui|domnului) (?:isus|iisus)|amin|tatal? ceresc|tatal nostru|tata|declaram|proclamam|decretam|duhul?u?i? sfant|duhului sfant|multumim (?:doamne|isuse|tata)|iti (?:multumim|multumesc)|te (?:laudam|binecuvantam)',
    talk: 'buna dimineata|buna ziua|buna seara|bun venit|bine ati venit|prima data|prima oara|vizitator*|oaspeti*|musafir*|anunt*|zi(?:ua)? de nastere|aniversar*|program*|intalnir*|sedint*|sambat*|vineri|ora|orele|plic*|online|platform*|inscri*|inregistr*|departament*|buget*|colect[aei]*|darnicie*|zeciuial*|donati*|luati loc|asezati-va|puteti sta jos|aplauz*|aplaud*|in picioare|va rog|corul|cor|multumesc|va multumesc',
    word: 'biblia spune|bibli[aei]*|scriptur*|capitol*|verset*|cartea|deschideti|sa deschidem|textul|mesaj*|titlul|tema|predic*|punct*|numarul (?:unu|doi|trei)|in primul rand|in al doilea rand|in al treilea rand|preaiubit*|ascultati|povest*|istori*|biseric*',
    close: 'harul domnului nostru|impartasirea (?:sfantului duh|duhului sfant)|binecuvantarea (?:finala|apostolica)|(?:mergeti|duceti-va) in pace|(?:dumnezeu|domnul) sa va binecuvanteze|o (?:saptamana|zi|duminica|dupa-amiaza) (?:binecuvantat*|frumoas*|bun*)|ne vedem|la revedere|saptamana viitoare|duminica viitoare|al doilea serviciu|incheier*|in vecii vecilor|pastor*|preot*',
    thanks: 'multumire*|multumiri*|dans*|sarbator*|celebr*|veniti in fata|ianuarie|februarie|martie|aprilie|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie',
    specials: 'zi(?:ua)? de nastere|aniversar*|nunt*|casatori*|binecuvantarea copi*|dedicare*|bebelus*|nou-nascut*|botez*|sarbatorit*',
    greet: 'buna dimineata|buna ziua|buna seara|slava (?:domnului|lui dumnezeu)|laudat sa fie domnul|pacea domnului|sa ne (?:rugam|plecam|ridicam)|ridicati-va|in picioare|luati loc|puteti lua loc|asezati-va|puteti sta jos|bun venit|bine ati venit',
    letUsPray: 'sa ne rugam|sa ne plecam (?:capetele|capul)|in numele lui (?:isus|iisus) ne rugam',
    openBibles: 'deschideti (?:va rog )?(?:bibliile|biblia)|sa deschidem (?:bibliile|biblia|scriptura)|luati bibliile|textul nostru (?:de astazi|de azi)',
    sermon: '(?:titlul|tema) (?:mesajului|predicii)|mesajul (?:meu )?(?:de astazi|de azi)|predic*',
    applause: 'aplauze pentru (?:domnul|dumnezeu|isus)|sa-l aplaudam pe (?:domnul|dumnezeu|isus)|laudati-l',
    thanksgiving: 'moment(?:ul)? de multumire|jertfa de multumire|serviciu(?:l)? de multumire|(?:invit|chem) corul',
    welcome: 'bun venit (?:in|la) .{0,30}(?:biserica|casa|serviciu*|adunare*)|bine ati venit|pentru prima (?:data|oara)|vizitatori*|anunturi*',
    testimony: 'marturi[eia]*',
    offering: 'colect[aei]|darnicie*|zeciuial*',
    closing: 'binecuvantarea (?:finala|apostolica)|harul domnului nostru (?:isus|iisus)|(?:mergeti|duceti-va) in pace|ne vedem (?:saptamana|duminica) viitoare|pe duminica viitoare',
    occasion: 'binecuvantarea copi*|la multi ani|aniversarea casatoriei|botezul',
    song: 'sa cantam|cantati (?:cu mine|cu noi|impreuna)|ajutati-ne cu aceasta cantare',
    address: 'doamne|tata|dumnezeule|dumnezeu|isuse|isus|hristoase|hristos|duhule sfinte|atotputernic*|iehova',
    petition: 'te rugam|te rog|iti (?:multumim|cerem)|ne rugam|declaram|proclamam|primim|respingem|poruncim|da-ne|trimite|vindeca*|elibereaza*|restaureaza|deschide|inchide|distruge|rupe|cerceteaza|adu-ti aminte|iarta*|binecuvanteaza*|protejeaza*|ocroteste|intareste|ingaduie',
    instruction: 'ridicati-va|sa ne ridicam|luati loc|asezati-va|ridicati mainile|spuneti|repetati dupa mine|deschideti|aplaudati|strigati|priviti|intoarceti-va',
    response: 'amin|aleluia|slava domnului|slava lui dumnezeu|multumesc isuse|multumesc doamne|da doamne|asa sa fie'
  },
  ru: {
    pray: 'помолимся|молимся|молюсь|молиться|молитв*|во имя иисуса|именем иисуса|имя иисуса|аминь|небесный отец|отец небесный|отче|отец|(?:провозглашаем|провозглашаю)|свят[а-я]* дух*|дух[а-я]* свят*|спасибо (?:господи|иисус|отец)|благодарим тебя|благодарю тебя',
    talk: 'доброе утро|добрый день|добрый вечер|добро пожаловать|приветству*|впервые|первый раз|гост[иейямх]*|объявлени*|день рождения|днем рождения|годовщин*|юбиле*|программ*|встреч[аиуей]*|собрани*|суббот*|пятниц*|часов|конверт*|онлайн|платформ*|регистр*|запишитесь|отдел*|бюджет*|приношени*|пожертвовани*|десятин*|садитесь|присаживайтесь|аплодисмент*|похлопа*|встаньте|встанем|пожалуйста|хор|спасибо',
    word: 'библия говорит|библи[яиюей]*|писани[еяюи]*|глав[аеуы]|стих*|книг[аеуи]|откройте|откроем|текст*|послани*|проповед*|тем[аеуы]|названи*|пункт*|номер (?:один|два|три)|во-первых|во-вторых|в-третьих|возлюбленн*|послушайте|слушайте|истори[яюие]*|церк*',
    close: 'благодать господа|общение святого духа|апостольское благословение|идите с миром|да благословит (?:вас|тебя)|бог благословит|благословит вас|(?:хорошей|благословенной|доброй) недели|хорошего (?:дня|воскресенья)|до свидания|до встречи|увидимся|на следующей неделе|в следующее воскресенье|второе служение|завершени*|во веки веков|пастор*|священник*',
    thanks: 'благодарени*|танц*|праздн*|выходите вперед|январ*|феврал*|март|марта|марте|апрел*|июн[ьяе]|июл[ьяе]|август*|сентябр*|октябр*|ноябр*|декабр*',
    specials: 'д(?:ень|нем|ня) рождения|годовщин*|юбиле*|свадьб*|брак*|благословение (?:ребенка|детей|младенца)|младен*|малыш*|новорожден*|именинник*|крещени*',
    greet: 'доброе утро|добрый день|добрый вечер|слава (?:господу|богу)|помолимся|склоним|преклоним|встанем|встаньте|прошу (?:встать|садиться|сесть)|садитесь|присаживайтесь|можете (?:садиться|сесть|присесть)|добро пожаловать|приветству*',
    letUsPray: 'помолимся|склоним (?:наши )?головы|встанем (?:на|для) молитв*',
    openBibles: '(?:откройте|откроем|возьмите) (?:ваши |свои |наши )?библи[июя]|наш (?:сегодняшний )?текст',
    sermon: '(?:тема|название) (?:моей |сегодняшней |этой |нашей )*проповеди|проповед[ьиую]*',
    applause: 'аплодисменты (?:господу|богу|иисусу)|похлопаем (?:господу|богу|иисусу)|поклонимся ему',
    thanksgiving: '(?:время|служение|жертва) благодарения|приглаша(?:ю|ем) хор',
    welcome: 'добро пожаловать (?:в|на) .{0,30}(?:церк|дом|служени|собрани)*|(?:впервые|первый раз) (?:у нас|здесь|с нами|пришли)|объявлени*',
    testimony: 'свидетельств*',
    offering: 'приношени*|пожертвовани*|десятин*',
    closing: 'благодать господа нашего|апостольское благословение|идите с миром|до следующего воскресенья|увидимся (?:на следующей неделе|в следующее воскресенье)',
    occasion: 'благословение (?:ребенка|детей|младенца)|с днем рождения|годовщин* свадьбы',
    song: 'давайте (?:споем|петь|пропоем|прославим)|споем|пойте (?:со мной|с нами|вместе)|воспоем|помогите нам с этой песней',
    address: 'отче|отец|господи|господь|боже|бог|иисусе|иисус|христос|дух святой|святой дух|всемогущий|иегова|авва',
    petition: '(?:просим|прошу|молим|молимся|благодарим|провозглашаем|принимаем|отвергаем|повелеваем)|позволь|даруй|дай|пошли|исцели*|освободи*|восстанови|открой|закрой|разрушь|сокруши|посети|вспомни|помяни|прости*|благослови*|защити*|сохрани*|утверди|да будет|пусть',
    instruction: 'встаньте|встанем|садитесь|поднимите|скажите|повторяйте за мной|откройте|похлопа*|воскликните|посмотрите|повернитесь',
    response: 'аминь|аллилуйя|слава богу|слава господу|спасибо иисус|спасибо господи|да господи|да будет так'
  },
  ko: {
    pray: '기도|예수님?의? ?이름|이름으로|아멘|하나님 아버지|하늘에 계신|아버지|선포합|성령|주님 감사|감사드립니다|간구',
    talk: '좋은 아침|안녕하|환영|처음 (?:오|나|방문)|새가족|새신자|방문자|손님|광고|생일|기념일|주년|프로그램|모임|토요일|금요일|오전|오후|안내위원|봉투|온라인|플랫폼|등록|신청|부서|예산|봉헌|헌금|십일조|기부|앉으|앉아|박수|일어나|일어서|성가대|찬양대|바랍니다|고맙습니다|감사합니다',
    word: '성경|\\d+ ?장|\\d+ ?절|본문|펴시|펴서|제목|주제|설교|첫째|둘째|셋째|(?:첫|두|세) ?번째|포인트|사랑하는 (?:성도|여러분)|들으|이야기|교회|말씀',
    close: '주 예수 그리스도의 은혜와|축도|평안히|축복합니다|(?:복된|좋은|행복한) (?:한 ?주|하루|주일|주말)|다음 ?주|(?:2부|이부) 예배|마치겠|폐회|영원토록|영원무궁|목사님',
    thanks: '감사절|추수감사|감사 ?예배|감사 ?헌금|춤|축하|앞으로 나|(?<!\\d)(?:1|2|3|4|6|7|8|9|10|11|12)월',
    specials: '생일|기념일|주년|헌아|유아세례|세례|결혼|신랑|신부|아기|신생아|돌잔치|백일',
    greet: '좋은 아침|안녕하|할렐루야|주님을 찬양|기도하시겠|기도합시다|기도하겠|머리 ?숙여|고개 ?숙여|일어나|일어서|앉으시|앉아 ?주|환영',
    letUsPray: '기도합시다|기도하시겠습니다|기도하겠습니다|(?:다 ?같이|함께) 기도|(?:머리|고개) ?숙여',
    openBibles: '성경(?:책)?을? ?(?:펴|찾)|오늘(?:의)? 본문|본문 ?말씀',
    sermon: '(?:설교|말씀)(?:의)? ?제목|설교',
    applause: '(?:하나님|주님)께 (?:큰 )?(?:영광의 )?박수|경배합시다',
    thanksgiving: '추수감사|감사 ?헌금|감사 ?예배',
    welcome: '교회에 오신|환영합니다|처음 (?:오신|나오신|방문)|새가족|광고',
    testimony: '간증',
    offering: '헌금|봉헌|십일조',
    closing: '축도|주 예수 그리스도의 은혜와|평안히 (?:가|돌아)|다음 ?주(?:일)?에 (?:뵙|만나)',
    occasion: '헌아식|유아세례|생일 ?축하|결혼 ?기념',
    song: '찬송하시겠습니다|찬송가 ?\\d+|찬양하시겠습니다|(?:함께|같이) (?:찬양|찬송|노래)|찬양합시다|찬송합시다|노래합시다',
    address: '하나님|아버지|주님|주여|예수님|예수|그리스도|성령|전능하신|여호와',
    petition: '주시옵소서|주옵소서|하옵소서|주소서|간구합니다|기도합니다|구합니다|선포합니다|감사합니다|감사드립니다|원합니다',
    instruction: '일어나|일어서|앉으|앉아|손을 들|따라 ?하|고백합시다|펴시|박수|외칩시다',
    response: '아멘|할렐루야|하나님께 영광|감사합니다 주님|주여|영광'
  },
  zh: {
    pray: '祷告|祈祷|耶稣的?(?:圣)?名|阿们|天父|父神|父啊|宣告|圣灵|谢谢(?:主|你主|耶稣)|感谢(?:主|你)|我们求',
    talk: '早安|早上好|下午好|晚上好|欢迎|第一次|访客|来宾|新朋友|报告|通知|生日|周年|节目|聚会|会议|(?:星期|周|礼拜)[五六]|上午|下午|招待|信封|线上|网上|平台|登记|报名|部门|预算|奉献|十分之一|捐|鼓掌|掌声|起立|站起来|请|诗班|谢谢',
    word: '圣经|经文|经上|第 ?[0-9一二三四五六七八九十百]+ ?[章节]|翻开|翻到|打开|信息|题目|主题|讲道|证道|传讲|第[一二三]点|第一|第二|第三|亲爱的|弟兄姊妹|弟兄姐妹|故事|教会',
    close: '主耶稣基督的恩(?:惠|典)|圣灵的(?:感动|交通)|祝祷|平安回|(?:神|上帝|主)赐福|(?:蒙福|美好|愉快)的?(?:一周|一天|主日)|下(?:周|星期|礼拜|主日)|再见|第二堂|散会|直到永远|永永远远|牧师',
    thanks: '感恩(?:节|崇拜|见证|奉献)?|跳舞|舞蹈|庆祝|到前面来|上前来|(?<![0-9])(?:1|2|3|4|6|7|8|9|10|11|12)月|[一二三四六七八九十]月',
    specials: '生日|周年|奉献礼|(?:婴儿|孩童)奉献|婚礼|结婚|新人|婴儿|宝宝|新生儿|寿星|洗礼|受洗',
    greet: '早安|早上好|下午好|晚上好|平安|赞美主|感谢主|哈利路亚|我们(?:一起|一同|同心|来)*祷告|低头|请(?:大家)?(?:起立|站|坐)|起立|站起来|欢迎',
    letUsPray: '(?:我们|让我们|请大家|请)(?:一起|一同|同心|来|大家)*(?:低头)?祷告|低头祷告|同心祷告',
    openBibles: '(?:打开|翻开|翻到)(?:你们的|您的|我们的)?圣经|今天的经文|请(?:大家)?翻到',
    sermon: '(?:讲道|信息|证道)的?(?:题目|主题)|讲道|证道',
    applause: '掌声归给|荣耀归给(?:主|神)',
    thanksgiving: '感恩(?:时间|崇拜|奉献)|(?:有)?请诗班',
    welcome: '欢迎(?:大家|各位|你们|您)?(?:来到|参加|光临)|第一次(?:来|参加)|新朋友|访客|(?:家事)?报告',
    testimony: '见证',
    offering: '奉献|十分之一',
    closing: '祝祷|主耶稣基督的恩(?:惠|典)|平安回(?:去|家)|下(?:周|星期|礼拜|主日)再见|散会',
    occasion: '(?:婴儿|孩童)奉献|奉献礼|生日快乐|结婚周年',
    song: '我们(?:一起|一同|来)*(?:唱|歌唱|颂唱)|一起唱|跟我(?:一起)?唱|同声歌唱|唱这首',
    address: '天父|父神|父啊|主啊|主耶稣|耶稣|基督|圣灵|神啊|上帝|耶和华|全能',
    petition: '求(?:你|您|主|神)|我们(?:求|祷告|祈求|感谢|宣告|领受|拒绝|奉)|祈求|恳求|赐(?:给|下)|医治|释放|恢复|拆毁|赦免|饶恕|祝福|保护|保守|供应|坚固',
    instruction: '起立|站起来|坐下|请坐|举(?:起|手)|跟我(?:说|念)|请说|一起说|翻开|打开圣经|鼓掌|呼喊|转向',
    response: '阿们|哈利路亚|荣耀归(?:给)?(?:主|神)|谢谢耶稣|感谢主|是的主'
  },
  ja: {
    pray: '祈り|祈って|祈る|イエス(?:様|さま|・キリスト)?の?(?:御名|み名|お名前|名)|御名によって|アーメン|天のお?父|父なる神|お父様|宣言します|聖霊|感謝します',
    talk: 'おはよう|こんにちは|こんばんは|ようこそ|歓迎|初めて|はじめて|報告|お知らせ|誕生日|記念日|周年|プログラム|集会|会議|土曜|金曜|午前|午後|時から|案内係|封筒|オンライン|登録|申し込み|部門|予算|献金|十分の一|什一|寄付|お座り|着席|拍手|起立|お立ち|お願いします|聖歌隊|ありがとう',
    word: '聖書|みことば|御言葉|[0-9一二三四五六七八九十百]+ ?章|[0-9一二三四五六七八九十百]+ ?節|開き|開いて|箇所|メッセージ|題名|説教|テーマ|主題|ポイント|第[一二三]に|[一二三]つ目|愛する(?:皆さん|兄弟)|聞いて|物語|教会',
    close: '主イエス・?キリストの恵み|聖霊の交わり|祝祷|祝福(?:が|され)|平安のうちに|(?:良い|祝福された|素晴らしい)(?:一週間|一日|主日)|来週|次の日曜|第二礼拝|閉会|とこしえに|牧師',
    thanks: '感謝(?:祭|礼拝|の時)|収穫感謝|踊り|ダンス|お祝い|前に(?:出て|お進み|来て)|(?<![0-9])(?:1|2|3|4|6|7|8|9|10|11|12)月|[一二三四六七八九十]月',
    specials: '誕生日|記念日|周年|献児式|幼児祝福|結婚|新郎|新婦|赤ちゃん|新生児|七五三|洗礼|バプテスマ',
    greet: 'おはよう|こんにちは|こんばんは|主を賛美|ハレルヤ|祈りましょう|お祈りしましょう|頭を(?:垂れ|下げ)|起立|お立ち|立ちましょう|お座り|着席|ようこそ|歓迎',
    letUsPray: 'お?祈り(?:し|いたし)?ましょう|(?:共に|一緒に)お?祈り|頭を(?:垂れ|下げ)',
    openBibles: '聖書を(?:お)?開|お開きください|今日の(?:聖書)?(?:箇所|本文|みことば|御言葉)',
    sermon: '(?:説教|メッセージ)の?(?:題|タイトル)|説教',
    applause: '(?:主|神様|イエス様)に(?:大きな)?拍手|主をほめたたえ',
    thanksgiving: '感謝(?:の時|礼拝|献金)|聖歌隊(?:の|を)(?:賛美|お招き|お迎え)',
    welcome: 'ようこそ|初めて(?:来|お越し|の方)|お知らせ|報告',
    testimony: '証し|あかし',
    offering: '献金|十分の一|什一',
    closing: '祝祷|主イエス・?キリストの恵み|また来週|来週(?:も)?お会い|平安のうちに',
    occasion: '献児式|幼児祝福式|お?誕生日おめでとう|結婚記念',
    song: '(?:賛美|歌い|讃美)(?:し)?ましょう|(?:一緒に|共に)(?:歌|賛美)|(?:讃美歌|賛美歌|聖歌) ?第?[0-9]+',
    address: '天のお?父|父なる神|お父様|主よ|主イエス|イエス|キリスト|聖霊|神様|神よ|全能',
    petition: '(?:して|守って|癒して|いやして|赦して|与えて|導いて|助けて|注いで|開いて|覚えて)(?:ください|下さい)|ますように|求めます|祈ります|感謝します|感謝いたします|宣言します',
    instruction: '起立|立ちましょう|お立ち|お座り|着席|手を(?:上げ|挙げ)|(?:続いて|一緒に)言|言いましょう|拍手|ご覧',
    response: 'アーメン|ハレルヤ|主に栄光|栄光|主よ感謝|はい主よ'
  },
  vi: {
    pray: 'cau nguyen|nhan danh (?:duc )?(?:chua )?(?:gie-?xu|gie-?su|jesus)|danh (?:duc )?chua|a-men|amen|lay cha|cha oi|cha thien thuong|cha tren troi|tuyen bo|duc thanh linh|(?:cam on|ta on|cam ta) (?:chua|cha|ngai)',
    talk: 'chao buoi (?:sang|chieu|toi)|kinh chao|chao mung|lan dau|khach|than huu|thong bao|sinh nhat|ky niem|chuong trinh|buoi (?:hop|nhom)|thu (?:bay|sau)|gio (?:sang|chieu|toi)|ban tiep tan|phong bi|truc tuyen|dang ky|ghi danh|ban nganh|ngan sach|dang hien|tien dang|phan muoi|quyen gop|ngoi xuong|moi ngoi|vo tay|dung (?:len|day)|xin vui long|lam on|ban hat|cam on',
    word: 'kinh thanh|loi chua|chuong|cau \\d+|sach|giong ra|phan doan|su diep|tua de|chu de|de tai|bai giang|giang|diem thu|thu nhat|thu hai|thu ba|yeu dau|lang nghe|cau chuyen|hoi thanh',
    close: 'an dien cua (?:duc )?chua|su thong cong cua (?:duc )?thanh linh|chuc phuoc|(?:di|ra ve) binh an|chua ban phuoc|(?:tuan le|tuan|ngay) (?:phuoc hanh|tot lanh|binh an|vui ve)|hen gap lai|tam biet|tuan (?:toi|sau)|chua nhat (?:toi|tuan sau)|buoi nhom thu hai|ket thuc|be mac|doi doi|muc su',
    thanks: '(?:le|gio) (?:ta on|cam ta)|nhay mua|an mung|ky niem|len phia truoc|thang (?:gieng|hai|ba|tu|sau|bay|tam|chin|muoi|chap|\\d+)',
    specials: 'sinh nhat|ky niem|dang con|hon le|dam cuoi|ket hon|vo chong|em be|tre so sinh|bap-?tem',
    greet: 'chao buoi (?:sang|chieu|toi)|kinh chao|ngoi khen chua|ha-?le-?lu-?gia|(?:cung|hay) (?:nhau )?cau nguyen|cui dau|moi (?:hoi thanh |quy vi |tat ca )*(?:dung|ngoi|cui)|dung (?:len|day)|chao mung',
    letUsPray: '(?:chung ta|hay) (?:cung |hay |nhau )*cau nguyen|cui dau',
    openBibles: '(?:mo|giong) kinh thanh|(?:phan|doan) kinh thanh (?:hom nay|sang nay)',
    sermon: '(?:tua de|chu de|de tai) (?:cua )?(?:bai giang|su diep|bai hoc)|bai giang',
    applause: 'vo tay (?:ngoi khen|ton vinh) chua|mot trang phao tay',
    thanksgiving: '(?:gio|le|dang hien) ta on|moi ban hat',
    welcome: 'chao mung .{0,40}(?:hoi thanh|nha tho|buoi nhom|nha chua|den voi)|lan dau (?:tien )?(?:den|tham du)|than huu|thong bao',
    testimony: 'lam chung|loi chung',
    offering: 'dang hien|tien dang|phan muoi',
    closing: 'chuc phuoc|an dien cua (?:duc )?chua (?:gie-?xu|gie-?su|jesus)|ra ve binh an|hen gap lai|chua nhat (?:toi|tuan sau)',
    occasion: 'dang con|chuc mung sinh nhat|ky niem ngay cuoi',
    song: '(?:chung ta|hay) (?:cung |hay |nhau )*(?:hat|ca ngoi|ton vinh)|hat (?:cung|voi) (?:toi|chung toi)|cat tieng (?:hat|ca)|thanh ca so',
    address: 'lay cha|cha oi|lay chua|chua oi|duc chua troi|gie-?xu|gie-?su|jesus|duc thanh linh|dang toan nang|gie-?ho-?va',
    petition: 'xin (?:chua|cha|ngai|hay|ban|cho|tha|gin|giup)|chung (?:con|toi) (?:cau|xin|cam|ta|tuyen|nai)|nguyen (?:xin|chua)|cau xin|nai xin|cam ta|ta on',
    instruction: 'dung (?:len|day)|ngoi xuong|gio tay|hay noi|noi theo toi|lap lai|mo kinh thanh|vo tay|hay nhin|quay sang',
    response: 'a-men|amen|ha-?le-?lu-?gia|vinh hien (?:thuoc )?(?:ve )?chua|cam on chua|cam ta chua|da chua'
  },
  id: {
    pray: 'berdoa*|doa|dalam nama (?:tuhan )?yesus|nama yesus|amin|bapa (?:di|yang di) sorga|bapa (?:di|yang di) surga|bapa surgawi|bapa|kami (?:menyatakan|mendeklarasikan|memohon|bersyukur)|roh kudus|terima kasih (?:tuhan|yesus|bapa)',
    talk: 'selamat (?:pagi|siang|sore|malam|datang)|pertama kali|tamu|pengunjung|pengumuman|warta|ulang tahun|hari jadi|program*|acara|pertemuan|rapat|sabtu|jumat|pukul|jam|amplop|online|daring|pendaftaran|mendaftar|daftar*|departemen|anggaran|persembahan|perpuluhan|donasi|sumbangan|duduk|tepuk tangan|berdiri|tolong|mohon|paduan suara|terima kasih',
    word: 'alkitab|firman|pasal|ayat|kitab|buka|teks|pesan|judul|tema|khotbah*|kotbah*|berkhotbah|poin*|nomor (?:satu|dua|tiga)|pertama|kedua|ketiga|yang terkasih|dengarkan|cerita*|kisah|gereja',
    close: '(?:kasih karunia|anugerah) tuhan (?:kita )?yesus|persekutuan roh kudus|doa berkat|berkat penutup|(?:pergilah|pulang) dalam damai|tuhan (?:yesus )?memberkati|minggu yang (?:diberkati|indah)|sampai (?:jumpa|bertemu)|minggu depan|ibadah kedua|penutup*|selama-lamanya|pendeta|gembala',
    thanks: '(?:pe)?n?g?ucapan syukur|syukuran|menari*|tarian|merayakan|perayaan|maju ke depan|januari|februari|maret|april|juni|juli|agustus|september|oktober|november|desember',
    specials: 'ulang tahun|hari jadi|penyerahan anak|pernikahan|menikah|pengantin|bayi|baptis*',
    greet: 'selamat (?:pagi|siang|sore|malam|datang)|shalom|salom|syalom|puji tuhan|haleluya|mari (?:kita )?(?:berdoa|berdiri|bangkit|duduk)|(?:me)?n?undukkan kepala|sila[h]?kan (?:berdiri|duduk)|bangkit berdiri',
    letUsPray: 'mari (?:kita )?(?:semua |bersama |bersama-sama )?berdoa|kita berdoa|(?:me)?n?undukkan kepala|bersatu dalam doa',
    openBibles: '(?:buka|membuka|bukalah) alkitab|bacaan (?:alkitab|firman) (?:hari ini|kita)|teks kita',
    sermon: '(?:judul|tema) (?:khotbah|kotbah|firman|pesan)|khotbah*|kotbah*|berkhotbah',
    applause: '(?:tepuk tangan|kemuliaan) (?:buat|untuk|bagi) (?:tuhan|yesus)|sembah dia',
    thanksgiving: '(?:pe)?n?g?ucapan syukur|persembahan syukur|(?:mengundang|undang) paduan suara',
    welcome: 'selamat datang di .{0,30}(?:gereja|ibadah|rumah)|pertama kali (?:datang|hadir|beribadah)|pengumuman|warta jemaat',
    testimony: 'kesaksian*',
    offering: 'persembahan|perpuluhan',
    closing: 'doa berkat|(?:kasih karunia|anugerah) tuhan (?:kita )?yesus|(?:pergilah|pulang) dalam damai|sampai (?:jumpa|bertemu) minggu depan',
    occasion: 'penyerahan anak|selamat ulang tahun|ulang tahun pernikahan',
    song: 'mari (?:kita )?(?:semua |bersama |bersama-sama )?(?:menyanyi*|bernyanyi|naikkan|memuji|nyanyikan)|(?:nyanyi|nyanyikan|bernyanyi) bersama|kita (?:nyanyikan|menyanyikan|naikkan)|kidung jemaat',
    address: 'bapa|tuhan|allah|yesus|kristus|roh kudus|mahakuasa|yehova',
    petition: '(?:kami|saya) (?:mohon|memohon|meminta|berdoa|bersyukur|menyatakan|menerima|menolak|memerintahkan|berterima kasih)|biarlah|kiranya|berikan*|berilah|kirim*|sembuhkan*|bebaskan*|pulihkan*|bukalah|hancurkan*|patahkan*|ingatlah|ampuni*|berkati*|lindungi*|teguhkan*',
    instruction: 'mari (?:kita )?(?:berdiri|duduk)|sila[h]?kan (?:berdiri|duduk)|angkat tangan*|katakan|ulangi|ikuti saya|buka alkitab|tepuk tangan|lihat|berpaling',
    response: 'amin|haleluya|puji tuhan|terima kasih yesus|terima kasih tuhan|ya tuhan|kemuliaan bagi tuhan'
  },
  tl: {
    pray: "manalangin|nananalangin|nanalangin|panalangin*|dalangin|pangalan ni (?:hesus|jesus|jesucristo)|amen|ama namin|ama|ipinapahayag|idinedeklara|banal na espiritu|espiritu santo|salamat (?:po )?(?:panginoon|hesus|jesus|ama)|let us pray|let's pray|we pray|holy spirit|father",
    talk: 'magandang (?:umaga|hapon|gabi)|maligayang pagdating|welcome|unang beses|first time|bisita*|anunsyo*|patalastas|announcements?|kaarawan|birthdays?|anibersaryo*|anniversar*|programa*|program|pulong|meeting|sabado|biyernes|saturday|friday|ushers?|online|platform|magparehistro|register*|departamento|badyet|budget|kaloob|handog|ikapu|tithes?|offering|donasyon|donat*|maupo|umupo|palakpak*|tumayo|please|pakiusap|koro|choir|salamat|thank you',
    word: 'bibliya|biblia|kasulatan|kabanata|talata|bersikulo|aklat|buksan|buklatin|teksto|mensahe*|pamagat|paksa|sermon|pangangaral|punto*|pangalawa|pangatlo|ikalawa|ikatlo|minamahal|makinig|pakinggan|kwento|kuwento|simbahan|iglesia|church|bible|scriptures?|chapters?|verses?|message|title|preach*',
    close: 'biyaya ng (?:ating )?panginoong?|pakikisama ng (?:banal na )?espiritu|bendisyon|benediction|humayo|pagpalain (?:kayo|tayo|nawa)|god bless|(?:pinagpalang|magandang) (?:linggo|araw)|hanggang sa muli|susunod na linggo|ikalawang gawain|pagtatapos|magpakailanman|see you|next (?:week|sunday)|pastor*',
    thanks: 'pasasalamat|thanksgiving|sayaw*|sumayaw|ipagdiwang|pagdiriwang|celebrat*|lumapit sa harap|enero|pebrero|marso|abril|hunyo|hulyo|agosto|setyembre|oktubre|nobyembre|disyembre|january|february|march|april|june|july|august|september|october|november|december',
    specials: 'kaarawan|birthdays?|anibersaryo*|anniversar*|dedikasyon|dedicat*|kasal|ikinasal|mag-asawa|wedding|sanggol|baby|bautismo|binyag|celebrants?',
    greet: "magandang (?:umaga|hapon|gabi)|good (?:morning|afternoon|evening)|purihin|praise the lord|manalangin (?:po )?tayo|tayo (?:po )?(?:ay )?(?:manalangin|tumayo|yumuko)|yumuko|tumayo (?:po )?(?:tayo|kayo)|umupo|maupo|please (?:stand|be seated|rise)|let us pray|let's pray|maligayang pagdating|welcome",
    letUsPray: "manalangin (?:po )?tayo|tayo (?:po )?(?:ay )?manalangin|yumuko (?:po )?tayo|let us pray|let's pray",
    openBibles: 'buksan (?:po )?(?:natin |ninyo )?(?:ang )?(?:ating |inyong )?(?:mga )?bibli[ya]*|open your bibles?|ang ating teksto',
    sermon: '(?:pamagat|paksa) ng (?:aking |ating )?(?:mensahe|sermon)|title of (?:my|the) (?:message|sermon)|pangangaral',
    applause: 'palakpakan (?:po )?(?:natin )?ang (?:panginoon|diyos)|sambahin siya|purihin siya',
    thanksgiving: '(?:oras|handog) ng pasasalamat|tinatawag (?:ko|namin) ang (?:koro|choir)|thanksgiving (?:offering|time)',
    welcome: 'maligayang pagdating sa|welcome (?:po )?(?:sa|to)|unang beses|first[- ]time|anunsyo|announcements?|patalastas',
    testimony: 'patotoo*|testimon*',
    offering: 'ikapu|mga handog|pagkakaloob|offering|tithes?',
    closing: 'bendisyon|benediction|biyaya ng (?:ating )?panginoong? (?:hesus|jesus|jesucristo)|humayo|sa susunod na linggo|see you next',
    occasion: 'dedikasyon ng|baby dedication|maligayang kaarawan|happy birthday|anibersaryo ng kasal|wedding anniversar*',
    song: "umawit (?:po )?tayo|awitin (?:po )?natin|kantahin (?:po )?natin|sabayan|let us sing|let's sing|sing with",
    address: 'ama|panginoon|diyos|hesus|jesus|kristo|cristo|banal na espiritu|espiritu santo|makapangyarihan*|jehovah|father|lord|god',
    petition: 'hinihiling|idinadalangin|nananalangin|dumadalangin|nagpapasalamat|ipinapahayag|tinatanggap|nawa|bigyan|ipagkaloob|pagalingin|palayain|ibalik|buksan|sirain|dalawin|alalahanin|patawarin|pagpalain|ingatan|protektahan|patatagin|we (?:ask|pray|declare|thank)',
    instruction: 'tumayo|umupo|maupo|itaas (?:po )?(?:natin |ninyo )?ang|sabihin|ulitin|sumunod sa akin|pumalakpak|sumigaw|tumingin|humarap',
    response: 'amen|hallelujah|aleluya|purihin ang (?:diyos|panginoon)|salamat (?:hesus|jesus|panginoon)|opo panginoon|papuri sa diyos'
  },
  sw: {
    pray: 'tuombe*|tunaomba|naomba|omba|ombeni|maombi|jina la yesu|amina|baba (?:wa )?mbinguni|baba yetu|baba|tunatangaza|natangaza|roho mtakatifu|asante (?:bwana|yesu|baba|mungu)|(?:tunaku|naku)shukuru',
    talk: 'habari za (?:asubuhi|jioni|mchana)|bwana asifiwe|karibu*|mara ya kwanza|mgeni|wageni|matangazo|tangazo|siku ya kuzaliwa|kumbukumbu ya|programu|ratiba|mkutano*|jumamosi|ijumaa|saa|wahudumu|bahasha|mtandaoni|jukwaa|jiandikish*|usajili|idara|bajeti|sadaka|zaka|fungu la kumi|mchango|changia|keti*|makofi|simama*|tafadhali|kwaya|asante*',
    word: 'biblia*|bibilia*|maandiko|andiko|sura|mstari|mistari|kitabu cha|fungua*|neno la mungu|neno|ujumbe|kichwa cha|mada|mahubiri|hubiri*|kuhubiri|pointi|jambo la (?:kwanza|pili|tatu)|wapendwa|mpendwa|sikiliza*|hadithi|kanisa*',
    close: 'neema ya bwana|ushirika wa roho|neno la baraka|baraka za mwisho|(?:nendeni|enendeni) kwa amani|(?:mungu|bwana) (?:awabariki|akubariki)|(?:wiki|siku|jumapili) (?:njema|yenye baraka)|tuonane|kwaheri|wiki ijayo|jumapili ijayo|ibada ya pili|kufunga ibada|milele na milele|mchungaji',
    thanks: 'shukrani|shukurani|kucheza|cheza*|sherehe*|sherehekea|njooni? mbele|januari|februari|machi|aprili|juni|julai|agosti|septemba|oktoba|novemba|desemba',
    specials: 'siku ya kuzaliwa|kumbukumbu ya (?:ndoa|kuzaliwa)|wakfu|harusi|ndoa|mtoto mchanga|ubatizo|batiz*',
    greet: 'habari za (?:asubuhi|jioni|mchana)|bwana (?:yesu )?asifiwe|tumsifu yesu|haleluya|tuombe*|tuinamishe|inamish*|tusimame|simameni|naomba (?:tusimame|msimame|mketi|tuketi)|ketini|tuketi|mnaweza kuketi|karibu*',
    letUsPray: 'tuombe|tuombeni|(?:tuinamishe|inamisheni) vichwa',
    openBibles: '(?:fungua|fungueni|tufungue) (?:pamoja nami )?bibi?lia*|somo letu|andiko letu',
    sermon: '(?:kichwa|mada) (?:cha|ya) (?:ujumbe|mahubiri|somo|leo)|ujumbe wa leo|mahubiri|kuhubiri',
    applause: '(?:mpigie|mpigieni|tumpigie) (?:bwana|mungu|yesu) makofi|mwabuduni',
    thanksgiving: '(?:wakati wa|sadaka ya|ibada ya) shuk(?:u)?rani|(?:naita|tunakaribisha|nakaribisha) kwaya',
    welcome: 'karibu* (?:katika|kwenye) .{0,30}(?:kanisa|ibada|nyumba)*|mara ya kwanza (?:hapa|kanisani|pamoja)|wageni|matangazo',
    testimony: 'ushuhuda|shuhuda',
    offering: 'sadaka|zaka|fungu la kumi',
    closing: 'neema ya bwana (?:wetu )?yesu|(?:nendeni|enendeni) kwa amani|tuonane (?:wiki|jumapili) ijayo|neno la baraka|baraka za mwisho',
    occasion: 'kuweka wakfu (?:mtoto|watoto)|heri ya siku ya kuzaliwa|kumbukumbu ya ndoa',
    song: 'tuimbe|tuimbeni|imba (?:pamoja )?na(?:mi|si)|imbeni (?:pamoja )?na(?:mi|si)|tusaidi* (?:na|kwa) wimbo huu',
    address: 'baba|bwana|mungu|yesu|kristo|roho mtakatifu|mwenyezi|yehova',
    petition: '(?:tunaku|naku|tuna|na)omba|tunatangaza|tunapokea|tunakataa|tunaamuru|tunakushukuru|utupe|utujalie|uwape|tuma|uponye|ponya|utuponye|tukomboe|urejeshe|fungua|vunja|haribu|tembelea|kumbuka|utusamehe|samehe|utubariki|ubariki|bariki|linda|utulinde|tupatie|thibitisha',
    instruction: 'simameni|tusimame|ketini|inueni mikono|semeni|sema baada yangu|rudieni|fungueni|pigeni makofi|pazeni sauti|tazameni|geukeni',
    response: 'amina|haleluya|utukufu kwa mungu|asante yesu|asante bwana|ndiyo bwana|na iwe hivyo'
  }
}

export interface HeardWords {
  /** How many of a list's phrases a text has. */
  count: (list: Lexicon, text: string) => number
  cues: ReadonlyArray<{ has: (text: string) => boolean; kind: SegmentKind; weight: number }>
  song: (text: string) => boolean
  address: (text: string) => boolean
  petition: (text: string) => boolean
  instruction: (text: string) => boolean
  /** Whether a text is only the room's answer: "amén". */
  response: (text: string) => boolean
}

const asRead = (text: string): string => folded(text).replace(/[’‘`]/g, "'")

const compile = (language: string, words: Words): HeardWords => {
  // Chinese and Japanese have no spaces, and Korean writes what follows a word onto it.
  const front = language === 'zh' || language === 'ja' ? '' : '(?<![\\p{L}\\p{N}])'
  const back = language === 'zh' || language === 'ja' || language === 'ko' ? '' : '(?![\\p{L}\\p{N}])'
  // A star after a character is only ever a repeat where words have no spaces between them.
  const source = (list: string): string => (back ? folded(list).replace(/(?<=\p{L}\)?)\*/gu, '\\p{L}*') : folded(list))
  const pattern = (list: string, flags = 'u', from = front, to = back): RegExp => new RegExp(`${from}(?:${source(list)})${to}`, flags)
  const has = (list: string): ((text: string) => boolean) => {
    const re = pattern(list)
    return (text) => re.test(asRead(text))
  }
  const lists = Object.fromEntries((['pray', 'talk', 'word', 'close', 'thanks', 'specials', 'greet'] as const).map((k) => [k, pattern(words[k], 'gu')])) as Record<Lexicon, RegExp>
  const response = pattern(words.response, 'u', '^\\s*', '[\\s,.!。，！]*$')
  return {
    count: (list, text) => (asRead(text).match(lists[list]) ?? []).length,
    cues: CUES.map(([list, kind, weight]) => ({ has: has(words[list]), kind, weight })),
    song: has(words.song),
    address: has(words.address),
    petition: has(words.petition),
    instruction: has(words.instruction),
    response: (text) => response.test(asRead(text))
  }
}

const compiled = new Map<string, HeardWords>()

/** What to listen for in the service's language; null in English, whose own lists are where they are used. */
export const heardWords = (): HeardWords | null => {
  const named = namedLanguage(heardLanguage())
  if (!named) return null
  const language = named === 'zh-hant' ? 'zh' : named
  const words = WORDS[language]
  if (!words) return null
  let ready = compiled.get(language)
  if (!ready) compiled.set(language, (ready = compile(language, words)))
  return ready
}

/** Vietnamese writes a space between syllables, and most words have more than one. */
const SYLLABLE = 0.8

/** How many words were heard, as many as the same would be in English. */
export const wordsHeard = (text: string): number => wordCount(text) * (namedLanguage(heardLanguage()) === 'vi' ? SYLLABLE : 1)
