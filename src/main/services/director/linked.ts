/**
 * What Auto follows in a session, from what the session is linked to
 * (shared/session-link.ts).
 *
 * Nobody says whether a presentation is sung or spoken (22 Dec 2026). The
 * library tells by the words (shared/lyrics.ts), which a short chorus or a
 * sermon in short lines can defeat; where it is linked says the rest.
 */
import type { Id, ItemKind, Playlist, SegmentKind, ServiceItem, Session } from '@shared/types'
import { segmentSings } from '@shared/types'
import { readsAsLyrics, slideWords, tooFewWords } from '@shared/lyrics'
import { namesAnnouncements } from '@shared/service-names'
import { wordCount } from '@shared/words'
import { linkedIds } from '@shared/session-link'

type Lists = ReadonlyArray<Pick<Playlist, 'id' | 'itemIds'>>
type ItemOf = (id: Id) => ServiceItem | undefined

/** Parts that are talk: what is linked there by itself is spoken, however short its lines. */
const TALK = new Set<SegmentKind>(['word', 'reading', 'welcome'])

const words = (item: ServiceItem): ReturnType<typeof slideWords>[] => item.slides.map(slideWords)
/** Too few words to say what it is, and lyrics by all they do say. */
const maybeSung = (item: ServiceItem): boolean =>
  item.kind === 'presentation' &&
  tooFewWords(words(item)) &&
  !item.slides.some((slide) => slide.notes?.trim()) &&
  readsAsLyrics(words(item), true)

/**
 * The linked items this service takes as something other than the library has
 * them:
 *
 *  - one linked by itself to a part that sings is sung, unless it is plainly
 *    something else;
 *  - one linked by itself to a talk, and told a song by its words alone, is
 *    spoken; so is one beside a playlist, on a schedule from before;
 *  - one too short to tell, in a playlist that is songs otherwise, is sung.
 */
export const linkedKinds = (sessions: readonly Session[], playlists: Lists, item: ItemOf): Map<Id, ItemKind> => {
  const kinds = new Map<Id, ItemKind>()
  for (const id of new Set(sessions.flatMap((s) => s.playlistId ?? []))) {
    const listed = linkedIds({ playlistId: id }, playlists).flatMap((x) => item(x) ?? [])
    const others = listed.filter((it) => it.kind !== 'song')
    if (others.length < listed.length && others.every(maybeSung)) for (const it of others) kinds.set(it.id, 'song')
  }
  for (const session of sessions) {
    const it = session.presentationId ? item(session.presentationId) : undefined
    if (it?.kind === 'song' && it.kindFrom === 'words' && !it.ccli?.trim() && (session.playlistId || (session.kind && TALK.has(session.kind)))) {
      kinds.set(it.id, 'presentation')
    } else if (it?.kind === 'presentation' && !session.playlistId && segmentSings(session.kind) && readsAsLyrics(words(it), true)) {
      kinds.set(it.id, 'song')
    }
  }
  return kinds
}

/** Announcements are given in any order, and are told from a sermon by name. */
const saysAnnouncements = (name: string): boolean => /\bannouncements?\b|\bnotices\b/i.test(name) || namesAnnouncements(name)

/** Words, on its slides and in their notes, that a sermon has at least: a welcome slide or a short chorus has fewer. */
const TALK_WORDS = 24
const wordsOn = (item: ServiceItem): number => item.slides.reduce((n, slide) => n + wordCount(`${slideWords(slide).text} ${slide.notes ?? ''}`), 0)

/**
 * Whether what is spoken from `item` in this part is given in any order, as
 * announcements are; a sermon, a reading or a testimony is preached through.
 * By the part's kind, or by name: the 27 Sep sheet called it "Welcoming,
 * Announcement & Offerings, Testimony", which reads as a testimony, and the
 * presentation itself was called Announcements.
 */
export const inAnyOrder = (session: Session, item: ServiceItem): boolean => announces(session) || saysAnnouncements(item.name)

const announces = (session: Session): boolean =>
  session.kind === 'welcome' || session.kind === 'offering' || saysAnnouncements(session.name)

/**
 * The presentation a part is spoken from: the one it is linked to, or one in
 * its playlist; null with none.
 *
 * In a playlist it is the one that is up (`up`), the operator's choice or an
 * earlier one of this. Until one is, the only one that suits the part: the
 * announcements for the announcements, the other for the sermon. A part that
 * sings has none until then: its screens are the songs'.
 */
export const spokenFrom = (session: Session, playlists: Lists, item: ItemOf, up: Id | null): ServiceItem | null => {
  // With no slides, or every one disabled, there is nothing to follow.
  const spoken = (id: Id): ServiceItem[] => {
    const it = item(id)
    return it && it.kind !== 'song' && it.slides.some((slide) => !slide.disabled) ? [it] : []
  }
  if (session.presentationId) return spoken(session.presentationId)[0] ?? null
  const all = linkedIds(session, playlists).flatMap(spoken)
  const now = all.find((it) => it.id === up)
  if (now) return now
  if (segmentSings(session.kind)) return null
  const giving = announces(session)
  const suited = all.filter((it) => saysAnnouncements(it.name) === giving && (giving || wordsOn(it) >= TALK_WORDS))
  if (suited.length === 1) return suited[0]!
  return giving && all.length === 1 ? all[0]! : null
}
