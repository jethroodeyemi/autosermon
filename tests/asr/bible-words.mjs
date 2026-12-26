/**
 * How common each word is in church speech, for the languages no recorded
 * services were measured in (see speech-words.mjs for English).
 *
 * A Bible in the language stands in for the services: how often a stretch of
 * thirty seconds would hold each word, if the words came as often as they do
 * in it. Proved on English: with the shares taken from the King James in place
 * of the measured ones, the follower put as many of the 141 slide changes of
 * 20 recorded sermons up on time (78 against 77) and was on the right slide as
 * much of the time (84%); with none, 71 and 71%.
 *
 *   npx vite-node --config vitest.config.ts tests/asr/bible-words.mjs <folder of getbible/scrollmapper JSON>
 *
 * Indonesian has no free Bible to count: its words are HAND, below.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { speechToken } from '../../src/main/services/director/deck'
import { setHeardLanguage } from '../../src/main/services/bible/spoken'
import { paired, spaced } from '../../src/shared/words'

const OUT = 'src/main/services/director/bible-words.json'
const FLOOR = 0.005
/** Words, or characters in pairs, spoken in thirty seconds. */
const SPOKEN_IN_30_S = { zh: 130, ja: 170, ko: 60, vi: 100 }
const FILES = {
  es: 'SpaRV.json', pt: 'PorBLivre.json', fr: 'gb-ls1910.json', de: 'GerElb1905.json', it: 'gb-riveduta.json', nl: 'DutSVV.json', pl: 'PolGdanska.json',
  ro: 'gb-cornilescu.json', ru: 'RusSynodal.json', ko: 'KorRV.json', zh: 'gb-cus.json', ja: 'JapKougo.json', vi: 'Viet.json', tl: 'TagAngBiblia.json', sw: 'gb-swahili.json'
}
/** Everyday words in Indonesian, the ones in more stretches first. */
const HAND = {
  id: {
    0.15: 'Allah Tuhan Yesus Kristus Bapa Roh Kudus nama doa berdoa puji memuji kemuliaan berkat memberkati terima kasih karunia haleluya amin gereja firman hidup orang',
    0.05: 'hari tahun waktu saat dunia hal tempat tangan hati rumah anak ibu ayah istri suami perempuan laki bangsa raja jalan pekerjaan bekerja datang pergi berkata melihat tahu mendengar memberi memberikan mengambil membuat ingin mau membawa menemukan berdiri berbicara memanggil besar baik baru lama pertama terakhir banyak jahat dosa kematian mati bumi surga sorga mata mulut suara jiwa tubuh darah roti air api terang gelap malam jam minggu pertanyaan bagian akhir mulai mulailah menjaga mengirim meninggalkan mengikuti percaya iman berjalan makan minum duduk membuka membaca menulis kitab kota teman musuh hamba miskin kaya muda kuat lemah benar salah kebenaran damai sejahtera sukacita takut harapan pengharapan menolong pertolongan perlu butuh menunjukkan berpikir pikiran bertanya merasa mengasihi alkitab ayat pasal pendeta pesan manusia sesama keluarga saudara bersama selalu setiap terjadi penting berbeda sungguh kuasa janji pagi siang kehidupan perkataan memiliki mengatakan menerima bersyukur syukur ibadah jemaat melayani pelayanan'
  }
}

const folder = process.argv[2] ?? '.cache/free-bibles'
const out = {}
for (const language of [...Object.keys(FILES), ...Object.keys(HAND)]) {
  setHeardLanguage(language)
  const share = new Map()
  if (HAND[language]) {
    for (const [p, list] of Object.entries(HAND[language])) for (const w of list.split(' ')) if (speechToken(w) && !share.has(speechToken(w))) share.set(speechToken(w), Number(p))
  } else {
    const count = new Map()
    let words = 0
    for (const book of JSON.parse(readFileSync(join(folder, FILES[language]), 'utf8')).books) {
      for (const chapter of book.chapters) for (const verse of chapter.verses) {
        for (const raw of paired(spaced(verse.text).split(/\s+/))) {
          words += 1
          const token = speechToken(raw)
          if (token) count.set(token, (count.get(token) ?? 0) + 1)
        }
      }
    }
    for (const [token, n] of count) {
      const p = 1 - (1 - n / words) ** (SPOKEN_IN_30_S[language] ?? 75)
      if (p >= FLOOR) share.set(token, p)
    }
  }
  // Kept by how much hearing one says (deck.ts `rarity`), to the nearest twentieth: a line of words for each.
  const lines = {}
  for (const [token, p] of [...share].sort((a, b) => b[1] - a[1])) {
    const says = (Math.round((Math.log(1 / p) / Math.log(1000)) * 20) / 20).toFixed(2)
    lines[says] = lines[says] ? `${lines[says]} ${token}` : token
  }
  out[language] = lines
  console.log(language, share.size, Object.values(lines)[0].slice(0, 60))
}
writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`)
