/**
 * Every free translation, downloaded as the app downloads it and read through.
 * Only with FREE_BIBLES=1: 250 MB from other people's sites is not for every
 * run. The Japanese one was offered without Matthew 25 to 28 and John 19, and
 * nothing here had ever opened it.
 */
import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => '' }, dialog: {}, shell: {}, safeStorage: {} }))
import { KJV_BOOKS } from '../../src/main/services/bible/books'
import { buildDocument, fetchAs } from '../../src/main/services/bible/kjv'
import { BUILT_IN_CATALOG, rowsFromDownload } from '../../src/main/services/bible/store'

/** Verses the older manuscripts do not have, which many translations leave out. */
const LEFT_OUT = new Set(['40:17:21', '40:18:11', '40:23:14', '41:7:16', '41:9:44', '41:9:46', '41:11:26', '41:15:28', '42:17:36', '42:23:17', '43:5:4', '44:8:37', '44:15:34', '44:24:7', '44:28:29', '45:16:24'])
/** The psalms whose title is a verse of its own, where a church counts so: "Create in me a clean heart" is 51:12. */
const TITLES_COUNTED = new Set(['LUT1912', 'LSG', 'SVV'])

describe.skipIf(!process.env.FREE_BIBLES)('the free translations, as they are downloaded', () => {
  for (const entry of BUILT_IN_CATALOG.filter((e) => e.url)) {
    it.concurrent(`${entry.id}: every chapter, verse by verse, and no marks`, async () => {
      const got = await fetchAs(entry.url!, 180_000, 2, (res) => rowsFromDownload(entry, res))
      if (!got.ok) throw new Error(got.error)
      const { verses } = buildDocument(entry.id, got.value, { name: entry.name })
      const last = new Map<string, number>()
      const gaps: string[] = []
      for (const row of verses) {
        const chapter = `${row.b}:${row.c}`
        for (let v = (last.get(chapter) ?? 0) + 1; v < row.v; v++) if (!LEFT_OUT.has(`${chapter}:${v}`)) gaps.push(`${chapter}:${v}`)
        last.set(chapter, row.to ?? row.v)
      }
      expect(gaps).toEqual([])
      const books = entry.id === 'JPS' ? KJV_BOOKS.slice(0, 39) : KJV_BOOKS
      const lost = books.flatMap((book) => Array.from({ length: book.chapters }, (_, i) => `${book.index}:${i + 1}`)).filter((chapter) => !last.has(chapter))
      // The fourth chapter of Malachi is the end of the third where the Hebrew is followed.
      expect(lost.filter((chapter) => !(chapter === '39:4' && last.get('39:3') === 24))).toEqual([])
      const found = (wrong: RegExp): string[] => verses.flatMap((row) => (wrong.test(row.t) && !/^(?:\*{3}|\.{3})$/.test(row.t) ? [`${row.b}:${row.c}:${row.v} ${row.t.slice(0, 40)}`] : []))
      expect(found(/[<>{}\\|_]|&\w+;|\(\d+:\d+\)|^\d+\.\d+ |^[^\p{L}]*$/u)).toEqual([])
      // Letters that came out broken, a paragraph's mark, a typewriter's dash and quotation mark, an opening mark with nothing after it.
      expect(found(/[\u0000-\u001f\u007f-\u009f\ufffd¶@º´`˙×Ð−]|--|(?:^|[^«»])»{2}|[[〔「『（(]$/u)).toEqual([])
      // Words run together, and marks with the space on the wrong side.
      if (!/^(?:zh|ja)/.test(entry.language)) {
        expect(found(/\p{Ll}\p{Lu}|\p{Ll}\.\p{Lu}|[,;:!?]\p{L}|,,|[([] | [)\],]| \.(?!\.)/u)).toEqual([])
        if (entry.language !== 'fr') expect(found(/[^—–-] [;:!?]/)).toEqual([])
      } else expect(found(/(?<! ) (?! |神)(?=[\u4e00-\u9fff])(?<=[\u4e00-\u9fff「『（！？])/u).filter(() => entry.language !== 'ja')).toEqual([])
      if (entry.id !== 'SYNOD') expect(last.get('19:51')).toBe(TITLES_COUNTED.has(entry.id) ? 21 : 19)
    }, 200_000)
  }
})
