/**
 * Where in the order of service the room is, from what it sounds like and the
 * printed times together (session-model.ts), and the director's windows of
 * it (RoomWindows). The windows here are made up to sound like each kind of
 * part; what the model was measured on is real services (tests/asr/sessions).
 */
import { describe, expect, it } from 'vitest'
import { RoomWindows, SessionModel, lyricTriples, type HeardWindow, type SessionPart, type Trained } from '../../src/main/services/director/session-model'
import TRAINED from '../../src/main/services/director/session-model.json'
import { SegmentTracker } from '../../src/main/services/director/segments'
import { TAG_LABELS, type TagWindow } from '../../src/main/services/transcription/sound-tags'
import type { Session } from '../../src/shared/types'

const sung = (): HeardWindow => ({
  voiced: 8,
  speech: 1,
  flat: 1,
  words: 10,
  text: 'how great is our god sing with me how great is our god',
  refs: 0,
  // Lines of the service's own songs, as live.
  lyric: 4,
  followed: 0,
  shift: 0.3
})
const prayed = (): HeardWindow => ({
  voiced: 0,
  speech: 9,
  flat: 1,
  words: 24,
  text: 'father we pray in the name of jesus we declare amen father we thank you lord',
  refs: 0,
  lyric: 0,
  followed: 0,
  shift: 0.3
})
const preached = (): HeardWindow => ({
  voiced: 0,
  speech: 10,
  flat: 0,
  words: 26,
  text: 'the bible says in the book of romans chapter eight beloved listen to the text of my message',
  refs: 1,
  lyric: 0,
  followed: 0,
  shift: 0.3
})
const quiet = (): HeardWindow => ({ voiced: 0, speech: 0, flat: 10, words: 0, text: '', refs: 0, lyric: 0, followed: 0, shift: null })

/** Praise 08:20 for 20 minutes, prayer 08:40 for 10, the sermon 08:50 for 30. */
const PARTS: SessionPart[] = [
  { kind: 'praise', begin: 8 * 60 + 20, seconds: 1200 },
  { kind: 'prayer', begin: 8 * 60 + 40, seconds: 600 },
  { kind: 'word', begin: 8 * 60 + 50, seconds: 1800 }
]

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
const times = (n: number, make: () => HeardWindow): HeardWindow[] => Array.from({ length: n }, make)

describe('SessionModel', () => {
  it('follows a morning that keeps its printed times', () => {
    const model = new SessionModel(PARTS)
    const moves = run(model, 8 * 60 + 20, [...times(120, sung), ...times(60, prayed), ...times(60, preached)])
    expect(moves.map((m) => m.index)).toEqual([0, 1, 2])
    // Singing giving way to prayer is plain within a minute and a half.
    expect(moves[1].minute).toBeGreaterThanOrEqual(8 * 60 + 40)
    expect(moves[1].minute).toBeLessThan(8 * 60 + 41.5)
    /*
     * One spoken part giving way to another is told mostly by the clock and the
     * printed lengths: in this church's services the prayer reads scripture and
     * says "the bible says" as often as the sermon does.
     */
    expect(moves[2].minute).toBeGreaterThanOrEqual(8 * 60 + 50)
    expect(moves[2].minute).toBeLessThan(8 * 60 + 55)
  })

  it('stays in the praise while the room still sings past its printed end', () => {
    const model = new SessionModel(PARTS)
    // Sung until 08:50, ten minutes over; then prayer.
    const moves = run(model, 8 * 60 + 20, [...times(180, sung), ...times(60, prayed)])
    expect(moves[0].index).toBe(0)
    expect(moves[1]).toMatchObject({ index: 1 })
    expect(moves[1].minute).toBeGreaterThanOrEqual(8 * 60 + 50)
    // And knows the service is running late.
    expect(model.belief!.slip).toBeGreaterThan(4)
  })

  it('waits for the service while nothing is heard', () => {
    const model = new SessionModel(PARTS)
    run(model, 8 * 60 + 10, times(60, quiet))
    expect(model.shown).toBe(-1)
    expect(model.belief!.pre).toBeGreaterThan(0.5)
  })

  it('knows when the item it moves to began, before the screen moved', () => {
    const model = new SessionModel(PARTS)
    // Praise sung ten minutes over, then prayer from window 180 (30:00 into the stream).
    const windows = [...times(180, sung), ...times(60, prayed)]
    const shown: Array<{ index: number; at: number; since: number | null }> = []
    windows.forEach((w, i) => {
      const before = model.shown
      if (model.hear(w, 8 * 60 + 20 + i / 6, i * 10_000) !== before) shown.push({ index: model.shown, at: i * 10_000, since: model.shownSince })
    })
    expect(shown.map((s) => s.index)).toEqual([0, 1])
    const prayer = shown[1]
    // The screen moved after the prayer began; the belief puts its start within two windows of it.
    expect(prayer.since).not.toBeNull()
    expect(prayer.since!).toBeLessThanOrEqual(prayer.at)
    expect(Math.abs(prayer.since! - 180 * 10_000)).toBeLessThanOrEqual(20_000)
    // Never before the first window heard.
    expect(shown[0].since!).toBeGreaterThanOrEqual(0)
  })

  it('counts an item that was entered late back no more than three minutes', () => {
    // No printed times, and the prayer is prayed over the keys: the screen is slow to follow it.
    const parts: SessionPart[] = PARTS.map((s) => ({ ...s, begin: null }))
    const overKeys = (): HeardWindow => ({ ...prayed(), voiced: 7, speech: 2, flat: 1, words: 14 })
    const model = new SessionModel(parts)
    let moved: { at: number; since: number | null } | null = null
    ;[...times(120, sung), ...times(80, overKeys)].forEach((w, i) => {
      const before = model.shown
      if (model.hear(w, null, i * 10_000) !== before && model.shown === 1) moved ??= { at: i * 10_000, since: model.shownSince }
    })
    expect(moved).not.toBeNull()
    const { at, since } = moved!
    // Entered more than three minutes after the prayer began at 20:00 (window 120).
    expect(at - 120 * 10_000).toBeGreaterThan(180_000)
    // Counted back from the move, to no earlier than three minutes before it (the window closes 13 s after it begins).
    expect(since!).toBeLessThan(at)
    expect(since!).toBeGreaterThanOrEqual(at + 13_000 - 180_000)
  })

  it('says nothing of when an item began without the times of its windows, or once the operator placed it', () => {
    const model = new SessionModel(PARTS)
    run(model, 8 * 60 + 20, times(30, sung))
    expect(model.shown).toBe(0)
    expect(model.shownSince).toBeNull()
    const timed = new SessionModel(PARTS)
    times(30, sung).forEach((w, i) => timed.hear(w, 8 * 60 + 20 + i / 6, i * 10_000))
    expect(timed.shownSince).not.toBeNull()
    timed.place(1, 8 * 60 + 25)
    expect(timed.shownSince).toBeNull()
  })

  it('starts from where the operator put it and only goes on from there', () => {
    const model = new SessionModel(PARTS)
    run(model, 8 * 60 + 20, times(30, sung))
    model.place(2, 8 * 60 + 25)
    expect(model.shown).toBe(2)
    // Singing heard after it does not take the screen back.
    const moves = run(model, 8 * 60 + 25, times(30, sung))
    expect(moves).toEqual([])
    expect(model.shown).toBe(2)
  })
})

