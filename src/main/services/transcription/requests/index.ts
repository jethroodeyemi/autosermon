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
import { makeId } from '../../../../shared/defaults'
import { playbackOrder, slidePosition } from '../../../../shared/stage'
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
  RequestSettings,
  Verse,
  VerseRef
} from '../../../../shared/types'

export interface Requests {
  /**
   * A settled paragraph, and the words that arrived since the last look.
   * Returns true when it acted, so the older voice commands stand aside.
   */
  observe: (lineId: string, window: string, fresh: string, heardAt?: number) => boolean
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

/**
 * What an offer would do, as the operator's strip says it with its target:
 * "show John 3:16", "next verse", "switch to GNT". A song stays "song": the
 * strip opens it from the library rather than carrying it out.
 */
const offerAction = (intent: Intent): string => {
  switch (intent.do) {
    case 'show-ref':
      return 'show'
    case 'verse-step':
      return intent.delta > 0 ? 'next verse' : 'previous verse'
    case 'verse-goto':
      return `verse ${intent.verse}`
    case 'chapter-step':
      return intent.delta > 0 ? 'next chapter' : 'previous chapter'
    case 'slide-step':
      return intent.delta > 0 ? 'next slide' : 'previous slide'
    case 'slide-goto':
      return `slide ${intent.index + 1}`
    case 'restore':
      return 'put back'
    case 'hold':
      return 'hold'
    case 'release':
      return 'release'
    case 'take-down':
      return 'clear the screen'
    case 'translation':
      return 'switch to'
    case 'stand-by':
      return 'stand by'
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
  intent.do === 'take-down' ||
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

  const settings = (): RequestSettings => ctx.settings().voice.requests
  const mode = (): RequestSettings['mode'] => (quietened ? 'suggest' : settings().mode)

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
    if (!verses.length) return { ok: false, why: `that passage is not in ${wanted}` }
    const content: ProgramContent = { type: 'scripture', verses, ref: formatRef(ref), translation: wanted }
    if (!showContent(content, heardAt)) return { ok: false, why: 'the screen is busy' }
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
      now: Date.now(),
      settings: settings()
    }
  }

