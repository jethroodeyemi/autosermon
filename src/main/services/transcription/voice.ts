/**
 * Voice commands.
 *
 * Matched against final transcript lines only. To keep ordinary preaching from
 * driving the output, a command must be the entire utterance or its whole
 * trailing clause — "now, next slide" fires, "we should move on to the next
 * slide in a moment" does not.
 */
import { normaliseNumberWords, formatRef } from './detect'
import type { ServiceContext } from '../../context'
import type { BibleTranslation, ProgramContent, Slide, Verse, VerseRef } from '../../../shared/types'

/** Longest chapter in the canon (Psalm 119) — the upper bound when probing. */
const MAX_VERSE = 176

interface ProgramExtras {
  /** Published by the program service; not part of the frozen Services shape. */
  blackout?: (on: boolean) => void
}

const normalise = (text: string): string =>
  normaliseNumberWords(text)
    .toLowerCase()
    .replace(/[^\w\s:-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The utterance itself, plus its final clause when the line has punctuation. */
const candidates = (raw: string): string[] => {
  const whole = normalise(raw)
  const clauses = raw.split(/[,.;:!?]+/).map((part) => normalise(part)).filter(Boolean)
  const tail = clauses.length ? clauses[clauses.length - 1] : ''
  return tail && tail !== whole ? [whole, tail] : [whole]
}

export interface VoiceCommands {
  /** Returns true when the line was consumed as a command. */
  handle: (text: string) => boolean
}

export const createVoiceCommands = (ctx: ServiceContext): VoiceCommands => {
/**
 * Commands that change what the congregation is looking at are opt-in, and
 * that is all of them.
 *
 * This used to say scripture navigation "only moves the operator's own view
 * and is always available", and it was not true of the code underneath it:
 * `showRef` calls `program.show`, the live output, the same call every other
 * path uses. So "next verse", "go to verse 4" and both ways of naming a
 * translation were changing the screens on any church running local
 * transcription, with no switch to turn them off — and the translation rule
 * fires on the tail of an ordinary sentence, so "...it is written in the King
 * James" re-rendered the live verse and kept that translation for the rest of
 * the morning.
 *
 * The Hotkeys settings page exposes exactly this one switch, and it must be
 * the same key the page writes.
 */
  const slideControlEnabled = (): boolean =>
    ctx.settings().hotkeys.voiceSlideControl?.enabled === true
  const slidesEnabled = (): boolean => ctx.settings().songs.hotkeysEnabled

  /**
   * The spoken forms of one translation.
   *
   * A preacher says "in KJV", "in the King James", or spells it out; the
   * recogniser writes any of "KJV", "K.J.V." or "kay jay vee". All of them
   * have to land on the same translation, and only on one that is actually
   * installed — asking for a translation this machine does not have should do
   * nothing rather than blank the screen.
   */
  const spokenForms = (t: BibleTranslation): string[] => {
    const id = t.id.toLowerCase()
    const name = t.name.toLowerCase()
    const forms = new Set<string>([id, name])
    // "k j v", which is what a spelled-out abbreviation normalises to.
    forms.add(id.split('').join(' '))
    // Letter names, for a recogniser that writes the sound rather than the
    // letter. Only the ambiguous ones are worth listing.
    const said: Record<string, string> = { k: 'kay', j: 'jay', v: 'vee', w: 'double u' }
    forms.add(id.split('').map((c) => said[c] ?? c).join(' '))
    // "King James Version" is also "King James"; "Webster's Bible" is
    // "Webster's". The trailing noun is the part nobody says.
    const trimmed = name.replace(/\s+(version|bible|translation)$/i, '').trim()
    if (trimmed) forms.add(trimmed)
    forms.add(trimmed.replace(/'s\b/g, ''))
    return [...forms].filter(Boolean)
  }

  /** The installed translation a spoken phrase names, if any. */
  const translationNamed = (phrase: string): BibleTranslation | null => {
    const bible = ctx.services.bible
    if (!bible) return null
    const wanted = phrase.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!wanted) return null
    let installed: BibleTranslation[] = []
    try {
      installed = bible.installed().filter((t) => t.installed)
    } catch {
      return null
    }
    for (const t of installed) {
      if (spokenForms(t).includes(wanted)) return t
    }
    return null
  }

  const scriptureContent = (): { verses: Verse[]; translation: string } | null => {
    const content = ctx.services.program?.state().content
    if (!content || content.type !== 'scripture' || !content.verses.length) return null
    return { verses: content.verses, translation: content.translation }
  }

  const resolve = (translation: string, ref: VerseRef): Verse[] => {
    const bible = ctx.services.bible
    if (!bible) return []
    try {
      return bible.verses(translation, ref)
    } catch {
      return []
    }
  }

  /**
   * A verse the room asked for, held and ranked like any other.
   *
   * It used to be shown with neither, which drops whatever claim the screen
   * was holding and arms nothing — so a verse stepped to by voice never came
   * down on its own, unlike the auto-lived verse it replaced. That is the
   * stale card left over a sermon that has moved on.
   */
  const showRef = (translation: string, ref: VerseRef): boolean => {
    const verses = resolve(translation, ref)
    if (!verses.length) return false
    const seconds = ctx.settings().display.autoClearSeconds
    ctx.services.program?.show(
      { type: 'scripture', verses, ref: formatRef(ref), translation },
      { holdMs: seconds && seconds > 0 ? seconds * 1000 : undefined, rank: 'verse' }
    )
    return true
  }

  const refFrom = (verse: Verse, chapter: number, number: number): VerseRef => ({
    book: verse.book,
    bookIndex: verse.bookIndex,
    chapter,
    verse: number
  })

  /** Highest verse that exists in a chapter, found by binary search. */
  const lastVerseOf = (translation: string, verse: Verse, chapter: number): number => {
    let low = 1
    let high = MAX_VERSE
    let best = 0
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      if (resolve(translation, refFrom(verse, chapter, mid)).length) {
        best = mid
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    return best
  }

  const nextVerse = (): boolean => {
    const current = scriptureContent()
    if (!current) return false
    const last = current.verses[current.verses.length - 1]
    if (showRef(current.translation, refFrom(last, last.chapter, last.verse + 1))) return true
    if (showRef(current.translation, refFrom(last, last.chapter + 1, 1))) return true
    ctx.toast('warn', 'Already at the end of the book.')
    return true
  }

  const previousVerse = (): boolean => {
    const current = scriptureContent()
    if (!current) return false
    const first = current.verses[0]
    if (first.verse > 1) {
      if (showRef(current.translation, refFrom(first, first.chapter, first.verse - 1))) return true
    } else if (first.chapter > 1) {
      const end = lastVerseOf(current.translation, first, first.chapter - 1)
      if (end && showRef(current.translation, refFrom(first, first.chapter - 1, end))) return true
    }
    ctx.toast('warn', 'Already at the start of the book.')
    return true
  }

  const changeChapter = (delta: number): boolean => {
    const current = scriptureContent()
    if (!current) return false
    const anchor = current.verses[0]
    const chapter = anchor.chapter + delta
    if (chapter < 1 || !showRef(current.translation, refFrom(anchor, chapter, 1))) {
      ctx.toast('warn', delta > 0 ? 'No further chapters in this book.' : 'Already at chapter 1.')
    }
    return true
  }

  const goToVerse = (number: number): boolean => {
    const current = scriptureContent()
    if (!current) return false
    const anchor = current.verses[0]
    if (!showRef(current.translation, refFrom(anchor, anchor.chapter, number))) {
      ctx.toast('warn', `${anchor.book} ${anchor.chapter} has no verse ${number}.`)
    }
    return true
  }

  /** Playback order honours a saved arrangement when the item has one. */
  const playbackOrder = (slides: Slide[], arrangement: string[] | null | undefined): Slide[] => {
    if (!arrangement || !arrangement.length) return slides
    const out: Slide[] = []
    for (const id of arrangement) {
      const slide = slides.find((s) => s.id === id)
      if (slide) out.push(slide)
    }
    return out.length ? out : slides
  }

  const moveSlide = (delta: number): boolean => {
    if (!slidesEnabled()) return false
    const program = ctx.services.program
    const library = ctx.services.library
    const content = program?.state().content
    if (!program || !library || !content || content.type !== 'slide') return false
    const item = library.getItem(content.itemId)
    if (!item) return false
    const order = playbackOrder(item.slides, item.arrangement)
    const index = content.slideIndex + delta
    if (index < 0 || index >= order.length) {
      ctx.toast('warn', delta > 0 ? 'Last slide.' : 'First slide.')
      return true
    }
    const next: ProgramContent = {
      type: 'slide',
      itemId: content.itemId,
      slideIndex: index,
      slide: order[index]
    }
    program.show(next)
    return true
  }

  /**
   * Put the passage that is up now into another translation, and keep it there.
   *
   * Both halves matter. Re-reading the live verse is what was asked for; making
   * it the working translation is what "I want it in KJV" means for the rest of
   * the sermon, and without it the next detected verse would come back in the
   * old one.
   */
  const useTranslation = (t: BibleTranslation): boolean => {
    const current = scriptureContent()
    void ctx.patchSettings({ bible: { defaultTranslation: t.id } }).catch(() => undefined)

    if (!current) {
      // Nothing on screen to re-read; the switch still stands for what comes
      // next, and saying so is the only way the operator knows it took.
      ctx.toast('info', `Scripture will be shown in ${t.id}.`)
      return true
    }

    const first = current.verses[0]
    const last = current.verses[current.verses.length - 1]
    const ref: VerseRef = {
      book: first.book,
      bookIndex: first.bookIndex,
      chapter: first.chapter,
      verse: first.verse,
      ...(last.verse !== first.verse ? { endVerse: last.verse } : {}),
      ...(last.chapter !== first.chapter ? { endChapter: last.chapter } : {})
    }
    if (!showRef(t.id, ref)) {
      ctx.toast('warn', `${t.id} does not have that passage.`)
      return true
    }
    return true
  }

  const clearScreen = (): boolean => {
    const program = ctx.services.program
    if (!program) return false
    program.clear()
    return true
  }

  const blackout = (): boolean => {
    const program = ctx.services.program
    if (!program) return false
    const extras = program as unknown as ProgramExtras
    if (typeof extras.blackout === 'function') extras.blackout(true)
    else program.clear() // graceful fallback until the program service exposes blackout
    return true
  }

  const rules: Array<{
    label: string
    re: RegExp
    /** `phrase` is the normalised utterance the pattern matched against. */
    run: (match: RegExpMatchArray, phrase: string) => boolean
    /** Acts on the live output, so it obeys the opt-in setting. */
    slideControl?: boolean
  }> = [
    { slideControl: true, label: 'next verse', re: /^(?:go to the |go to |show )?next verse$/, run: () => nextVerse() },
    {
      slideControl: true,
      label: 'previous verse',
      re: /^(?:go (?:to |back to )?)?(?:previous|prev|last|back one) verse$/,
      run: () => previousVerse()
    },
    { slideControl: true, label: 'next chapter', re: /^(?:go to the |go to |show )?next chapter$/, run: () => changeChapter(1) },
    {
      slideControl: true,
      label: 'previous chapter',
      re: /^(?:go (?:to |back to )?)?(?:previous|prev|last) chapter$/,
      run: () => changeChapter(-1)
    },
    {
      slideControl: true,
      label: 'go to verse',
      re: /^(?:go to|jump to|show|show me) verse (\d{1,3})$/,
      run: (m) => goToVerse(Number(m[1]))
    },
    /*
     * "I want it in KJV", "let us read that in the King James", "switch to
     * Webster", "use the New King James".
     *
     * Two things keep an ordinary sentence from firing this. The tail has to
     * name a translation that is actually installed, and the whole utterance
     * has to be short — a request is a handful of words, where "and that is
     * exactly how it reads in the King James Version" is a sentence about
     * scripture rather than an instruction about it.
     */
    {
      slideControl: true,
      label: 'change translation',
      re: /^(?:.{0,40}?\b)?(?:in|into|to|using)\s+(?:the\s+)?([\w' ]{2,40})$/,
      run: (m, phrase) => {
        if (phrase.split(' ').length > 8) return false
        const named = translationNamed(m[1])
        return named ? useTranslation(named) : false
      }
    },
    {
      slideControl: true,
      label: 'change translation',
      re: /^(?:switch|change|set|use)\s+(?:the\s+)?(?:translation\s+)?(?:to\s+)?(?:the\s+)?([\w' ]{2,40})$/,
      run: (m, phrase) => {
        if (phrase.split(' ').length > 8) return false
        const named = translationNamed(m[1])
        return named ? useTranslation(named) : false
      }
    },
    { slideControl: true, label: 'clear screen', re: /^clear (?:the )?(?:screen|output|display)$/, run: () => clearScreen() },
    { slideControl: true, label: 'next slide', re: /^(?:go to the |go to |show )?next slide$/, run: () => moveSlide(1) },
    {
      slideControl: true,
      label: 'previous slide',
      re: /^(?:go (?:to |back to )?)?(?:previous|prev|last|back one) slide$/,
      run: () => moveSlide(-1)
    },
    { slideControl: true, label: 'blackout', re: /^black ?out(?: the screen)?$/, run: () => blackout() }
  ]

  return {
    handle(text: string): boolean {
      for (const phrase of candidates(text)) {
        if (!phrase) continue
        for (const rule of rules) {
          if (rule.slideControl && !slideControlEnabled()) continue
          const match = rule.re.exec(phrase)
          if (!match) continue
          let fired = false
          try {
            fired = rule.run(match, phrase)
          } catch (err) {
            ctx.toast('error', `Voice command failed: ${err instanceof Error ? err.message : String(err)}`)
            return true
          }
          if (fired) {
            ctx.toast('info', `Voice: ${rule.label}`)
            return true
          }
        }
      }
      return false
    }
  }
}
