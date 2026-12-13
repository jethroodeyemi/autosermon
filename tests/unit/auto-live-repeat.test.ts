/**
 * The app does not decide the same verse twice.
 *
 * Auto live puts a reference on the screens without an operator, and a verse
 * outranks a song slide and holds the screen for its whole clear time. So a
 * reference decided again a few seconds later costs something and adds
 * nothing: it is either still up, or it came down on its hold and the sermon
 * has moved on.
 *
 * A recorded service is what asked for this. The preacher read Genesis 18:12,
 * Matthew 14:29-30, Isaiah 59:1 and John 10:10 inside a hundred seconds.
 * Matthew 14:29-30 went up as he read it, at 4094s; its words stayed in the
 * window, the detector kept raising it for another minute and a half, and it
 * took the screen twice more, from the passages he had moved on to.
 */
import { describe, expect, it } from 'vitest'
import { AUTO_LIVE_AGAIN_MS, AUTO_LIVE_REVISED_MS, autoLiveIsNew } from '../../src/renderer/src/store'

describe('autoLiveIsNew', () => {
  it('shows a reference the first time', () => {
    const decided = new Map<string, number>()
    expect(autoLiveIsNew('John 10:10', 1000, decided)).toBe(true)
  })

  it('will not show the same reference again straight away', () => {
    const decided = new Map<string, number>()
    autoLiveIsNew('Matthew 14:29-30', 1000, decided)
    expect(autoLiveIsNew('Matthew 14:29-30', 21_000, decided)).toBe(false)
    expect(autoLiveIsNew('Matthew 14:29-30', 61_000, decided)).toBe(false)
  })

  /*
   * A passage genuinely returned to later in a sermon is a new decision, which
   * is the whole reason this is a window and not a set.
   */
  it('shows it again once the window has passed', () => {
    const decided = new Map<string, number>()
    autoLiveIsNew('Genesis 1:1', 1000, decided)
    expect(autoLiveIsNew('Genesis 1:1', 1000 + AUTO_LIVE_AGAIN_MS, decided)).toBe(true)
  })

  it('does not hold up a different reference', () => {
    const decided = new Map<string, number>()
    autoLiveIsNew('Isaiah 59:1', 1000, decided)
    expect(autoLiveIsNew('John 10:10', 2000, decided)).toBe(true)
  })

  /*
   * The sequence off the recording, with the late answer among the current
   * ones: each verse goes up once, and the repeat does not come back.
   */
  it('leaves each of a sermon’s verses one turn on the screens', () => {
    const decided = new Map<string, number>()
    const raised: Array<[string, number]> = [
      ['Genesis 18:12', 4069_000],
      ['Matthew 14:29-30', 4089_000],
      ['Genesis 18:12', 4109_000],
      ['Matthew 14:29-30', 4129_000],
      ['Isaiah 59:1', 4129_000],
      ['Matthew 14:29-30', 4169_000],
      ['John 10:10', 4189_000]
    ]
    const shown = raised.filter(([ref, at]) => autoLiveIsNew(ref, at, decided)).map(([ref]) => ref)
    expect(shown).toEqual(['Genesis 18:12', 'Matthew 14:29-30', 'Isaiah 59:1', 'John 10:10'])
  })
  /*
   * 29 Nov: "Psalm eighteen from verse four. Psalm 18 from verse 44." The
   * unsettled words put 18:44 up, the settled words 18:4 a second later, and
   * the preacher then said 44 again.
   */
  it('shows a verse again that another verse of its chapter replaced within seconds', () => {
    const decided = new Map<string, number>()
    expect(autoLiveIsNew('Psalms 18:44', 1813_200, decided)).toBe(true)
    expect(autoLiveIsNew('Psalms 18:4', 1814_300, decided)).toBe(true)
    expect(autoLiveIsNew('Psalms 18:44', 1816_000, decided)).toBe(true)
  })

  it('only once, so two readings of one number cannot take turns', () => {
    const decided = new Map<string, number>()
    autoLiveIsNew('John 3:16', 1000, decided)
    autoLiveIsNew('John 3:15', 1600, decided)
    expect(autoLiveIsNew('John 3:16', 2200, decided)).toBe(true)
    expect(autoLiveIsNew('John 3:15', 2800, decided)).toBe(false)
    expect(autoLiveIsNew('John 3:16', 3400, decided)).toBe(false)
  })

  it('not when the replacing verse came later, or from another chapter', () => {
    const walked = new Map<string, number>()
    autoLiveIsNew('Romans 8:28', 1000, walked)
    autoLiveIsNew('Romans 8:29', 1000 + AUTO_LIVE_REVISED_MS + 1000, walked)
    expect(autoLiveIsNew('Romans 8:28', 20_000, walked)).toBe(false)
    const moved = new Map<string, number>()
    autoLiveIsNew('Romans 8:28', 1000, moved)
    autoLiveIsNew('John 3:16', 2000, moved)
    expect(autoLiveIsNew('Romans 8:28', 4000, moved)).toBe(false)
  })
})
