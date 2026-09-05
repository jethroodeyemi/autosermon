/**
 * Whether anybody spoke, decided against the room rather than a constant.
 *
 * The fixtures are built here rather than recorded, so the test says exactly
 * what it is claiming: steady noise at three realistic levels, speech, and
 * speech buried in noise.
 */
import { describe, expect, it } from 'vitest'
import { examineWindow, looksInvented } from '../../src/main/services/transcription/voice-gate'

const RATE = 16_000

/** Steady room tone: a fan, a hum, air conditioning. Nobody is speaking. */
const roomTone = (seconds: number, amplitude: number): Buffer => {
  const n = RATE * seconds
  const pcm = Buffer.alloc(n * 2)
  let slow = 0
  let fast = 0
  for (let i = 0; i < n; i += 1) {
    slow = 0.985 * slow + 0.015 * (Math.random() * 2 - 1)
    fast = 0.9 * fast + 0.1 * (Math.random() * 2 - 1)
    const hum = Math.sin((2 * Math.PI * 50 * i) / RATE) * 0.25
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round((slow * 1.6 + fast * 0.4 + hum) * amplitude))), i * 2)
  }
  return pcm
}

/** Syllables: loud bursts with gaps, which is what speech looks like. */
const speech = (seconds: number, amplitude: number, floorAmp = 0): Buffer => {
  const n = RATE * seconds
  const pcm = Buffer.alloc(n * 2)
  let hiss = 0
  for (let i = 0; i < n; i += 1) {
    const t = i / RATE
    // Roughly four syllables a second, with real gaps between them.
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.6 * t)) ** 2
    const f0 = 130 + 30 * Math.sin(2 * Math.PI * 1.7 * t)
    let v = 0
    for (let h = 1; h <= 12; h += 1) v += Math.sin(2 * Math.PI * f0 * h * t) / h
    hiss = 0.98 * hiss + 0.02 * (Math.random() * 2 - 1)
    const sample = v * 0.25 * syllable * amplitude + hiss * floorAmp
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample))), i * 2)
  }
  return pcm
}

describe('an empty room', () => {
  for (const [name, amplitude] of [
    ['a quiet hall', 250],
    ['a projector fan', 900],
    ['a noisy hall with automatic gain', 2600],
    ['a loud air conditioner', 6000]
  ] as Array<[string, number]>) {
    it(`is not mistaken for speech: ${name}`, () => {
      const verdicts = [0, 1, 2, 3].map(() => examineWindow(roomTone(3, amplitude)))
      expect(
        verdicts.map((v) => v.speech),
        `${name} was heard as speech: ${JSON.stringify(verdicts)}`
      ).toEqual([false, false, false, false])
    })
  }
})

describe('somebody speaking', () => {
  it('is heard in a quiet room', () => {
    expect(examineWindow(speech(3, 9000)).speech).toBe(true)
  })

  it('is heard over a projector fan', () => {
    expect(examineWindow(speech(3, 9000, 900)).speech).toBe(true)
  })

  it('is heard when the microphone is quiet and the room is quieter', () => {
    expect(examineWindow(speech(3, 1600, 200)).speech).toBe(true)
  })

  it('is heard under an air conditioner louder than the speaker', () => {
    expect(examineWindow(speech(3, 9000, 6000)).speech).toBe(true)
  })

  it('does not depend on how loud the room is', () => {
    // The same speech at two very different levels reads the same way, which
    // is the whole point of testing shape rather than volume.
    expect(examineWindow(speech(3, 20_000)).speech).toBe(true)
    expect(examineWindow(speech(3, 900)).speech).toBe(true)
  })
})

describe("the model's stock answers to quiet audio", () => {
  for (const said of ['you', 'You.', 'Thank you.', 'Thanks for watching!', 'Bye.', 'Okay', 'so']) {
    it(`discards ${JSON.stringify(said)}`, () => {
      expect(looksInvented(said)).toBe(true)
    })
  }

  it('discards one word repeated, which is what a run of quiet produces', () => {
    expect(looksInvented('1. 1. 1. 1. 1. 1.')).toBe(true)
    expect(looksInvented('the the the the')).toBe(true)
  })

  it('keeps anything a preacher would actually say', () => {
    for (const said of [
      'Thank you for being here this morning',
      'you are the light of the world',
      'so God loved the world',
      'Genesis 1 verse 1',
      'okay let us pray',
      'bye for now, God bless you all'
    ]) {
      expect(looksInvented(said), said).toBe(false)
    }
  })
})

describe('a room with something moving in it', () => {
  /** A flat room with one short transient: a chair, a page, a breath. */
  const transient = (seconds: number, floorAmp: number, burstMs: number): Buffer => {
    const n = RATE * seconds
    const pcm = Buffer.alloc(n * 2)
    const burstAt = Math.floor(n / 2)
    const burstLen = Math.floor((RATE * burstMs) / 1000)
    let slow = 0
    for (let i = 0; i < n; i += 1) {
      slow = 0.985 * slow + 0.015 * (Math.random() * 2 - 1)
      const inBurst = i >= burstAt && i < burstAt + burstLen
      const amp = inBurst ? floorAmp * 12 : floorAmp
      pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(slow * amp))), i * 2)
    }
    return pcm
  }

  it('is not speech, however loud the one noise was', () => {
    // A wide dynamic range and almost none of it loud. This is the window that
    // came back as "Oh, oh, oh." and "Music".
    const verdict = examineWindow(transient(3, 900, 60))
    expect(verdict.speech, `range ${verdict.range.toFixed(1)}, ${verdict.speechMs}ms loud`).toBe(false)
  })

  it('is still not speech when two things move', () => {
    expect(examineWindow(transient(3, 900, 120)).speech).toBe(false)
  })

  it('but a quarter second of talking is', () => {
    const room = transient(3, 900, 0)
    const said = speech(1, 9000)
    const both = Buffer.concat([room.subarray(0, room.length - said.length), said])
    expect(examineWindow(both).speech).toBe(true)
  })
})

describe('filler the model offers when handed a room', () => {
  for (const said of ["Oh, oh, oh. I'm", 'and Mmm.', 'Music', 'And', 'Mmm', 'Uh...', 'Oh.']) {
    it(`discards ${JSON.stringify(said)}`, () => {
      expect(looksInvented(said)).toBe(true)
    })
  }

  it('keeps short things a preacher actually says', () => {
    for (const said of [
      'Amen',
      'Hallelujah',
      'Let us pray',
      'Genesis 1 verse 1',
      'And God said',
      'And the earth was without form',
      'Thank you Lord for this day',
      'Music was playing in the temple'
    ]) {
      expect(looksInvented(said), said).toBe(false)
    }
  })
})
