/**
 * The words the recogniser should expect this Sunday.
 *
 * Whisper takes a prompt and treats it as the text that came just before the
 * audio, so the names in it become likelier spellings. Measured in the
 * literature at about a quarter fewer errors on rare words for a plain list,
 * and more when the list reads like a sentence — which is why this is written
 * as one. It is built from what the church has already told the app: the songs
 * in this service's playlist, the ministers on its order of service, and
 * anything the operator typed into Settings.
 *
 * Capped at seventy words, because past that the biasing was measured to get
 * worse, not better: the model starts forcing listed words into places they
 * were not said.
 */

export interface VocabularySources {
  /** Names of the songs in the running order. */
  songs: string[]
  /** Ministers named on the order of service. */
  ministers: string[]
  /** Whatever the operator wrote in Settings, one or more words per line. */
  custom: string
}

/** Past this the prompt stops helping. Measured, not chosen. */
export const MAX_VOCABULARY_WORDS = 70

/**
 * Words every service at a church like this one contains and a general
 * English model spells badly — used only when there is room left after the
 * church's own words.
 */
const COMMON = ['Hallelujah', 'Jehovah', 'anointing', 'testimony', 'amen', 'Jesus Christ']

/** What a song is called on the sheet, without the sheet's own furniture. */
const cleanTitle = (name: string): string =>
  name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[…]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const countWords = (text: string): number => text.split(/\s+/).filter(Boolean).length

/** Takes phrases in order until the word budget is spent. */
const take = (phrases: string[], budget: number): { kept: string[]; left: number } => {
  const kept: string[] = []
  let left = budget
  const seen = new Set<string>()
  for (const raw of phrases) {
    const phrase = cleanTitle(raw)
    const key = phrase.toLowerCase()
    if (!phrase || seen.has(key)) continue
    const words = countWords(phrase)
    if (words > left) continue
    seen.add(key)
    kept.push(phrase)
    left -= words
  }
  return { kept, left }
}

/**
 * The prompt for this service, or an empty string when nothing is known.
 *
 * The operator's own words come first because they are the ones somebody
 * cared enough to type; then the ministers, who are named more than anything
 * else in a service; then the songs, whose titles are the phrases the choir
 * repeats. The common words fill whatever is left.
 */
export const buildVocabulary = (sources: VocabularySources, maxWords = MAX_VOCABULARY_WORDS): string => {
  const custom = sources.custom
    .split(/[\n,;]+/)
    .map((w) => w.trim())
    .filter(Boolean)

  let budget = maxWords
  const own = take(custom, budget)
  budget = own.left
  const ministers = take(sources.ministers, budget)
  budget = ministers.left
  // Shorter titles first: they are the ones a choir sings as a line, and more
  // of them fit.
  const songs = take(
    [...sources.songs].sort((a, b) => countWords(cleanTitle(a)) - countWords(cleanTitle(b))),
    budget
  )
  budget = songs.left
  const common = take(COMMON, budget)

  const parts: string[] = []
  if (own.kept.length) parts.push(own.kept.join(', ') + '.')
  if (ministers.kept.length) parts.push(`With ${ministers.kept.join(', ')}.`)
  if (songs.kept.length) parts.push(`Songs: ${songs.kept.join('; ')}.`)
  if (common.kept.length) parts.push(common.kept.join(', ') + '.')
  return parts.join(' ')
}