describe('SessionModel and who is at the microphone', () => {
  /** The shipped tables with some of the filter's numbers changed, to show one rule at a time. */
  const withParams = (params: Record<string, number>): Trained => ({ ...(TRAINED as Trained), params: { ...(TRAINED as Trained).params, ...params } })
  /** A speaker's voice over a window: five unit embeddings summed, pointing one way (`a` and `b` at right angles). */
  const voiceSumOf = (who: 'a' | 'b'): Float64Array => Float64Array.from({ length: 8 }, (_, i) => (i === (who === 'a' ? 0 : 1) ? 5 : 0))
  const said = (make: () => HeardWindow, voice: number | null, who: 'a' | 'b' | null = null) => (): HeardWindow => ({
    ...make(),
    voice,
    voiceSum: who ? voiceSumOf(who) : null
  })
  /** A window with who is speaking against who spoke last (HeardWindow.turn), and the voice against the minute before last. */
  const turned = (make: () => HeardWindow, turn: number | null, voice: number | null = null) => (): HeardWindow => ({ ...make(), turn, voice })
  /** The voice rules shipped before the turn: a part ends on a voice unlike the minute before last, and the quick move takes one, with nothing held for somebody new. */
  const byVoice = { edgeVoice: 1, edgeTurn: 0, quickTurn: 0, turnGate: 0 }
  const closed = (): HeardWindow => ({
    voiced: 3,
    speech: 7,
    flat: 0,
    words: 26,
    text: 'the grace of our lord jesus christ and the fellowship of the holy spirit be with you go in peace god bless you see you next sunday',
    refs: 0,
    lyric: 0,
    followed: 0,
    shift: 0.3
  })

  it('ends an item more readily when somebody new takes the microphone', () => {
    const pastPraise = (trained: Trained, window: HeardWindow): number => {
      const model = new SessionModel(PARTS, trained)
      run(model, 8 * 60 + 20, [...times(100, turned(sung, null, 0.9)), window])
      return model.belief!.parts[1]
    }
    // The same prayer heard at 08:36:40, four minutes before its printed time: from somebody new, or the praise leader going on.
    const shipped = TRAINED as Trained
    expect(pastPraise(shipped, turned(prayed, 0.1, 0.9)())).toBeGreaterThan(3 * pastPraise(shipped, turned(prayed, 0.95, 0.9)()))
    // With the voice rules, a voice unlike the minute before last.
    const voice = withParams(byVoice)
    expect(pastPraise(voice, turned(prayed, null, 0.1)())).toBeGreaterThan(3 * pastPraise(voice, turned(prayed, null, 0.95)()))
  })

  it('with the voice rules, moves at once on a new voice once the belief is past the item shown, without waiting for it to settle', () => {
    // Settled means all but sure here, so only the new voice can move it early.
    const trained = withParams({ ...byVoice, enter: 0.999 })
    // A new voice reads as new for its first minute: until the minute before last (25 to 75 s back) is its own.
    const prayerFrom = (voice: number) => {
      const model = new SessionModel(PARTS, trained)
      return run(model, 8 * 60 + 20, [...times(120, said(sung, 0.9)), ...times(6, said(prayed, voice)), ...times(30, said(prayed, 0.9))])
    }
    const fresh = prayerFrom(0.1)
    const same = prayerFrom(0.9)
    expect(fresh.map((m) => m.index)).toEqual([0, 1])
    expect(same.map((m) => m.index)).toEqual([0, 1])
    // A new voice: within the prayer's first three windows (08:40 to 08:40:20).
    expect(fresh[1].minute).toBeLessThanOrEqual(8 * 60 + 40 + 2 / 6 + 1e-9)
    expect(same[1].minute).toBeGreaterThan(fresh[1].minute)
  })

  it('keeps a spoken item while its own voice is still the one heard, unless the belief is sure it is over', () => {
    const SERMON: SessionPart[] = [
      { kind: 'word', begin: 8 * 60 + 50, seconds: 1800 },
      { kind: 'closing', begin: 9 * 60 + 20, seconds: 600 }
    ]
    const endOfSermon = (trained: Trained, who: 'a' | 'b') => {
      const model = new SessionModel(SERMON, trained)
      model.place(0, 8 * 60 + 50)
      // The preacher for half an hour; then three minutes of the closing words, said by the preacher (a) or by somebody else (b).
      const closing = who === 'a' ? said(closed, 0.9, 'a') : said(closed, 0.1, 'b')
      return run(model, 8 * 60 + 50, [...times(180, said(preached, 0.9, 'a')), ...times(18, closing)])
    }
    const never = withParams({ sure: 2 })
    // The preacher saying the grace at the end of the sermon is still the sermon.
    expect(endOfSermon(never, 'a')).toEqual([])
    // Without the rule it would have moved on.
    expect(endOfSermon(withParams({ sure: 2, ownerSim: 2 }), 'a').map((m) => m.index)).toEqual([1])
    // Somebody else saying it is the closing.
    expect(endOfSermon(never, 'b').map((m) => m.index)).toEqual([1])
  })

  it('places the service only once the belief has settled on one item', () => {
    const firstPlaced = (trained: Trained) => {
      const model = new SessionModel(PARTS, trained)
      // The stream joins at 08:39 as the praise gives way to prayer: four sung windows, then prayer.
      const windows = [...times(4, said(sung, 0.9)), ...times(30, said(prayed, 0.9))]
      for (const [i, w] of windows.entries()) {
        if (model.hear(w, 8 * 60 + 39 + i / 6) >= 0) return { window: i, index: model.shown, belief: model.belief!.parts[model.shown] }
      }
      return null
    }
    const bar = (TRAINED as Trained).params.placeBest
    const settled = firstPlaced(TRAINED as Trained)!
    expect(settled).toMatchObject({ index: 1 })
    expect(settled.belief).toBeGreaterThanOrEqual(bar)
    // Placed on the first window it could be, with the belief still split, it opens on the praise that is ending.
    const eager = firstPlaced(withParams({ placeBest: 0 }))!
    expect(eager).toMatchObject({ index: 0 })
    expect(eager.window).toBeLessThan(settled.window)
  })

  it('moves into a spoken item only once somebody new has spoken, unless the belief is sure', () => {
    // The praise until 08:40, then the prayer: a voice unlike the singing, and somebody new speaking or the praise leader going on.
    const prayerAt = (trained: Trained, turn: number) => {
      const model = new SessionModel(PARTS, trained)
      return run(model, 8 * 60 + 20, [...times(120, turned(sung, null, 0.9)), turned(prayed, turn, 0.1)(), ...times(40, turned(prayed, 0.9, 0.9))])
    }
    const gated = withParams({ turnGate: 12, gateSure: 0.999, turnBelow: 0.4 })
    const open = withParams({ turnGate: 0, turnBelow: 0.4 })
    const fresh = prayerAt(gated, 0.1)
    const same = prayerAt(gated, 0.9)
    expect(fresh.map((m) => m.index)).toEqual([0, 1])
    expect(same.map((m) => m.index)).toEqual([0, 1])
    // Somebody new: as soon as without the gate.
    expect(fresh[1].minute).toBe(prayerAt(open, 0.1)[1].minute)
    // The same voice going on: held until the belief is all but sure.
    expect(same[1].minute).toBeGreaterThan(fresh[1].minute)
    expect(same[1].minute).toBeGreaterThan(prayerAt(open, 0.9)[1].minute)
  })

  it('moves into a spoken item without anybody new once nine tenths of the belief is past the item shown (gateSure)', () => {
    /*
     * The praise leader goes straight on into the prayer at 08:36, four
     * minutes before its printed time: no new voice, so the gate holds the
     * praise until the belief is past it. At 0.95 the prayer waited a window
     * more; on 28 services 0.9 put two more parts up within 30 s with no more
     * wrong moves (13 Dec).
     */
    const prayerAt = (trained: Trained) =>
      run(new SessionModel(PARTS, trained), 8 * 60 + 20, [...times(96, turned(sung, null, 0.9)), ...times(60, turned(prayed, 0.9, 0.9))])
    const shipped = prayerAt(TRAINED as Trained)
    const surer = prayerAt(withParams({ gateSure: 0.95 }))
    expect(shipped.map((m) => m.index)).toEqual([0, 1])
    expect(shipped[1].minute).toBeLessThan(surer[1]?.minute ?? Infinity)
  })

  it('does not hold singing for somebody new to speak', () => {
    // Prayer from 08:40, then the sermon's place taken by a song: a sung item is not gated.
    const SUNG: SessionPart[] = [
      { kind: 'prayer', begin: 8 * 60 + 40, seconds: 600 },
      { kind: 'praise', begin: 8 * 60 + 50, seconds: 900 }
    ]
    const songAt = (trained: Trained) => {
      const model = new SessionModel(SUNG, trained)
      model.place(0, 8 * 60 + 40)
      return run(model, 8 * 60 + 40, [...times(60, turned(prayed, 0.9)), ...times(30, turned(sung, null))])
    }
    expect(songAt(withParams({ turnGate: 12, gateSure: 0.999 }))).toEqual(songAt(withParams({ turnGate: 0 })))
    expect(songAt(withParams({ turnGate: 12, gateSure: 0.999 })).map((m) => m.index)).toEqual([1])
  })

  it('moves at once when somebody new speaks once the belief is past the item shown (quickTurn)', () => {
    // Settled means all but sure here, so only somebody new can move it early.
    // A voice unlike the minute before last either way: with quickTurn only who spoke last counts.
    const prayerFrom = (turn: number) => {
      const model = new SessionModel(PARTS, withParams({ enter: 0.999, quickTurn: 1, turnBelow: 0.4 }))
      return run(model, 8 * 60 + 20, [...times(120, turned(sung, null, 0.9)), ...times(6, turned(prayed, turn, 0.1)), ...times(30, turned(prayed, 0.9, 0.9))])
    }
    const fresh = prayerFrom(0.1)
    const same = prayerFrom(0.9)
    expect(fresh.map((m) => m.index)).toEqual([0, 1])
    expect(fresh[1].minute).toBeLessThanOrEqual(8 * 60 + 40 + 2 / 6 + 1e-9)
    expect(same[1]?.minute ?? Infinity).toBeGreaterThan(fresh[1].minute)
  })

  it('moves on somebody new speaking once a third of the belief is past the item shown', () => {
    // The prayer from 08:38, two minutes before its printed time, from somebody new; settled means all but sure here.
    const prayerFrom = (trained: Trained) =>
      run(new SessionModel(PARTS, trained), 8 * 60 + 20, [...times(108, turned(sung, null, 0.9)), ...times(6, turned(prayed, 0.1, 0.9)), ...times(30, turned(prayed, 0.9, 0.9))])
    expect((TRAINED as Trained).params.quick).toBeLessThan(0.5)
    const shipped = prayerFrom(withParams({ enter: 0.999 }))
    const half = prayerFrom(withParams({ enter: 0.999, quick: 0.5 }))
    expect(shipped.map((m) => m.index)).toEqual([0, 1])
    // A third of the belief past the praise is enough at the prayer's second window; half of it waits a window more.
    expect(shipped[1].minute).toBeLessThan(half[1].minute)
  })

  it('holds nothing for somebody new while no window has said who is at the microphone', () => {
    // Without the speaker model every window's voice and turn are unknown.
    const gated = withParams({ turnGate: 12, gateSure: 0.999 })
    const open = withParams({ turnGate: 0 })
    const unheard = (trained: Trained) => run(new SessionModel(PARTS, trained), 8 * 60 + 20, [...times(120, sung), ...times(40, prayed)])
    expect(unheard(gated)).toEqual(unheard(open))
    // With voices heard and nobody new speaking, the same prayer is held.
    const heard = (trained: Trained) => run(new SessionModel(PARTS, trained), 8 * 60 + 20, [...times(120, turned(sung, null, 0.9)), ...times(40, turned(prayed, null, 0.9))])
    expect(heard(gated)[1]?.minute ?? Infinity).toBeGreaterThan(heard(open)[1].minute)
  })

  it('takes no greeting from a song: a welcome song is not somebody taking the microphone (greetSpoken)', () => {
    // At 08:36:40, four minutes before the prayer's printed time, a window of greetings: sung, or spoken.
    const greeting = 'good morning welcome welcome we welcome you'
    const pastPraise = (greetSpoken: number, window: HeardWindow): number => {
      const model = new SessionModel(PARTS, withParams({ greetSpoken }))
      run(model, 8 * 60 + 20, [...times(100, sung), window])
      return model.belief!.parts[1]
    }
    const welcomeSong = { ...sung(), text: greeting }
    expect(pastPraise(1, welcomeSong)).toBeLessThan(pastPraise(0, welcomeSong))
    const welcomed = { ...prayed(), text: greeting }
    expect(pastPraise(1, welcomed)).toBe(pastPraise(0, welcomed))
    expect(pastPraise(1, welcomed)).toBeGreaterThan(pastPraise(1, welcomeSong))
  })
})

