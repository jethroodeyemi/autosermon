/**
 * The version the preacher is reading from, when they name it.
 *
 * "Turn with me to John 3:16 in the New Living Translation", "the Amplified
 * puts it this way", "the NIV says": a preacher who names a version is about to
 * read from it, and a church that has it installed wants the verse on screen in
 * those words. Naming one that is installed makes it the version in use, as if
 * the operator had picked it.
 *
 * This is not the requests layer (requests/grammar.ts), which hears the desk
 * being asked for a version and refuses "in the Amplified it says…" on purpose.
 * That rule stands for the desk; this one follows the reading, and is its own
 * setting (Settings → Bible & AI, "Switch translation when named").
 *
 * Settled words only, and only a name among the words that just arrived: the
 * paragraph is handed over again every time it grows, and a name read twice
 * would switch twice.
 */
import { tr } from '../../../shared/i18n'
import { asNamed, spokenForms, versionNamedIn } from './version-names'
import type { ServiceContext } from '../../context'
import type { BibleTranslation } from '../../../shared/types'

export interface NamedVersion {
  id: string
  /** The words that named it. */
  said: string
}

/**
 * How people say the versions whose names the file does not spell out.
 *
 * Keyed by id, and only used when a version with that id is installed.
 */
const SAID_AS: Record<string, string[]> = {
  KJV: ['king james', 'authorized version', 'authorised version', 'authorized king james'],
  NKJV: ['new king james'],
  NIV: ['new international'],
  NLT: ['new living', 'living translation'],
  ESV: ['english standard'],
  AMP: ['amplified'],
  AMPC: ['amplified classic', 'classic amplified'],
  MSG: ['message'],
  NASB: ['new american standard'],
  CSB: ['christian standard'],
  ASV: ['american standard'],
  AKJV: ['american king james'],
  BBE: ['basic english'],
  YLT: ['young literal'],
  WEB: ['world english'],
  BSB: ['berean standard', 'berean study'],
  GNT: ['good news'],
  NRSV: ['new revised standard'],
  RSV: ['revised standard'],
  GENEVA1599: ['geneva']
}

/**
 * Names that are also ordinary words, or somebody else's: "the message this
 * morning", "the good news", "on the web", "put it in basic English",
 * "Webster defines faith as", "in Geneva". These name a version only with
 * "version", "translation", "Bible" or "paraphrase" after them.
 */
const ORDINARY = new Set([
  'web',
  'amp',
  'msg',
  'message',
  'the message',
  'good news',
  'living',
  'basic english',
  'world english',
  'webster',
  'geneva',
  'darby',
  'jps'
])

/** Every longer name above, and the full names they come from, as plain text. */
const LONGER_NAMES = [
  ...Object.values(SAID_AS).flat(),
  'new king james version',
  'new international version',
  'new living translation',
  'new american standard bible',
  'new revised standard version',
  'american king james version'
]

/** A name is the version's when one of these follows it. */
const SUFFIX = String.raw`(?:version|translation|bible|paraphrase)`
/** ...or when it is read from: "in the NIV", "from the Amplified", "according to the ESV". */
const BEFORE = String.raw`(?:in|from|according\s+to|reading\s+from|read\s+from|out\s+of|quoting)\s+(?:the\s+)?`
/** ...or when it speaks: "the NIV says", "the Amplified puts it". */
const SPEAKS = String.raw`(?:says|said|reads|read|puts\s+it|puts|renders|rendered|has\s+it|translates|translated|words\s+it|calls\s+it)`

/** Lower case, possessives and punctuation gone: "N.L.T.'s" and "nlt" read alike. */
export const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/'s\b/g, '')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/'/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every way one installed version can be said, as plain text. */
const formsOf = (t: Pick<BibleTranslation, 'id' | 'name'>): string[] => {
  const forms = new Set<string>()
  for (const form of [...spokenForms(t.id, t.name), ...(SAID_AS[t.id.toUpperCase()] ?? [])]) {
    const p = plain(form)
    // One or two letters is a word, not a name ("a", "am").
    if (p.replace(/\s/g, '').length >= 3) forms.add(p)
  }
  return [...forms]
}

