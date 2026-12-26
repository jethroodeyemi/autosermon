/**
 * Carrying out what the room asked for — or saying why not.
 *
 * `grammar.ts` decides what a window of settled words is asking; this decides
 * whether to do it, does it, and tells the operator either way. It is the
 * half that has to remember things: which phrase has already been acted on,
 * what was on the screens before, how many times one verse has had its time
 * extended, and how to put everything back.
 *
 * Two rules here exist because replays of real services broke earlier
 * designs. A paragraph is re-read as it grows, so a phrase that fired once
 * must be dead for that paragraph — without that, one "the next verse" walked
 * a congregation from Psalm 24:3 to 24:10 in seventeen seconds. And no more
 * than one screen-changing act every six seconds, so a request discussed
 * afterwards ("thank you my dear", "you don't have it, okay") cannot restart
 * the card the congregation is reading.
 */
import { tr, trx } from '../../../../shared/i18n'
import { makeId } from '../../../../shared/defaults'
import { shownRef } from '../../../../shared/book-name'
import { playbackOrder, slidePosition, stepSlide } from '../../../../shared/stage'
import { formatRef } from '../../bible/parser'
import { overlapScore } from '../detect'
import { read, type Intent, type Reading, type World } from './grammar'
import { log } from '../../../log'
import type { ServiceContext } from '../../../context'
import type { ReadingFollower } from '../reading'
import type {
  HeardRequest,
  Id,
  ProgramContent,
  RequestMode,
  Verse,
  VerseRef
} from '../../../../shared/types'

/** The same words for the rules, which are in English (asked.ts), and how to tell what was said from what a rule read. */
export interface AskedWords {
  window: string
  fresh: string
  said: (heard: string) => string
}

export interface Requests {
  /**
   * A settled paragraph, and the words that arrived since the last look.
   * Returns true when it acted, so the older voice commands stand aside.
   */
  observe: (lineId: string, window: string, fresh: string, heardAt?: number, asked?: AskedWords) => boolean
  /** Put back what an act replaced. */
  undo: (id: Id) => boolean
  /** Carry out something that was only offered. */
  accept: (id: Id) => boolean
  /** A new service: forget every phrase, every snapshot and every hold. */
  reset: () => void
  /** The requests told to the windows since the last reset, newest first, as the rail lists them. */
  heard: () => HeardRequest[]
}

/** As many as the rail keeps. */
const HEARD_KEPT = 60

/** One screen-changing act every six seconds, corrections aside. */
const ACT_EVERY_MS = 6_000
/** How long an act can be taken back from the operator's strip. */
const UNDO_MS = 60_000
/** Three undos this close together and the layer stops acting for the session. */
const UNDO_STORM_MS = 120_000
/** What the app itself put up lately, for "bring it back". */
const HISTORY = 10
/** A deictic request waits this long for the reference it did not name. */
const STAND_BY_MS = 30_000
/** A verse is held while the room is still reading it aloud. */
const IMPLICIT_HOLD = 0.5
/** How many times one verse may have its clear time extended. */
const HOLD_RENEWALS = 3

/**
 * What an offer would do, as the operator's strip says it with its target:
 * "show John 3:16", "next verse", "switch to GNT". A song stays "song": the
 * strip opens it from the library rather than carrying it out.
 */
const offerAction = (intent: Intent): string => {
  switch (intent.do) {
    case 'show-ref':
      return trx('verb', 'show')
    case 'verse-step':
      return intent.delta > 0 ? tr('next verse') : tr('previous verse')
    case 'verse-goto':
      return tr('verse {number}', { number: intent.verse })
    case 'chapter-step':
      return intent.delta > 0 ? tr('next chapter') : tr('previous chapter')
    case 'slide-step':
      return intent.delta > 0 ? tr('next slide') : tr('previous slide')
    case 'slide-goto':
      return tr('slide {number}', { number: intent.index + 1 })
    case 'restore':
      return tr('put back')
    case 'hold':
      return tr('hold')
    case 'release':
      return tr('release')
    case 'translation':
      return tr('switch to')
    case 'stand-by':
      return tr('stand by')
    default:
      return intent.do
  }
}

const changesScreen = (intent: Intent): boolean =>
  intent.do === 'show-ref' ||
  intent.do === 'verse-step' ||
  intent.do === 'verse-goto' ||
  intent.do === 'chapter-step' ||
  intent.do === 'slide-step' ||
  intent.do === 'slide-goto' ||
  intent.do === 'restore' ||
  intent.do === 'translation'

