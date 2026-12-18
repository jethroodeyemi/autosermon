/**
 * A citation said again, corrected, or begun as a range, off the verse audit
 * of 8 Dec 2026 (14 recorded services), and the app's own repeat rule.
 *
 * "Proverbs eight seventeen … proverbs eighteen eight seventeen eight
 * seventeen" put 18:8, 18:17 and then 18:7 up over the 8:17 being read, for
 * about two minutes. "Proverbs chapter three from verses five to six" went
 * 3:6, 3:5, 3:6, 3:5-6 in 3.4 seconds. And a verse the preacher went back to
 * was refused as decided already.
 */
import { describe, expect, it } from 'vitest'
import { lines, raised } from './detector-harness'
import { autoLiveIsNew } from '../../src/renderer/src/store'

const PROVERBS = 'The Bible says in Proverbs eight seventeen say I love them that love me'

describe('a citation said twice', () => {
  it('keeps Proverbs 8:17 when the speaker stumbles into it again', () => {
    const found = raised(
      lines([
        [0, PROVERBS],
        [600, `${PROVERBS} proverbs eighteen`],
        [1_200, `${PROVERBS} proverbs eighteen eight`],
        [1_800, `${PROVERBS} proverbs eighteen eight seventeen`],
        [2_400, `${PROVERBS} proverbs eighteen eight seventeen eight sevent`],
        [3_000, `${PROVERBS} proverbs eighteen eight seventeen eight seventeen`],
        [3_600, `${PROVERBS} proverbs eighteen eight seventeen eight seventeen he said I love them`],
        [12_000, 'The Bible says in Proverbs 8:17, he said, I love them that love me. Proverbs 18:7, 8:17, 8:17. He said, I love them.', true]
      ])
    )
    expect(found).toEqual(['Proverbs 8:17'])
  })

  it('reads the settled "Proverbs 18:7, 8:17, 8:17" as 8:17', () => {
    expect(raised(lines([[0, 'Proverbs 18:7, 8:17, 8:17. He said, I love them that love me.', true]]))).toEqual(['Proverbs 8:17'])
  })

  it('still reads a list of two verses as two', () => {
    expect(raised(lines([[0, 'Romans 8:28, 8:31, he said, if God be for us.', true]]))).toEqual(['Romans 8:28', 'Romans 8:31'])
  })

  it('reads "John three sixteen seventeen" from its first two numbers, not its first and last', () => {
    expect(raised(lines([[0, 'John three sixteen seventeen for God so loved the world']]))).toEqual(['John 3:16'])
  })

  it('reads a verse said again after one the chapter does not have', () => {
    expect(raised(lines([[0, 'Isaiah chapter one verse fifty nine verse nineteen, like I said, if you be willing']]))).toEqual(['Isaiah 1:19'])
  })
})

describe('the start of a range', () => {
  // With passages a verse at a time (the default) the first verse of a range goes up once its number is whole, and
  // the range then keeps that verse on the screens; shown whole, a passage still waits for its end
  // (verse-range-start-goes-up.test.ts). What this guards is the 8 Dec flicker: 3:6 never goes up.
  it('puts 3:5 up on "from verses five" and the range on "to six", never 3:6', () => {
    const found = raised(
      lines([
        [0, 'Six Proverbs chapter three'],
        [500, 'Six Proverbs chapter three from verses five'],
        [1_100, 'Six Proverbs chapter three from verses five to six'],
        [1_700, 'Six Proverbs chapter three from verses five to six trust in the Lord']
      ])
    )
    expect(found).toEqual(['Proverbs 3:5', 'Proverbs 3:5-6'])
  })

  it('still puts the verse up when nothing follows it', () => {
    expect(raised(lines([[0, 'Turn with me to Proverbs chapter three from verse five']]))).toEqual(['Proverbs 3:5'])
  })

  it('is not raised again on its own as the same words settle (Psalm 146:7-8)', () => {
    const said = 'In Psalm one forty six verses seven to eight psalm one forty six verses seven to eight, the Bible says the Lord loseth the prisoners'
    const found = raised(
      lines([
        [0, 'In Psalm one forty six'],
        [600, 'In Psalm one forty six verses'],
        [1_100, 'In Psalm one forty six verses seven to eight'],
        [7_300, said],
        [8_000, 'In Psalm 146, verses 7 to 8, Psalm 146, verses 7 to 8, the Bible says the Lord loses the prisoners.', true],
        [10_000, 'The 146 verses 7 to 8. The Lord loses the prisoner. The Lord', true]
      ])
    )
    expect(found).toEqual(['Psalms 146:7-8'])
  })

  it('still goes up when its first verse is named again later', () => {
    const found = raised(
      lines([
        [0, 'In Psalm 146, verses 7 to 8, the Bible says the Lord looseth the prisoners.', true],
        [15_000, 'Go back to Psalm 146:7 with me, the Lord looseth the prisoners.', true]
      ])
    )
    expect(found).toEqual(['Psalms 146:7-8', 'Psalms 146:7'])
  })
})

describe('a reference the preacher goes back to (autoLiveIsNew)', () => {
  it('shows it again when the words just heard name it after another went up', () => {
    const decided = new Map<string, number>()
    expect(autoLiveIsNew('Daniel 3:25', 2434_200, decided, true)).toBe(true)
    expect(autoLiveIsNew('Matthew 14:30', 2442_000, decided, true)).toBe(true)
    expect(autoLiveIsNew('Daniel 6:20', 2448_000, decided, true)).toBe(true)
    // "But today our focus is going to be on Daniel chapter three verse twenty five"
    expect(autoLiveIsNew('Daniel 3:25', 2480_700, decided, true)).toBe(true)
  })

  it('not from the settled words, which still hold the passage being read', () => {
    const decided = new Map<string, number>()
    autoLiveIsNew('Matthew 14:29-30', 4089_000, decided, true)
    autoLiveIsNew('Isaiah 59:1', 4129_000, decided, true)
    expect(autoLiveIsNew('Matthew 14:29-30', 4139_000, decided, false)).toBe(false)
  })

  it('not while it is the last one put up', () => {
    const decided = new Map<string, number>()
    autoLiveIsNew('Mark 11:24', 1000, decided, true)
    expect(autoLiveIsNew('Mark 11:24', 20_000, decided, true)).toBe(false)
  })

  it('in a list that goes back and forth, only what is said again, not the settled re-reads', () => {
    const decided = new Map<string, number>()
    const shown = (
      [
        ['Romans 8:28', 1_000, true],
        ['John 3:16', 6_000, true],
        ['Romans 8:28', 12_000, false],
        ['John 3:16', 18_000, false],
        ['Romans 8:28', 40_000, true]
      ] as Array<[string, number, boolean]>
    )
      .filter(([ref, at, said]) => autoLiveIsNew(ref, at, decided, said))
      .map(([ref]) => ref)
    expect(shown).toEqual(['Romans 8:28', 'John 3:16', 'Romans 8:28'])
  })
})
