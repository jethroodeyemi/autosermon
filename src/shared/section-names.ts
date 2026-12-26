/**
 * A song's sections by the names each language gives them.
 *
 * The app keeps a section by its English name (Verse 1, Chorus), which is what
 * the section keys, the colors and the song follower go by. Lyrics pasted or
 * imported in another language name theirs "[Coro]" or "Estrofa 2:", and are
 * read here as the English ones.
 */
const NAMES: Record<string, string> = {
  Verse: 'estrofa, verso, strophe, couplet, vers, strofa, zwrotka, strofă, куплет, строфа, 절, 主歌, バース, ヴァース, aメロ, phiên khúc, đoạn, lời, bait, ayat, taludtod, ubeti, beti, 節',
  'Pre-Chorus': 'pre-coro, precoro, pré-refrão, pré-refrain, pré-coro, pre-refrein, pre-ritornello, prerefren, pre-refren, пред-припев, предприпев, 프리코러스, 导歌, 導歌, bメロ, tiền điệp khúc, pre-koro, pre-chorus, プリコーラス, kabla ya kiitikio',
  Chorus: 'coro, estribillo, refrão, chœur, choeur, kehrvers, ritornello, refrein, refren, припев, 후렴, 후렴구, 코러스, 副歌, サビ, コーラス, điệp khúc, đk, reff, ref, koro, kiitikio, pambio',
  Bridge: 'puente, ponte, pont, brücke, brug, most, punte, бридж, мост, 브릿지, 브리지, 桥段, 橋段, ブリッジ, cメロ, cầu nối, jembatan, tulay, daraja, mostek',
  Tag: 'coda, 尾句, コーダ, тэг, 태그, タグ',
  Intro: 'introducción, introdução, introduction, introduzione, wstęp, introducere, вступление, интро, 전주, 인트로, 前奏, イントロ, dạo đầu, pembukaan, utangulizi',
  Ending: 'final, fin, schluss, finale, slot, zakończenie, sfârșit, концовка, окончание, 엔딩, 후주, 结尾, 結尾, 尾奏, エンディング, kết, penutup, katapusan, mwisho, kết bài',
  Outro: 'encerramento, кода, 아웃트로, アウトロ, kumalizia',
  Interlude: 'interludio, interlúdio, zwischenspiel, tussenspel, interludium, interludiu, проигрыш, 간주, 间奏, 間奏, dạo giữa, interlud, selingan, gian tấu, kiunganishi'
}

const ENGLISH = new Map(Object.entries(NAMES).flatMap(([name, words]) => words.split(', ').map((word) => [word, name] as const)))

const LABEL = /^([[({]?\s*)([\p{L}][\p{L}\p{M} -]*?)(\s*\d{0,2}\s*[\])}]?\s*[:：]?\s*\(?(?:x\s*\d+|\d+\s*x)?\s*[\])}]?\s*[:：]?)$/iu

/** A line that only names a section, with the name in English; any other line as it is. */
export const sectionInEnglish = (line: string): string => {
  const flat = line.trim().replace(/^[【［]/, '[').replace(/[】］]$/, ']').normalize('NFC')
  // "1절": Korean puts the number first.
  const korean = /^([[(]?)\s*(\d{1,2})\s*절\s*([\])]?\s*:?)$/.exec(flat)
  if (korean) return `${korean[1]}Verse ${korean[2]}${korean[3]}`
  const m = LABEL.exec(flat)
  const name = m && ENGLISH.get(m[2].trim().toLowerCase())
  if (!m || !name) return line
  // On its own, "Final" or "Puente" can be a line that is sung; a verse's or a chorus's name is not.
  if (!m[1] && !m[3].trim() && name !== 'Verse' && name !== 'Chorus') return line
  return `${m[1]}${name}${m[3].replace(/^(?=\d)/, ' ')}`
}
