/**
 * Sermon recap slides.
 *
 * The deck a church puts up at the end of a service, or the following week:
 * what was preached, in the preacher's own points, with the scripture that
 * came up. It was sold as a Pro feature and nothing built it.
 *
 * The material is already there by the time the sermon ends — the notes engine
 * has been pulling points out of the transcript and the detector has been
 * finding verses — so this composes what the service produced rather than
 * asking a model to invent a summary of it. When a model IS available it is
 * used to tighten the wording, and when it is not the recap is still built:
 * a church offline on a Sunday morning gets the deck anyway.
 */
import { tr } from '../../../shared/i18n'
import { shownRef } from '../../../shared/book-name'
import type { AiNote, Detection, Slide, TranscriptSession } from '../../../shared/types'
import { textSlide } from '../../../shared/defaults'

/** How many of each kind earn a slide. A recap nobody reads is not a recap. */
const MAX_POINTS = 6
const MAX_VERSES = 6

const clean = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** One line per point, trimmed to something that fits on a screen. */
const pointLines = (notes: AiNote[]): string[] => {
  /*
   * A note the notes engine judged unscreenable never becomes a recap point.
   * This deck goes on the wall like any other, and nothing downstream cleans
   * one up: the polish prompt is told to keep the speaker's vocabulary, and
   * with no model configured the original text is what lands on the slide. So
   * "His shot. Who not thank this barrier? Who made the It's possible." would
   * be projected a second time, at the end of the service this time.
   *
   * Dropped here rather than after the six are picked, because the cap takes
   * them in order — a mangled note left in the list eats a slot a real point
   * of the sermon could have had.
   */
  const wanted = notes.filter((n) => n.screenable !== false && (n.type === 'point' || n.type === 'summary'))
  const seen = new Set<string>()
  const out: string[] = []
  for (const note of wanted) {
    const text = clean(note.text)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    out.push(text)
    if (out.length >= MAX_POINTS) break
  }
  return out
}

/** Each reference once, in the order the preacher raised it. */
const verseSlides = (detections: Detection[]): Slide[] => {
  const seen = new Set<string>()
  const out: Slide[] = []
  for (const hit of detections) {
    if (!hit.ref || seen.has(hit.ref)) continue
    seen.add(hit.ref)
    const body = clean(hit.verses.map((v) => v.text).join(' '))
    if (!body) continue
    const ref = shownRef(hit.ref, hit.verses)
    out.push(textSlide(`${body}\n\n— ${ref}`, { title: ref }))
    if (out.length >= MAX_VERSES) break
  }
  return out
}

export interface RecapDeps {
  /** Tightens wording when a provider is configured. Returns null if not. */
  polish: (points: string[], title: string) => Promise<string[] | null>
}

/**
 * Builds the recap deck for one session.
 *
 * Returns an empty array when there is genuinely nothing to recap, so the
 * caller can say so rather than presenting a deck of blank slides.
 */
export async function recapSlides(session: TranscriptSession, deps: RecapDeps): Promise<Slide[]> {
  const title = clean(session.title) || tr('Sermon recap')
  let points = pointLines(session.notes)

  /*
   * The points come from the notes engine, which writes for a live operator
   * glancing at a panel. A model rewrites them for a congregation reading a
   * screen. If there is no model, or it fails, the originals are used: the
   * recap is worth more than the polish.
   */
  if (points.length > 0) {
    try {
      const polished = await deps.polish(points, title)
      if (polished && polished.length) points = polished.slice(0, MAX_POINTS).map(clean).filter(Boolean)
    } catch {
      // Keep the unpolished points.
    }
  }

  const verses = verseSlides(session.detections)
  if (points.length === 0 && verses.length === 0) return []

  const slides: Slide[] = [textSlide(title, { title: tr('Recap') })]
  if (points.length) {
    slides.push(
      textSlide(points.map((p) => `• ${p}`).join('\n'), { title: tr('Points') })
    )
  }
  slides.push(...verses)
  return slides
}