  /** Carries out one intent. Returns what the operator should be told. */
  const carry = (reading: Reading, heardAt?: number): { decision: HeardRequest['decision']; action: string; target: string; why?: string } => {
    const world = worldNow()
    const intent = reading.intent
    switch (intent.do) {
      case 'notice':
        return { decision: 'declined', action: 'nothing', target: '', why: intent.why }
      case 'stand-by':
        standByUntil = Date.now() + STAND_BY_MS
        return { decision: 'acted', action: 'standing by', target: 'for the next passage', why: undefined }
      case 'song':
        return { decision: 'offered', action: 'song', target: intent.title }
      case 'show-ref': {
        const done = showRef(intent.ref, intent.translation, heardAt)
        return done.ok
          ? { decision: 'acted', action: 'showed', target: formatRef(intent.ref) }
          : { decision: 'declined', action: 'nothing', target: formatRef(intent.ref), why: done.why }
      }
      case 'verse-step': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: '', why: 'no verse is up' }
        const next = { ...live.ref, verse: intent.from + intent.delta, endVerse: undefined }
        if (versesFor(live.translation, next).length) {
          const done = showRef(next, live.translation, heardAt)
          return done.ok
            ? { decision: 'acted', action: 'showed', target: formatRef(next) }
            : { decision: 'declined', action: 'nothing', target: formatRef(next), why: done.why }
        }
        // Over the edge of the chapter, the way the older commands roll it.
        const rolled =
          intent.delta > 0
            ? { ...live.ref, chapter: live.ref.chapter + 1, verse: 1, endVerse: undefined }
            : null
        if (rolled && versesFor(live.translation, rolled).length) {
          const done = showRef(rolled, live.translation, heardAt)
          return done.ok
            ? { decision: 'acted', action: 'showed', target: formatRef(rolled) }
            : { decision: 'declined', action: 'nothing', target: formatRef(rolled), why: done.why }
        }
        return { decision: 'declined', action: 'nothing', target: '', why: 'there is no verse that way' }
      }
      case 'verse-goto': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: '', why: 'no passage is up' }
        const next = { ...live.ref, verse: intent.verse, endVerse: undefined }
        if (!versesFor(live.translation, next).length) {
          return {
            decision: 'declined',
            action: 'nothing',
            target: formatRef(next),
            why: `${live.ref.book} ${live.ref.chapter} has no verse ${intent.verse}`
          }
        }
        const done = showRef(next, live.translation, heardAt)
        return done.ok
          ? { decision: 'acted', action: 'showed', target: formatRef(next) }
          : { decision: 'declined', action: 'nothing', target: formatRef(next), why: done.why }
      }
      case 'chapter-step': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: '', why: 'no passage is up' }
        const next = { ...live.ref, chapter: live.ref.chapter + intent.delta, verse: 1, endVerse: undefined }
        const done = showRef(next, live.translation, heardAt)
        return done.ok
          ? { decision: 'acted', action: 'showed', target: formatRef(next) }
          : { decision: 'declined', action: 'nothing', target: formatRef(next), why: done.why }
      }
      case 'slide-step':
      case 'slide-goto': {
        if (world.live?.kind !== 'slide') return { decision: 'declined', action: 'nothing', target: '', why: 'no deck is loaded' }
        const item = ctx.services.library?.getItem(world.live.itemId)
        if (!item?.slides.length) return { decision: 'declined', action: 'nothing', target: '', why: 'no deck is loaded' }
        /*
         * In the order the item plays, its arrangement's when it has one, from
         * the slide that is up found by its id: the desk numbers slides by the
         * item's own list and the remote by the arrangement, so the index alone
         * can mean either (shared/stage.ts). A position in that order is the
         * slide's index, as the remote's arrows send it.
         */
        const order = playbackOrder(item)
        const here = slidePosition(item, ctx.services.program?.state().content)
        const index =
          intent.do === 'slide-goto'
            ? intent.index
            : Math.min(order.length - 1, Math.max(0, (here < 0 ? world.live.index : here) + intent.delta))
        const slide = order[index]
        if (!slide) return { decision: 'declined', action: 'nothing', target: '', why: 'the deck ends there' }
        const content: ProgramContent = { type: 'slide', itemId: item.id, slideIndex: index, slide }
        return showContent(content, heardAt)
          ? { decision: 'acted', action: 'moved to', target: `slide ${index + 1} of ${order.length}` }
          : { decision: 'declined', action: 'nothing', target: '', why: 'the screen is busy' }
      }
      case 'restore': {
        const live = ctx.services.program?.state().content ?? null
        const back = history.find((h) => !sameContent(h.content, live))
        if (!back) return { decision: 'declined', action: 'nothing', target: '', why: 'nothing to put back' }
        return showContent(back.content, heardAt)
          ? { decision: 'acted', action: 'put back', target: back.content.type === 'scripture' ? back.content.ref : 'the last slide' }
          : { decision: 'declined', action: 'nothing', target: '', why: 'the screen is busy' }
      }
      case 'hold': {
        const content = ctx.services.program?.state().content ?? null
        if (!content) return { decision: 'declined', action: 'nothing', target: '', why: 'nothing to hold' }
        if (!sameContent(content, heldContent)) {
          heldContent = content
          holdsUsed = 0
        }
        if (holdsUsed >= settings().holdRenewals) {
          return { decision: 'declined', action: 'nothing', target: '', why: 'hold limit reached' }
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
        return { decision: 'acted', action: 'held', target: `${Math.round(ms / 1000)}s more (${holdsUsed} of ${settings().holdRenewals})` }
      }
      case 'release':
        holdsUsed = settings().holdRenewals
        return { decision: 'acted', action: 'released', target: 'the hold' }
      case 'take-down': {
        if (!settings().takeDown) return { decision: 'declined', action: 'nothing', target: '', why: 'clearing on request is off' }
        const before = ctx.services.program?.state().content ?? null
        undoRing = [{ id: acting ?? makeId(), content: before, at: Date.now(), until: Date.now() + UNDO_MS }, ...undoRing].slice(0, HISTORY)
        ctx.services.program?.clearSlide()
        ours = null
        return { decision: 'acted', action: 'cleared', target: 'the screen' }
      }
      case 'translation': {
        const live = liveScripture()
        if (!live) return { decision: 'declined', action: 'nothing', target: intent.id, why: 'no verse is up' }
        const verses = versesFor(intent.id, live.ref)
        if (!verses.length) return { decision: 'declined', action: 'nothing', target: intent.id, why: `${intent.id} has nothing for that passage` }
        const content: ProgramContent = { type: 'scripture', verses, ref: formatRef(live.ref), translation: intent.id }
        if (!showContent(content, heardAt)) return { decision: 'declined', action: 'nothing', target: intent.id, why: 'the screen is busy' }
        if (intent.sticky) void ctx.patchSettings({ bible: { defaultTranslation: intent.id } })
        return { decision: 'acted', action: 'switched to', target: intent.id }
      }
      default:
        return { decision: 'declined', action: 'nothing', target: '', why: 'nothing to do' }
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
        ? formatRef(reading.intent.ref)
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

  const implicitHold = (fresh: string): void => {
    if (!settings().holdTimer) return
    const content = ctx.services.program?.state().content ?? null
    if (!content || content.type !== 'scripture' || !sameContent(content, ours)) return
    const text = content.verses.map((v) => v.text).join(' ')
    if (!text || overlapScore(fresh, text) < IMPLICIT_HOLD) return
    if (!sameContent(content, heldContent)) {
      heldContent = content
      holdsUsed = 0
    }
    if (holdsUsed >= settings().holdRenewals) return
    holdsUsed += 1
    const ms = holdMs() || 120_000
    ctx.services.program?.show(content, { holdMs: ms, rank: 'verse', settled: true })
    say({
      id: makeId(),
      at: Date.now(),
      heard: fresh.slice(-90),
      rule: 'still-reading',
      decision: 'acted',
      action: 'held',
      target: `${Math.round(ms / 1000)}s more (${holdsUsed} of ${settings().holdRenewals})`
    })
  }

  return {
    observe(lineId, window, fresh, heardAt) {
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
      implicitHold(fresh)

      const reading = read(window, fresh, worldNow())
      if (!reading) {
        /*
         * A deictic request that named nothing waits for the reference it
         * was about — "Can we have that scripture?" and, twenty-five seconds
         * later, "2 Corinthians chapter 10".
         */
        if (Date.now() < standByUntil && settings().scripture) {
          const named = recentRefs[recentRefs.length - 1]
          if (named && Date.now() - named.at < 2_000) {
            standByUntil = 0
            const waiting: Reading = {
              intent: { do: 'show-ref', ref: named.ref },
              rule: 'stand-by',
              span: formatRef(named.ref),
              heard: fresh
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
          why: 'the next verse is already up'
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
        ctx.toast('warn', 'Requests from the room will now be suggested, not shown.')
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
