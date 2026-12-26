/**
 * A verse number at the end of the unsettled words that its chapter leaves no
 * room to grow goes up with those words (17 Dec 2026, zero latency).
 *
 * A units word may be the front of its teen ("four", "fourteen") and a round
 * tens the front of its units ("forty", "forty four"), so such a number waits
 * for the next update, enough quiet after it, or 700 ms. Isaiah 58 has fourteen
 * verses: "Isaiah fifty eight verse eight" cannot become 58:18, and over 28
 * services the wait held nine such verses 0.5 to 1.1 s, five of them heard
 * within a second.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, raisedAt } from './detector-harness'

/** The references raised from these unsettled words, half a second apart, with when each went up (ms). */
const raisedWhen = (steps: string[]): Array<{ ref: string; at: number }> =>
  detectionsOf((d, wait) => {
    steps.forEach((words, i) => {
      if (i) wait(500)
      d.onProvisionalLine(words)
    })
  }).map((d) => ({ ref: d.ref, at: raisedAt.get(d) ?? -1 }))

describe('a verse number its chapter leaves no room to grow', () => {
  it('goes up with the words that end on it', () => {
    // Isaiah 58 has 14 verses: no 58:18.
    expect(raisedWhen(['we read in Isaiah fifty eight verse eight'])).toEqual([{ ref: 'Isaiah 58:8', at: 0 }])
    // Zechariah 4 has 14: no 4:17.
    expect(raisedWhen(['from Zechariah chapter four from verse seven'])).toEqual([{ ref: 'Zechariah 4:7', at: 0 }])
  })

  it('and a round tens the chapter has no verse after', () => {
    // Psalm 18 has 50 verses: no 18:51.
    expect(raisedWhen(['Psalm eighteen verse fifty'])).toEqual([{ ref: 'Psalms 18:50', at: 0 }])
  })

  it('and the end of a range the same way', () => {
    // Psalm 146 has 10 verses: "seven to eight" cannot become 7-18.
    expect(raisedWhen(['in Psalm one forty six verses seven to eight'])).toEqual([{ ref: 'Psalms 146:7-8', at: 0 }])
  })

  it('while a number its chapter has room for still waits', () => {
    // Matthew 7 has 29 verses: "nine" may be nineteen.
    expect(raisedWhen(['Matthew chapter seven verse nine'])).toEqual([{ ref: 'Matthew 7:9', at: 700 }])
    expect(raisedWhen(['Matthew chapter seven verse nine', 'Matthew chapter seven verse nineteen'])).toEqual([{ ref: 'Matthew 7:19', at: 500 }])
    // Matthew 17 has 27: "twenty" may be twenty one.
    expect(raisedWhen(['Matthew seventeen verse twenty'])).toEqual([{ ref: 'Matthew 17:20', at: 700 }])
  })

  it('and so does the chapter, said after its verse', () => {
    // Psalm 20 has a verse 7, and "twenty" may be twenty three.
    expect(raisedWhen(['verse six of Psalm twenty', 'verse six of Psalm twenty three'])).toEqual([{ ref: 'Psalms 23:6', at: 500 }])
    expect(raisedWhen(['verse six of Psalm twenty'])).toEqual([{ ref: 'Psalms 20:6', at: 700 }])
    // John has 21 chapters: no chapter 30, and three is no front of thirteen as heard.
    expect(raisedWhen(['verse sixteen of John chapter three'])).toEqual([{ ref: 'John 3:16', at: 0 }])
  })
})