const sameContent = (a: ProgramContent | null, b: ProgramContent | null): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export const createRequests = (ctx: ServiceContext, follower?: ReadingFollower): Requests => {
  /** Phrases already acted on, per paragraph: the fix for a growing window. */
  let ledger = new Map<string, Set<string>>()
  let history: Array<{ content: ProgramContent; at: number }> = []
  let undoRing: Array<{ id: Id; content: ProgramContent | null; at: number; until: number }> = []
  let offers = new Map<Id, { reading: Reading; heardAt?: number; at: number }>()
  let lastActAt = -Infinity
  let lastRef: { ref: VerseRef; at: number } | null = null
  let recentRefs: Array<{ ref: VerseRef; at: number }> = []
  let standByUntil = 0
  let holdsUsed = 0
  let heldContent: ProgramContent | null = null
  let undosAt: number[] = []
  /** Set when three undos in two minutes drop the layer back for this session. */
  let quietened = false
  /** What this layer put on the screens, so it knows the screen is its own. */
  let ours: ProgramContent | null = null
  /**
   * The id of the request being carried out: what its undo is filed under,
   * and what the rail shows it as. Two ids used to be made — one for the
   * undo, one for the line on the rail — so Undo on the rail, which sends
   * the line's id, never found anything and always said it was too late.
   */
  let acting: Id | null = null
  /** An offer that was accepted, by the id of the act that carried it out. */
  let acceptedAs = new Map<Id, Id>()

  const mode = (): RequestMode => (quietened ? 'suggest' : ctx.settings().voice.requests.mode)

  /** What the rail shows, kept so a window loaded again mid-service gets it back. */
  let heard: HeardRequest[] = []

  const say = (request: HeardRequest): void => {
    heard = [request, ...heard].slice(0, HEARD_KEPT)
    ctx.emit({ type: 'transcription:request', request })
  }

  const holdMs = (): number => {
    const seconds = ctx.settings().display.autoClearSeconds
    if (!seconds || seconds <= 0) return 0
    /*
     * Over the singing, for one reading only.
     *
     * A third of the requests in the recordings fall inside praise or
     * prayer, so a singing gate would drop the feature; but a verse
     * outranks a song slide for its whole clear time, and the choir must
     * not lose the screens for two minutes because somebody asked for a
     * verse. Forty-five seconds is one reading.
     */
    const singing = ctx.services.director?.state().singingNow === true
    return (singing ? Math.min(seconds, 45) : seconds) * 1000
  }

  const versesFor = (translation: string, ref: VerseRef): Verse[] => {
    try {
      return ctx.services.bible?.verses(translation, ref) ?? []
    } catch {
      return []
    }
  }

  const remember = (): void => {
    const content = ctx.services.program?.state().content ?? null
    if (!content) return
    if (history[0] && sameContent(history[0].content, content)) return
    history = [{ content, at: Date.now() }, ...history].slice(0, HISTORY)
  }

  const showContent = (content: ProgramContent, heardAt?: number): boolean => {
    const before = ctx.services.program?.state().content ?? null
    const id = acting ?? makeId()
    const shown = ctx.services.program?.show(content, { holdMs: holdMs(), rank: 'verse', heardAt, settled: true })
    if (shown === false) return false
    undoRing = [{ id, content: before, at: Date.now(), until: Date.now() + UNDO_MS }, ...undoRing].slice(0, HISTORY)
    if (before) history = [{ content: before, at: Date.now() }, ...history].slice(0, HISTORY)
    // What went up, which for a passage is its first verse (program.ts): the screen is ours while that is up.
    ours = ctx.services.program?.state().content ?? content
    heldContent = null
    holdsUsed = 0
    return true
  }

  const showRef = (ref: VerseRef, translation: string | undefined, heardAt?: number): { ok: boolean; why?: string } => {
    const wanted = translation ?? ctx.settings().bible.defaultTranslation
    const verses = versesFor(wanted, ref)
    if (!verses.length) return { ok: false, why: tr('that passage is not in {id}', { id: wanted }) }
    const content: ProgramContent = { type: 'scripture', verses, ref: formatRef(ref), translation: wanted }
    if (!showContent(content, heardAt)) return { ok: false, why: tr('the screen is busy') }
    lastRef = { ref, at: Date.now() }
    return { ok: true }
  }

  const liveScripture = (): { ref: VerseRef; verses: Verse[]; translation: string } | null => {
    const content = ctx.services.program?.state().content
    if (!content || content.type !== 'scripture' || !content.verses.length) return null
    const first = content.verses[0]
    return {
      ref: { book: first.book, bookIndex: first.bookIndex, chapter: first.chapter, verse: first.verse },
      verses: content.verses,
      translation: content.translation
    }
  }

  const worldNow = (): World => {
    const state = ctx.services.program?.state()
    const content = state?.content ?? null
    const live: World['live'] = !content
      ? null
      : content.type === 'scripture' && content.verses.length
        ? {
            kind: 'scripture',
            ref: {
              book: content.verses[0].book,
              bookIndex: content.verses[0].bookIndex,
              chapter: content.verses[0].chapter,
              verse: content.verses[0].verse
            },
            verses: content.verses,
            translation: content.translation,
            ...(content.reading && { reading: content.reading })
          }
        : content.type === 'slide'
          ? {
              kind: 'slide',
              itemId: content.itemId,
              index: content.slideIndex,
              count: ctx.services.library?.getItem(content.itemId)?.slides.length ?? 0
            }
          : { kind: 'other' }
    const installed = (() => {
      try {
        return (ctx.services.bible?.installed() ?? []).filter((t) => t.installed).map((t) => ({ id: t.id, name: t.name }))
      } catch {
        return []
      }
    })()
    return {
      live,
      /*
       * Ours when the app put it there. `shownLagMs` is only set for a show
       * that carried the time it was heard, which is exactly the app's own
       * decisions; an operator's click leaves it null.
       */
      liveIsOurs: Boolean(content) && (state?.shownLagMs !== null || sameContent(content, ours)),
      liveAt: Date.now() - (state?.shownLagMs ?? 0),
      history,
      recentRefs,
      installed,
      defaultTranslation: ctx.settings().bible.defaultTranslation,
      chapterHas: (ref) => versesFor(ctx.settings().bible.defaultTranslation, ref).length > 0,
      verseText: (ref) =>
        versesFor(ctx.settings().bible.defaultTranslation, { ...ref, endVerse: undefined })
          .map((v) => v.text)
          .join(' '),
      singing: ctx.services.director?.state().singingNow === true,
      now: Date.now()
    }
  }

  /** A reference as the operator reads it, its book named as the Bible in use names it. */
  const named = (ref: VerseRef): string => ctx.services.bible?.refShown?.(ref) ?? formatRef(ref)

  /** Carries out one intent. Returns what the operator should be told. */
  const carry = (reading: Reading, heardAt?: number): { decision: HeardRequest['decision']; action: string; target: string; why?: string } => {
    const world = worldNow()
    const intent = reading.intent
    switch (intent.do) {
      case 'notice':
        return { decision: 'declined', action: 'nothing', target: '', why: intent.why }
      case 'stand-by':
        standByUntil = Date.now() + STAND_BY_MS
        return { decision: 'acted', action: tr('standing by for the next passage'), target: '', why: undefined }
      case 'song':
        return { decision: 'offered', action: 'song', target: intent.title }
      case 'show-ref': {
        const done = showRef(intent.ref, intent.translation, heardAt)
        return done.ok
          ? { decision: 'acted', action: tr('showed {reference}', { reference: named(intent.ref) }), target: '' }
          : { decision: 'declined', action: 'nothing', target: named(intent.ref), why: done.why }
      }
      case 'verse-step': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: '', why: tr('no verse is up') }
        const next = { ...live.ref, verse: intent.from + intent.delta, endVerse: undefined }
        if (versesFor(live.translation, next).length) {
          const done = showRef(next, live.translation, heardAt)
          return done.ok
            ? { decision: 'acted', action: tr('showed {reference}', { reference: named(next) }), target: '' }
            : { decision: 'declined', action: 'nothing', target: named(next), why: done.why }
        }
        // Over the edge of the chapter, the way the older commands roll it.
        const rolled =
          intent.delta > 0
            ? { ...live.ref, chapter: live.ref.chapter + 1, verse: 1, endVerse: undefined }
            : null
        if (rolled && versesFor(live.translation, rolled).length) {
          const done = showRef(rolled, live.translation, heardAt)
          return done.ok
            ? { decision: 'acted', action: tr('showed {reference}', { reference: named(rolled) }), target: '' }
            : { decision: 'declined', action: 'nothing', target: named(rolled), why: done.why }
        }
        return { decision: 'declined', action: 'nothing', target: '', why: tr('there is no verse that way') }
      }
      case 'verse-goto': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: '', why: tr('no passage is up') }
        const next = { ...live.ref, verse: intent.verse, endVerse: undefined }
        if (!versesFor(live.translation, next).length) {
          return {
            decision: 'declined',
            action: 'nothing',
            target: named(next),
            why: tr('{book} {chapter} has no verse {number}', { book: live.verses[0]?.localBook ?? live.ref.book, chapter: live.ref.chapter, number: intent.verse })
          }
        }
        const done = showRef(next, live.translation, heardAt)
        return done.ok
          ? { decision: 'acted', action: tr('showed {reference}', { reference: named(next) }), target: '' }
          : { decision: 'declined', action: 'nothing', target: named(next), why: done.why }
      }
      case 'chapter-step': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: '', why: tr('no passage is up') }
        const next = { ...live.ref, chapter: live.ref.chapter + intent.delta, verse: 1, endVerse: undefined }
        const done = showRef(next, live.translation, heardAt)
        return done.ok
          ? { decision: 'acted', action: tr('showed {reference}', { reference: named(next) }), target: '' }
          : { decision: 'declined', action: 'nothing', target: named(next), why: done.why }
      }
      case 'slide-step':
      case 'slide-goto': {
        if (world.live?.kind !== 'slide') return { decision: 'declined', action: 'nothing', target: '', why: tr('no deck is loaded') }
        const item = ctx.services.library?.getItem(world.live.itemId)
        if (!item?.slides.length) return { decision: 'declined', action: 'nothing', target: '', why: tr('no deck is loaded') }
        /*
         * In the order the item plays, its arrangement's when it has one, from
         * the slide that is up found by its id: the desk numbers slides by the
         * item's own list and the remote by the arrangement, so the index alone
         * can mean either (shared/stage.ts). A position in that order is the
         * slide's index, as the remote's arrows send it.
         */
        const order = playbackOrder(item)
        const here = slidePosition(item, ctx.services.program?.state().content)
        let index = intent.do === 'slide-goto' ? intent.index : here < 0 ? world.live.index : here
        // As far as the deck goes, past disabled slides: three on from the second last is the last.
        if (intent.do === 'slide-step') {
          for (let left = Math.abs(intent.delta); left > 0; left -= 1) {
            const to = stepSlide(order, index, Math.sign(intent.delta))
            if (to < 0) break
            index = to
          }
        }
        const slide = order[index]
        if (!slide) return { decision: 'declined', action: 'nothing', target: '', why: tr('the deck ends there') }
        const content: ProgramContent = { type: 'slide', itemId: item.id, slideIndex: index, slide }
        return showContent(content, heardAt)
          ? { decision: 'acted', action: tr('moved to slide {number} of {total}', { number: index + 1, total: order.length }), target: '' }
          : { decision: 'declined', action: 'nothing', target: '', why: tr('the screen is busy') }
      }
      case 'restore': {
        const live = ctx.services.program?.state().content ?? null
        const back = history.find((h) => !sameContent(h.content, live))
        if (!back) return { decision: 'declined', action: 'nothing', target: '', why: tr('nothing to put back') }
        return showContent(back.content, heardAt)
          ? { decision: 'acted', action: back.content.type === 'scripture' ? tr('put back {reference}', { reference: shownRef(back.content.ref, back.content.verses) }) : tr('put back the last slide'), target: '' }
          : { decision: 'declined', action: 'nothing', target: '', why: tr('the screen is busy') }
      }
      case 'hold': {
        const content = ctx.services.program?.state().content ?? null
        if (!content) return { decision: 'declined', action: 'nothing', target: '', why: tr('nothing to hold') }
        if (!sameContent(content, heldContent)) {
          heldContent = content
          holdsUsed = 0
        }
        if (holdsUsed >= HOLD_RENEWALS) {
          return { decision: 'declined', action: 'nothing', target: '', why: tr('hold limit reached') }
        }
        holdsUsed += 1
        /*
         * The same card again, with fresh time. Never an untimed claim: a
         * verse that holds the screen with no timer refuses every song slide
         * for the rest of the service, and that is the one mistake the room
         * cannot undo by speaking.
         */
        const ms = holdMs() || 120_000
        ctx.services.program?.show(content, { holdMs: ms, rank: 'verse', settled: true })
        ours = content
        return { decision: 'acted', action: tr('held {seconds}s more ({count} of {total})', { seconds: Math.round(ms / 1000), count: holdsUsed, total: HOLD_RENEWALS }), target: '' }
      }
      case 'release':
        holdsUsed = HOLD_RENEWALS
        return { decision: 'acted', action: tr('released the hold'), target: '' }
      case 'translation': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: intent.id, why: tr('no verse is up') }
        const verses = versesFor(intent.id, live.ref)
        if (!verses.length) return { decision: 'declined', action: 'nothing', target: intent.id, why: tr('{id} has nothing for that passage', { id: intent.id }) }
        const content: ProgramContent = { type: 'scripture', verses, ref: formatRef(live.ref), translation: intent.id }
        if (!showContent(content, heardAt)) return { decision: 'declined', action: 'nothing', target: intent.id, why: tr('the screen is busy') }
        if (intent.sticky) void ctx.patchSettings({ bible: { defaultTranslation: intent.id } })
        return { decision: 'acted', action: tr('switched to {id}', { id: intent.id }), target: '' }
      }
      default:
        return { decision: 'declined', action: 'nothing', target: '', why: tr('nothing to do') }
    }
  }

  const announce = (reading: Reading, heardAt: number | undefined, decided: ReturnType<typeof carry>, id: Id = makeId()): void => {
    if (decided.decision === 'offered') offers.set(id, { reading, heardAt, at: Date.now() })
    say({
      id,
      at: Date.now(),
      heard: reading.heard,
      rule: reading.rule,
      decision: decided.decision,
      action: decided.action,
      target: decided.target,
      why: decided.why,
      undoUntil: decided.decision === 'acted' && changesScreen(reading.intent) ? Date.now() + UNDO_MS : undefined
    })
  }

  /**
   * Carries a request out and puts it on the rail under one id: the one its
   * undo is filed under. `offeredAs` is the id it was offered under, which
   * an operator who accepted it may undo it by as well.
   */
  const carryOut = (reading: Reading, heardAt?: number, offeredAs?: Id): ReturnType<typeof carry> => {
    const id = makeId()
    if (offeredAs) acceptedAs.set(offeredAs, id)
    acting = id
    let decided: ReturnType<typeof carry>
    try {
      decided = carry(reading, heardAt)
    } finally {
      acting = null
    }
    announce(reading, heardAt, decided, id)
    return decided
  }

  const offer = (reading: Reading, heardAt?: number): void => {
    const id = makeId()
    offers.set(id, { reading, heardAt, at: Date.now() })
    const target =
      reading.intent.do === 'show-ref'
        ? named(reading.intent.ref)
        : reading.intent.do === 'song'
          ? reading.intent.title
          : reading.intent.do === 'translation'
            ? reading.intent.id
            : ''
    say({
      id,
      at: Date.now(),
      heard: reading.heard,
      rule: reading.rule,
      decision: 'offered',
      action: offerAction(reading.intent),
      target
    })
  }

  const spent = (lineId: string, span: string): boolean => {
    const seen = ledger.get(lineId)
    if (seen?.has(span)) return true
    if (seen) seen.add(span)
    else ledger.set(lineId, new Set([span]))
    if (ledger.size > 40) ledger = new Map([...ledger].slice(-20))
    return false
  }

  const implicitHold = (fresh: string, said: AskedWords['said']): void => {
    const content = ctx.services.program?.state().content ?? null
    if (!content || content.type !== 'scripture' || !sameContent(content, ours)) return
    const text = content.verses.map((v) => v.text).join(' ')
    if (!text || overlapScore(fresh, text) < IMPLICIT_HOLD) return
    if (!sameContent(content, heldContent)) {
      heldContent = content
      holdsUsed = 0
    }
    if (holdsUsed >= HOLD_RENEWALS) return
    holdsUsed += 1
    const ms = holdMs() || 120_000
    ctx.services.program?.show(content, { holdMs: ms, rank: 'verse', settled: true })
    say({
      id: makeId(),
      at: Date.now(),
      heard: said(fresh.slice(-90)),
      rule: 'still-reading',
      decision: 'acted',
      action: tr('held {seconds}s more ({count} of {total})', { seconds: Math.round(ms / 1000), count: holdsUsed, total: HOLD_RENEWALS }),
      target: ''
    })
  }

  return {
    observe(lineId, window, fresh, heardAt, asked = { window, fresh, said: (heard) => heard }) {
      if (mode() === 'off') return false
      remember()
      for (const ref of (() => {
        try {
          return ctx.services.bible?.parse(fresh) ?? []
        } catch {
          return []
        }
      })()) {
        recentRefs.push({ ref, at: Date.now() })
      }
      recentRefs = recentRefs.filter((r) => Date.now() - r.at < 45_000).slice(-20)
      implicitHold(fresh, asked.said)

      const found = read(asked.window, asked.fresh, worldNow())
      const reading = found && { ...found, heard: asked.said(found.heard) }
      if (!reading) {
        /*
         * A deictic request that named nothing waits for the reference it
         * was about — "Can we have that scripture?" and, twenty-five seconds
         * later, "2 Corinthians chapter 10".
         */
        if (Date.now() < standByUntil) {
          const named = recentRefs[recentRefs.length - 1]
          if (named && Date.now() - named.at < 2_000) {
            standByUntil = 0
            const waiting: Reading = {
              intent: { do: 'show-ref', ref: named.ref },
              rule: 'stand-by',
              span: formatRef(named.ref),
              heard: asked.said(asked.fresh)
            }
            if (mode() === 'act') {
              carryOut(waiting, heardAt)
              lastActAt = Date.now()
              return true
            }
            offer(waiting, heardAt)
          }
        }
        return false
      }
      if (spent(lineId, reading.span)) return false

      /*
       * A reading being followed (reading.ts): "next verse" and "verse 12" are
       * the reader's, who is waiting on them, so they are done rather than
       * offered. "Go to verse 12" may come as fast as it is said; "next verse"
       * keeps the six seconds, since said twice it is asked once. And one the
       * follower has already moved for is not stepped again: said as the
       * reader finished a verse, the next went up with the words, and a step
       * from there put up the one after.
       */
      const followed =
        !quietened && (reading.intent.do === 'verse-step' || reading.intent.do === 'verse-goto') && follower?.following() === true
      if (followed && reading.intent.do === 'verse-step' && reading.intent.delta > 0 && follower?.answered()) {
        say({
          id: makeId(),
          at: Date.now(),
          heard: reading.heard,
          rule: reading.rule,
          decision: 'declined',
          action: 'nothing',
          target: '',
          why: tr('the next verse is already up')
        })
        return false
      }
      const screenward = changesScreen(reading.intent)
      // Inside a reading being followed, each "next verse" or "verse 9" is its own ask: short verses go by in seconds.
      const paced = !followed
      if (screenward && paced && reading.rule !== 'correction' && Date.now() - lastActAt < ACT_EVERY_MS) {
        offer(reading, heardAt)
        return false
      }
      if (mode() === 'suggest' && screenward && !followed) {
        offer(reading, heardAt)
        return false
      }
      const decided = carryOut(reading, heardAt)
      if (decided.decision === 'acted' && screenward) lastActAt = Date.now()
      return decided.decision === 'acted' && screenward
    },

    undo(asked) {
      const id = acceptedAs.get(asked) ?? asked
      const entry = undoRing.find((u) => u.id === id)
      if (!entry || Date.now() > entry.until) return false
      undoRing = undoRing.filter((u) => u.id !== id)
      if (entry.content) ctx.services.program?.show(entry.content, { holdMs: holdMs(), rank: 'verse', settled: true })
      else ctx.services.program?.clearSlide()
      ours = entry.content
      undosAt = [...undosAt.filter((at) => Date.now() - at < UNDO_STORM_MS), Date.now()]
      if (undosAt.length >= 3 && !quietened) {
        quietened = true
        ctx.toast('warn', tr('Requests from the room will now be suggested, not shown.'))
        log.warn('requests: three undos in two minutes, dropping to suggest for this session')
      }
      return true
    },

    accept(id) {
      const offered = offers.get(id)
      if (!offered) return false
      /*
       * A song is only ever offered: it is the band's to start, and the rail
       * opens it in the library instead of asking for it here. Carrying it
       * "out" used to offer it again — a second copy of the same line — and
       * report failure, because an offer is not an act.
       */
      if (offered.reading.intent.do === 'song') return false
      offers.delete(id)
      const decided = carryOut(offered.reading, offered.heardAt, id)
      if (decided.decision === 'acted' && changesScreen(offered.reading.intent)) lastActAt = Date.now()
      return decided.decision === 'acted'
    },

    reset() {
      ledger = new Map()
      history = []
      undoRing = []
      offers = new Map()
      acceptedAs = new Map()
      recentRefs = []
      lastActAt = -Infinity
      lastRef = null
      standByUntil = 0
      holdsUsed = 0
      heldContent = null
      undosAt = []
      quietened = false
      ours = null
      heard = []
    },

    heard: () => heard
  }
}