describe('RoomWindows', () => {
  it('gathers ten seconds at a time and closes a window once its words have had time to settle', () => {
    const room = new RoomWindows()
    for (let s = 0; s < 12; s += 1) room.sound(s, 1, s < 6 ? 'voiced' : 'speech', null)
    room.timedWords(
      [
        ['let', 8.5],
        ['us', 8.8],
        ['pray', 9.2],
        ['father', 10.4]
      ],
      0
    )
    // Not yet: the window's last words may still be settling.
    expect(room.close(12)).toEqual([])
    const [first] = room.close(13)
    expect(first.t).toBe(0)
    expect(first.window).toMatchObject({ voiced: 6, speech: 4, words: 3, text: 'let us pray' })
  })

  it('puts words heard after their window closed in the next one', () => {
    const room = new RoomWindows()
    for (let s = 0; s < 14; s += 1) room.sound(s, 1, 'speech', null)
    room.close(14)
    room.timedWords([['late', 9.5]], 0)
    for (let s = 14; s < 24; s += 1) room.sound(s, 1, 'speech', null)
    const [next] = room.close(24)
    expect(next.t).toBe(10)
    expect(next.window.text).toBe('late')
  })

  it('measures a new voice at the microphone against the minute before last', () => {
    const room = new RoomWindows()
    const flat = Array.from({ length: 20 }, () => 0)
    const tilted = Array.from({ length: 20 }, (_, b) => (b < 10 ? 2 : -2))
    for (let s = 0; s < 100; s += 1) room.sound(s, 1, 'speech', s < 90 ? flat : tilted)
    const closed = room.close(103)
    const last = closed[closed.length - 1]
    expect(last.t).toBe(90)
    expect(last.window.shift).toBeCloseTo(2, 5)
    // The same voice as before: no change.
    expect(closed[closed.length - 2].window.shift).toBeCloseTo(0, 5)
    // Silence has no shape.
    room.sound(103, 1, 'silence', tilted)
    for (let s = 104; s < 114; s += 1) room.sound(s, 1, 'silence', null)
    expect(room.close(114)[0].window.shift).toBeNull()
  })

  /** A speaker embedding pointing mostly one way: voices `a` and `b` are nearly at right angles. */
  const voiceOf = (who: 'a' | 'b', wobble = 0): Float32Array => {
    const e = new Float32Array(8)
    e[who === 'a' ? 0 : 1] = 1
    e[2] = wobble
    return e
  }

  it('hears who is at the microphone: the same voice as the minute before last, or another', () => {
    const room = new RoomWindows()
    const closed: Array<{ t: number; window: HeardWindow }> = []
    for (let s = 0; s < 140; s += 1) {
      room.sound(s, 1, 'speech', null)
      // The engine embeds each two seconds once they are heard, from second 0.
      if (s % 2 === 1) room.voice(s - 1, voiceOf(s < 100 ? 'a' : 'b', (s % 4) / 10))
      closed.push(...room.close(s + 1))
    }
    const at = (t: number): HeardWindow => closed.find((c) => c.t === t)!.window
    // Not enough heard before for a comparison.
    expect(at(20).voice).toBeNull()
    // The same speaker: alike.
    expect(at(80).voice!).toBeGreaterThan(0.95)
    // Somebody else from 100 s: the window and the five seconds before it against 25 to 75 s back.
    expect(at(100).voice!).toBeLessThan(0.4)
    // Each window's own voice: the sum of its five embeddings, each unit length.
    const own = at(120).voiceSum!
    expect(own[1] / Math.hypot(...own)).toBeGreaterThan(0.95)
    expect(Math.hypot(...own)).toBeGreaterThan(4.5)
  })

  it('counts only the seconds the gate called spoken or sung, three blocks at least', () => {
    const room = new RoomWindows()
    const closed: Array<{ t: number; window: HeardWindow }> = []
    for (let s = 0; s < 100; s += 1) {
      // Between 80 and 100 only a hum: its embeddings say nothing about who speaks.
      room.sound(s, 1, s >= 80 ? 'flat' : 'voiced', null)
      if (s % 2 === 1) room.voice(s - 1, voiceOf(s >= 80 ? 'b' : 'a'))
      closed.push(...room.close(s + 1))
    }
    const w = closed.find((c) => c.t === 80)!.window
    expect(w.voiceSum).toBeNull()
    // Its "now" holds only 76 to 80, two blocks: not enough to say.
    expect(w.voice).toBeNull()
  })

  it('hears who is speaking against who spoke last, however long the singing between', () => {
    const room = new RoomWindows()
    const closed: Array<{ t: number; window: HeardWindow }> = []
    // a speaks for 40 s, the choir sings for four minutes, a speaks again for 20 s, then b speaks.
    const who = (s: number): { reason: 'speech' | 'voiced'; voice: 'a' | 'b' } =>
      s < 40 ? { reason: 'speech', voice: 'a' } : s < 280 ? { reason: 'voiced', voice: 'b' } : s < 300 ? { reason: 'speech', voice: 'a' } : { reason: 'speech', voice: 'b' }
    for (let s = 0; s < 330; s += 1) {
      room.sound(s, 1, who(s).reason, null)
      if (s % 2 === 1) room.voice(s - 1, voiceOf(who(s - 1).voice, (s % 4) / 10))
      closed.push(...room.close(s + 1))
    }
    const at = (t: number): HeardWindow => closed.find((c) => c.t === t)!.window
    // Nobody spoke before: nothing to compare with.
    expect(at(0).turn).toBeNull()
    // a again after four minutes of singing by another voice: the same speaker.
    expect(at(280).turn!).toBeGreaterThan(0.9)
    // The voice against the minute before last calls it new: it compares with the singing.
    expect(at(280).voice!).toBeLessThan(0.4)
    // b speaking after a: somebody new.
    expect(at(300).turn!).toBeLessThan(0.4)
    // Sung seconds are not speech: no turn while only singing is heard.
    expect(at(100).turn).toBeNull()
  })

  it('needs two spoken blocks in the window and three before it to say who is speaking', () => {
    const room = new RoomWindows()
    const closed: Array<{ t: number; window: HeardWindow }> = []
    for (let s = 0; s < 40; s += 1) {
      // Spoken only from 4 to 10 (three blocks) and at 16 (one block); the rest a hum.
      room.sound(s, 1, (s >= 4 && s < 10) || s === 16 ? 'speech' : 'flat', null)
      if (s % 2 === 1) room.voice(s - 1, voiceOf('a'))
      closed.push(...room.close(s + 1))
    }
    const at = (t: number): HeardWindow => closed.find((c) => c.t === t)!.window
    expect(at(0).turn).toBeNull()
    // One spoken block in the window: too little.
    expect(at(10).turn).toBeNull()
  })

  it('counts the word triples heard that are lines of the service songs', () => {
    const room = new RoomWindows()
    room.setLyrics(
      lyricTriples([
        { slides: [{ layers: [{ kind: 'text', text: 'How great is our God\nSing with me' }, { kind: 'shape' }] }] }
      ])
    )
    for (let s = 0; s < 13; s += 1) room.sound(s, 1, 'voiced', null)
    room.timedWords(
      [
        ['How', 1],
        ['great', 1.5],
        ["is", 2],
        ['our', 2.5],
        ['God!', 3],
        ['amen', 4]
      ],
      0
    )
    // "how great is", "great is our", "is our god"; "our god amen" is not a line.
    expect(room.close(13)[0].window.lyric).toBe(3)
  })
})