/**
 * The installed version named in `text`, if any, with the name ending after
 * `freshFrom` (a character offset into the plain text) — the words that just
 * arrived. The last one named wins, and of names ending in the same place the
 * longest: "the New King James" is not the King James.
 */
export const namedVersion = (
  text: string,
  freshFrom: number,
  installed: ReadonlyArray<Pick<BibleTranslation, 'id' | 'name'>>
): NamedVersion | null => {
  const said = plain(text)
  const forms = new Map(installed.map((t) => [t, formsOf(t)]))
  /*
   * Longer names that end in a shorter one: "the New King James says" is not
   * the King James, whether or not the New King James is installed.
   */
  const longer = new Set([...LONGER_NAMES, ...[...forms.values()].flat()])
  const insideLonger = (form: string, nameEnd: number): boolean => {
    for (const name of longer) {
      if (name !== form && name.endsWith(` ${form}`) && said.slice(0, nameEnd).endsWith(name)) return true
    }
    return false
  }
  let best: { id: string; said: string; end: number; length: number } | null = null
  for (const [t, list] of forms) {
    for (const form of list) {
      const f = escapeRe(form).replace(/ /g, '\\s+')
      const ordinary = ORDINARY.has(form)
      const patterns = ordinary
        ? [new RegExp(String.raw`\b(?:the\s+)?(?<name>${f})\s+${SUFFIX}\b`, 'gd')]
        : [
            new RegExp(String.raw`\b${BEFORE}(?<name>${f})\b`, 'gd'),
            new RegExp(String.raw`\b(?:the\s+)?(?<name>${f})\s+(?:${SUFFIX}|${SPEAKS})\b`, 'gd')
          ]
      for (const pattern of patterns) {
        for (const m of said.matchAll(pattern)) {
          const nameEnd = m.indices?.groups?.name?.[1] ?? 0
          if (insideLonger(form, nameEnd)) continue
          const end = (m.index ?? 0) + m[0].length
          if (end <= freshFrom) continue
          if (!best || end > best.end || (end === best.end && form.length > best.length)) {
            best = { id: t.id, said: m[0], end, length: form.length }
          }
        }
      }
    }
  }
  return best ? { id: best.id, said: best.said } : null
}

/** Words of the paragraph before the fresh ones, kept so "in the" can lead into a fresh "NIV". */
const LEAD_WORDS = 6

export interface VersionFollower {
  /** A paragraph as it now reads, and the settled words that just arrived at its end. */
  observe: (paragraph: string, fresh: string) => NamedVersion | null
}

export const createVersionFollower = (ctx: ServiceContext): VersionFollower => ({
  observe(paragraph, fresh) {
    const bible = ctx.settings().bible
    if (!bible.general.followNamedVersion || !fresh.trim()) return null
    const installed = ctx.services.bible?.installed() ?? []
    if (installed.length < 2) return null

    // The fresh words with a few before them, so a name split by the arrival still reads.
    const lead = (as: (text: string) => string): { text: string; from: number } => {
      const whole = as(paragraph)
      const tail = as(fresh)
      const at = whole.lastIndexOf(tail)
      const before = at > 0 ? whole.slice(0, at).trim().split(' ').slice(-LEAD_WORDS).join(' ') : ''
      return { text: before ? `${before} ${tail}` : tail, from: before ? before.length + 1 : 0 }
    }
    const named = lead(asNamed)
    let found = versionNamedIn(named.text, named.from, installed, bible.defaultTranslation)
    if (found === undefined) {
      const { text, from } = lead(plain)
      found = namedVersion(text, from, installed)
    }
    if (!found) return null
    if (found.id.toLowerCase() === (bible.defaultTranslation || '').toLowerCase()) return null

    void ctx.patchSettings({ bible: { defaultTranslation: found.id } })
    ctx.emit({ type: 'transcription:version', id: found.id, said: found.said, at: Date.now() })
    ctx.toast('info', tr('Switched to {id}.', { id: found.id }))
    return found
  }
})
