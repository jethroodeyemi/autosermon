/**
 * Two kinds of wrong move the session model (session-model.ts) made on real
 * services, and what stops them: a special's choir song moved the screen on to
 * the next sung item (SOUNDS_AS, soundsAs), and the belief ran past the next
 * item into one after it (skipWaits, skipWait and skipCap). The windows here
 * are made up to sound like each kind of part; what the model was measured on
 * is real services (tests/asr/sessions).
 */
import { describe, expect, it } from 'vitest'
import { SessionModel, type HeardWindow, type SessionPart, type Trained } from '../../src/main/services/director/session-model'
import TRAINED from '../../src/main/services/director/session-model.json'

const heard = (voiced: number, speech: number, words: number, text: string, more: Partial<HeardWindow> = {}): HeardWindow => ({
  voiced,
  speech,
  flat: 10 - voiced - speech,
  words,
  text,
  refs: 0,
  lyric: 0,
  followed: 0,
  shift: 0.3,
  ...more
})
// Singing: syllables in none of the classifier's word lists; the congregation's songs are the service's own (lyric), the choir's are not.
const sung = (): HeardWindow => heard(8, 1, 10, 'la la la la oh oh oh la la la', { lyric: 4 })
const choir = (): HeardWindow => heard(9, 0, 8, 'oh oh oh la la la oh oh')
const thanked = (): HeardWindow => heard(0, 10, 26, 'thank you choir please give the lord a big hand of praise we thank god for this program thank you')
const led = (): HeardWindow => heard(2, 8, 22, 'praise the lord can we all stand on our feet let us lift up our voices and sing')
const testified = (): HeardWindow => heard(0, 10, 28, 'i want to thank god for what he did for my family this week he healed my mother and gave my son a job')
const prayed = (): HeardWindow => heard(0, 9, 24, 'father we pray in the name of jesus we declare amen father we thank you lord')
const preached = (): HeardWindow => heard(0, 10, 26, 'the bible says in the book of romans chapter eight beloved listen to the text of my message', { refs: 1 })
const closed = (): HeardWindow => heard(3, 7, 26, 'the grace of our lord jesus christ and the fellowship of the holy spirit be with you go in peace god bless you see you next sunday')

/** Who is at the microphone: a unit voice per person, and the turn against who spoke last (under 0.4: somebody new). */
const voiceOf = (who: number): Float64Array => Float64Array.from({ length: 8 }, (_, i) => (i === who ? 5 : 0))
const by =
  (make: () => HeardWindow, who: number, turn: number | null) =>
  (): HeardWindow => ({ ...make(), voice: turn, turn, voiceSum: voiceOf(who) })
/** One person taking the microphone and going on for n windows: somebody new in the first, the same after. */
const takes = (make: () => HeardWindow, who: number, n: number): HeardWindow[] => [by(make, who, 0.1)(), ...times(n - 1, by(make, who, 0.9))]
const times = (n: number, make: () => HeardWindow): HeardWindow[] => Array.from({ length: n }, make)
const withParams = (params: Record<string, number>): Trained => ({ ...(TRAINED as Trained), params: { ...(TRAINED as Trained).params, ...params } })

/** Feeds windows from `from` (minutes after midnight) on, returning the minute each new item was shown. */
const run = (model: SessionModel, from: number, windows: HeardWindow[]): Array<{ minute: number; index: number }> => {
  const moves: Array<{ minute: number; index: number }> = []
  windows.forEach((w, i) => {
    const before = model.shown
    const minute = from + i / 6
    if (model.hear(w, minute) !== before) moves.push({ minute, index: model.shown })
  })
  return moves
}