describe('RoomWindows and what the tagger hears', () => {
  /** What the tagger reports for two seconds: the probabilities of TAG_LABELS, speech and singing (as a choir) as given. */
  const heard = (speech: number, sing: number): Float32Array => Float32Array.from(TAG_LABELS, (l) => (l === 'Speech' ? speech : l === 'Choir' ? sing : 0))
  /** A speaker embedding pointing mostly one way: voices `a` and `b` are nearly at right angles. */
  const voiceOf = (who: 'a' | 'b', wobble = 0): Float32Array => {
    const e = new Float32Array(8)
    e[who === 'a' ? 0 : 1] = 1
    e[2] = wobble
    return e
  }

  it('gathers what the tagger heard in each window from the two seconds that begin in it', () => {
    const room = new RoomWindows()
    const closed: Array<{ t: number; window: HeardWindow }> = []
    for (let s = 0; s < 24; s += 1) {
      // The gate calls it all sung: the praise, then from 10 s a prayer over the keyboard.
      room.sound(s, 1, 'voiced', null)
      if (s % 2 === 1) room.tags(s - 1, s < 10 ? heard(0.05, 0.9) : heard(0.85, 0.02))
      closed.push(...room.close(s + 1))
    }
    const at = (t: number): HeardWindow => closed.find((c) => c.t === t)!.window
    expect(at(0).tags).toMatchObject({ n: 5 })
    expect(at(0).tags!.sing).toBeCloseTo(0.9, 5)
    expect(at(10).tags!.speech).toBeCloseTo(0.85, 5)
    expect(at(10).tags!.sing).toBeCloseTo(0.02, 5)
  })

  it('lets go of two seconds the tagger reports after their window closed, and has no tags without a tagger', () => {
    const room = new RoomWindows()
    for (let s = 0; s < 13; s += 1) room.sound(s, 1, 'speech', null)
    const [first] = room.close(13)
    expect(first.window.tags).toBeNull()
    // Too late for window 0, and not the next window's.
    room.tags(8, heard(1, 0))
    for (let s = 13; s < 23; s += 1) room.sound(s, 1, 'speech', null)
    const [next] = room.close(23)
    expect(next.t).toBe(10)
    expect(next.window.tags).toBeNull()
  })

  it('does not take a singer for somebody new: a spoken block counts for who is speaking only if the tagger heard more speech than singing', () => {
    const windows = (tagged: boolean): ((t: number) => HeardWindow) => {
      const room = new RoomWindows()
      const closed: Array<{ t: number; window: HeardWindow }> = []
      // a speaks for 40 s; then a choir (voice b) sings, and the gate calls every fourth second of it spoken.
      for (let s = 0; s < 64; s += 1) {
        const singing = s >= 40
        room.sound(s, 1, singing && s % 4 !== 0 ? 'voiced' : 'speech', null)
        if (s % 2 === 1) {
          room.voice(s - 1, voiceOf(singing ? 'b' : 'a', (s % 4) / 10))
          if (tagged) room.tags(s - 1, singing ? heard(0.1, 0.8) : heard(0.9, 0.01))
        }
        closed.push(...room.close(s + 1))
      }
      return (t) => closed.find((c) => c.t === t)!.window
    }
    // Without the tagger the gate's spoken seconds of the singing read as somebody new.
    expect(windows(false)(40).turn!).toBeLessThan(0.4)
    // With it they are singing: nobody new has spoken.
    expect(windows(true)(40).turn).toBeNull()
    // And a speaking is still a speaking.
    expect(windows(true)(30).turn!).toBeGreaterThan(0.9)
  })
})

describe('SessionModel and what the tagger hears', () => {
  const withParams = (params: Record<string, number>): Trained => ({ ...(TRAINED as Trained), params: { ...(TRAINED as Trained).params, ...params } })
  const tags = (speech: number, sing: number): TagWindow => ({ n: 5, speech, sing })
  /** The praise, as the gate and the tagger hear it. */
  const praised = (): HeardWindow => ({ ...sung(), tags: tags(0.05, 0.6) })
  /** Somebody praying over the keyboard (turn: against who spoke last): the gate hears it half sung, the tagger speech and no singing. */
  const prayedOver = (turn: number) => (): HeardWindow => ({ ...prayed(), voiced: 5, speech: 5, turn, tags: tags(0.65, 0.02) })
  /** Praise from 08:20 to 08:43, three minutes past its printed end; then somebody new prays. */
  const morning = (withTags: boolean): HeardWindow[] =>
    [...times(138, praised), prayedOver(0.1)(), ...times(17, prayedOver(0.9))].map((w) => (withTags ? w : { ...w, tags: null }))
  const prayerAt = (moves: Array<{ minute: number; index: number }>): number => moves.find((m) => m.index === 1)?.minute ?? Infinity

  it('moves out of the praise as somebody new begins to pray over the keyboard, once the tagger hears speech and no singing (tagQuick)', () => {
    const params = withParams({ tagQuick: 0.1, tagSpeech: 0.3, tagSing: 0.15 })
    const tagged = prayerAt(run(new SessionModel(PARTS, params), 8 * 60 + 20, morning(true)))
    const untagged = prayerAt(run(new SessionModel(PARTS, params), 8 * 60 + 20, morning(false)))
    // The prayer begins at 08:43: on its first window or the next.
    expect(tagged).toBeGreaterThanOrEqual(8 * 60 + 43)
    expect(tagged).toBeLessThanOrEqual(8 * 60 + 43 + 1 / 6)
    // Without the tagger the belief has to get there first.
    expect(untagged).toBeGreaterThan(tagged)
    // Nor without the rule.
    expect(prayerAt(run(new SessionModel(PARTS, withParams({ tagQuick: 0 })), 8 * 60 + 20, morning(true)))).toBeGreaterThan(tagged)
  })
})