describe('SessionModel, the wrong moves of 18 Dec', () => {
  it("reads a special as singing or talk, so the choir's song does not move the screen on to the praise after it (soundsAs)", () => {
    /*
     * A testimony 08:25, the choir's special 08:35, praise 08:45, the sermon
     * 08:50. The special's leader talks five minutes, the choir sings four,
     * the leader thanks them; at 08:45 the praise leader takes over. Read as
     * talk alone, the special loses the choir's song to the praise after it,
     * and the screen goes into the praise, then the sermon, minutes early
     * (on real services: three choir specials, four wrong moves).
     */
    const SPECIAL: SessionPart[] = [
      { kind: 'testimony', begin: 8 * 60 + 25, seconds: 600 },
      { kind: 'specials', begin: 8 * 60 + 35, seconds: 600 },
      { kind: 'praise', begin: 8 * 60 + 45, seconds: 300 },
      { kind: 'word', begin: 8 * 60 + 50, seconds: 1800 }
    ]
    const room = [
      ...times(60, by(testified, 0, 0.9)),
      ...takes(thanked, 1, 30),
      ...times(24, by(choir, 2, null)),
      ...times(6, by(thanked, 1, 0.9)),
      ...takes(led, 3, 3),
      ...times(27, by(sung, 3, null)),
      ...takes(preached, 4, 30)
    ]
    const follow = (trained: Trained) => {
      const model = new SessionModel(SPECIAL, trained)
      model.place(0, 8 * 60 + 25)
      return run(model, 8 * 60 + 25, room)
    }
    const shipped = follow(TRAINED as Trained)
    expect(shipped.map((m) => m.index)).toEqual([1, 2, 3])
    // On the special before the choir's song is over, and still on it when the song ends at 08:44.
    expect(shipped[0].minute).toBeLessThan(8 * 60 + 44)
    expect(shipped[1].minute).toBeGreaterThanOrEqual(8 * 60 + 45)
    expect(shipped[1].minute).toBeLessThan(8 * 60 + 46)
    expect(shipped[2].minute).toBeGreaterThanOrEqual(8 * 60 + 50)
    expect(shipped[2].minute).toBeLessThan(8 * 60 + 51)
    // Read as talk alone (soundsAs 0), the choir's song takes the screen into the praise early.
    const asTalk = follow(withParams({ soundsAs: 0 }))
    expect(asTalk.find((m) => m.index === 2)?.minute).toBeLessThan(8 * 60 + 44)
  })

  it('moves past the next item only once it is over by the printed times (skipWait)', () => {
    /*
     * Notices 08:30, praise 08:40, the sermon 08:50. The praise leader exhorts
     * for two minutes before the singing, which reads more like the sermon
     * than like the praise: the belief runs past the praise into the sermon,
     * which never comes back by itself (on real services: the only two moves
     * past an item, both wrong).
     */
    const PRAISE: SessionPart[] = [
      { kind: 'other', begin: 8 * 60 + 30, seconds: 600 },
      { kind: 'praise', begin: 8 * 60 + 40, seconds: 600 },
      { kind: 'word', begin: 8 * 60 + 50, seconds: 1800 }
    ]
    const room = [...times(60, by(thanked, 0, 0.9)), ...takes(preached, 1, 12), ...times(48, by(sung, 1, null)), ...takes(preached, 2, 60)]
    const follow = (trained: Trained) => {
      const model = new SessionModel(PRAISE, trained)
      model.place(0, 8 * 60 + 30)
      return run(model, 8 * 60 + 30, room)
    }
    const shipped = follow(TRAINED as Trained)
    expect(shipped.map((m) => m.index)).toEqual([1, 2])
    expect(shipped[0].minute).toBeGreaterThanOrEqual(8 * 60 + 40)
    expect(shipped[0].minute).toBeLessThan(8 * 60 + 50)
    expect(shipped[1].minute).toBeGreaterThanOrEqual(8 * 60 + 50)
    expect(shipped[1].minute).toBeLessThan(8 * 60 + 51)
    // Without the wait (skipWait -1) the screen goes from the notices into the sermon eight minutes early, past the praise.
    const open = follow(withParams({ skipWait: -1 }))
    expect(open.map((m) => m.index)).toEqual([2])
    expect(open[0].minute).toBeLessThan(8 * 60 + 45)
  })

  it('holds a move past an item the room leaves out until its printed end and skipWait, no more than skipCap minutes, and never a move into the next item', () => {
    // The sermon 08:50, an item printed 09:20 to 09:25 that the room leaves out, the closing 09:25.
    const LEFT_OUT: SessionPart[] = [
      { kind: 'word', begin: 8 * 60 + 50, seconds: 1800 },
      { kind: 'other', begin: 9 * 60 + 20, seconds: 300 },
      { kind: 'closing', begin: 9 * 60 + 25, seconds: 600 }
    ]
    const leftOut = (trained: Trained) => {
      const model = new SessionModel(LEFT_OUT, trained)
      model.place(0, 8 * 60 + 50)
      return run(model, 8 * 60 + 50, [...times(180, by(preached, 0, 0.9)), ...takes(closed, 1, 60)])
    }
    const params = (TRAINED as Trained).params
    const shipped = leftOut(TRAINED as Trained)
    const open = leftOut(withParams({ skipWait: -1 }))
    const capped = leftOut(withParams({ skipCap: 3 }))
    expect(open.map((m) => m.index)).toEqual([2])
    expect(open[0].minute).toBeLessThan(9 * 60 + 25)
    // Not before the item passed over is over (09:25), and skipWait minutes more.
    expect(params.skipWait).toBeGreaterThanOrEqual(0)
    expect(shipped.map((m) => m.index)).toEqual([2])
    expect(shipped[0].minute).toBeGreaterThanOrEqual(9 * 60 + 25 + params.skipWait - 1e-9)
    expect(shipped[0].minute).toBeLessThan(9 * 60 + 25 + params.skipWait + 1)
    // No more than skipCap minutes after the move was first held.
    expect(capped.map((m) => m.index)).toEqual([2])
    expect(capped[0].minute).toBeCloseTo(open[0].minute + 3, 5)
    // A prayer the room does say in that slot: the move into the next item is never held.
    const PRAYED: SessionPart[] = [LEFT_OUT[0], { kind: 'prayer', begin: 9 * 60 + 20, seconds: 300 }, LEFT_OUT[2]]
    const prayedThrough = (trained: Trained) => {
      const model = new SessionModel(PRAYED, trained)
      model.place(0, 8 * 60 + 50)
      return run(model, 8 * 60 + 50, [...times(180, by(preached, 0, 0.9)), ...takes(prayed, 1, 30), ...takes(closed, 0, 60)])
    }
    const done = prayedThrough(TRAINED as Trained)
    expect(done.map((m) => m.index)).toEqual([1, 2])
    expect(done).toEqual(prayedThrough(withParams({ skipWait: -1 })))
  })
})