describe('SegmentTracker with the session model', () => {
  const sheet = (): Session[] => [
    { id: 'a', name: 'Praise & Worship', start: '08:20', duration: 1200, kind: 'praise', triggered: false },
    { id: 'b', name: 'Prayer Session', start: '08:40', duration: 600, kind: 'prayer', triggered: false },
    { id: 'c', name: 'The WORD', start: '08:50', duration: 1800, kind: 'word', triggered: false }
  ]
  const wall = (minutes: number): Date => new Date(2026, 10, 29, Math.floor(minutes / 60), Math.floor(minutes % 60), Math.round((minutes % 1) * 60))

  /** Hears windows from `from` (minutes), advancing after each; the moves made. */
  const hearAll = (tracker: SegmentTracker, from: number, windows: HeardWindow[]) => {
    const moves: Array<{ minute: number; to: number; reason: string }> = []
    windows.forEach((w, i) => {
      const minute = from + i / 6
      tracker.hear(w, wall(minute))
      const move = tracker.advance((minute - from) * 60_000 + 10_000, wall(minute + 1 / 6))
      if (move) moves.push({ minute, to: move.to, reason: move.reason })
    })
    return moves
  }

  it('moves on when the room does, not when the clock does', () => {
    const tracker = new SegmentTracker(sheet())
    // The praise runs ten minutes over its printed end.
    const moves = hearAll(tracker, 8 * 60 + 20, [...times(180, sung), ...times(30, prayed)])
    // Into the praise once the room is heard in it (started inside its printed time), then by the room.
    expect(moves.map((m) => m.to)).toEqual([0, 1])
    expect(moves[1].reason).toBe('heard')
    expect(moves[1].minute).toBeGreaterThanOrEqual(8 * 60 + 50)
    expect(tracker.confidence(0)).toBeGreaterThan(50)
  })

  it('says when the room began the item a heard move enters, which is before the move', () => {
    const tracker = new SegmentTracker(sheet())
    const from = 8 * 60 + 20
    const moves: Array<{ to: number; reason: string; at: number; began?: number }> = []
    ;[...times(180, sung), ...times(30, prayed)].forEach((w, i) => {
      const minute = from + i / 6
      tracker.hear(w, wall(minute), i * 10_000)
      const at = i * 10_000 + 10_000
      const move = tracker.advance(at, wall(minute + 1 / 6))
      if (move) moves.push({ to: move.to, reason: move.reason, at, began: move.began })
    })
    expect(moves.map((m) => m.to)).toEqual([0, 1])
    const prayer = moves[1]
    expect(prayer.reason).toBe('heard')
    expect(prayer.began).toBeDefined()
    expect(prayer.began!).toBeLessThan(prayer.at)
    // Prayer began at window 180: within two windows of it.
    expect(Math.abs(prayer.began! - 180 * 10_000)).toBeLessThanOrEqual(20_000)
    // An operator's move is now.
    expect(tracker.moveTo(2, 2_200_000, 'operator', wall(from + 36))?.began).toBeUndefined()
  })

  it('keeps the operator’s choice and goes on from it', () => {
    const tracker = new SegmentTracker(sheet())
    hearAll(tracker, 8 * 60 + 20, times(12, sung))
    tracker.moveTo(1, 120_000, 'operator', wall(8 * 60 + 22))
    expect(tracker.state.index).toBe(1)
    // Still singing, but the operator said prayer: nothing automatic takes it back.
    const moves = hearAll(tracker, 8 * 60 + 22, times(60, sung))
    expect(moves.filter((m) => m.to < 1)).toEqual([])
  })

  it('leaves a sheet without times to the rules that go by ear', () => {
    const tracker = new SegmentTracker(sheet().map((s) => ({ ...s, start: undefined })))
    hearAll(tracker, 8 * 60 + 20, times(30, sung))
    expect(tracker.belief).toBeNull()
  })

  it('waits for the room when the stream starts inside the service’s first item’s printed time', () => {
    // Started at 08:25, five minutes into the praise's printed time: the room may not be in it.
    const late = new SegmentTracker(sheet())
    expect(late.advance(1_000, wall(8 * 60 + 25))).toBeNull()
    expect(late.advance(61_000, wall(8 * 60 + 26))).toBeNull()
    // Sustained singing heard: the praise.
    late.observeSinging(65_000)
    expect(late.advance(66_000, wall(8 * 60 + 26 + 5 / 60))?.to).toBe(0)
    // Or its first window mostly sung, without waiting for a minute of it; a quiet countdown opens nothing.
    const sungAt = new SegmentTracker(sheet())
    sungAt.hear(quiet(), wall(8 * 60 + 25))
    expect(sungAt.advance(15_000, wall(8 * 60 + 25 + 15 / 60))).toBeNull()
    sungAt.hear(sung(), wall(8 * 60 + 25 + 10 / 60))
    expect(sungAt.advance(25_000, wall(8 * 60 + 25 + 25 / 60))?.to).toBe(0)
    // Started before its printed time, the clock opens it on time.
    const early = new SegmentTracker(sheet())
    expect(early.advance(1_000, wall(8 * 60 + 19 + 30 / 60))).toBeNull()
    expect(early.advance(36_000, wall(8 * 60 + 20 + 5 / 60))?.to).toBe(0)
    // Started inside a later item's printed time, the clock's item stands.
    expect(new SegmentTracker(sheet()).advance(1_000, wall(8 * 60 + 45))?.to).toBe(1)
  })

  it('does not open on an item printed before the service, however much of it is left', () => {
    const withEarlier = (): Session[] => [
      { id: 'w', name: "Worker's Prayer Meeting", start: '07:45', duration: 900, kind: 'prayer', triggered: false },
      { id: 's', name: 'Sunday School', start: '08:00', duration: 1200, kind: 'other', triggered: false },
      ...sheet()
    ]
    // Started at 08:19:20, during the countdown: Sunday School is not on the stream.
    const early = new SegmentTracker(withEarlier())
    expect(early.advance(1_000, wall(8 * 60 + 19 + 20 / 60))).toBeNull()
    // The praise on its printed time.
    expect(early.advance(46_000, wall(8 * 60 + 20 + 5 / 60))?.to).toBe(2)
    // Started at 07:50 or 08:05, with a quarter of an hour of the prayer meeting or Sunday School printed: the screens wait for the service itself.
    for (const minute of [7 * 60 + 50, 8 * 60 + 5]) {
      const waiting = new SegmentTracker(withEarlier())
      expect(waiting.advance(1_000, wall(minute))).toBeNull()
      expect(waiting.advance(61_000, wall(minute + 1))).toBeNull()
      expect(waiting.state.index).toBe(-1)
    }
    // And within the service the clock's item stands to its last minute.
    expect(new SegmentTracker(withEarlier()).advance(1_000, wall(8 * 60 + 49 + 30 / 60))?.to).toBe(3)
  })
})
