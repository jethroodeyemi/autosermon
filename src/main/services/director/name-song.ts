/**
 * Asking a model which song the room is singing.
 *
 * The follower matches on sound — consonant skeletons and the order words come
 * in — which is fast, local, and costs nothing. It is also brittle in exactly
 * the place it matters most: singing is where a speech model's output falls
 * apart, and word order is the first thing it loses. "Then sings my soul, my
 * Saviour God to Thee" reaches the app as "Oh, and see my soul, my second God
 * to be", which shares two thirds of the words and not one pair of them.
 *
 * A language model is not brittle in that way. It can read those words, see the
 * hymn behind them, and say so — where a skeleton match cannot, because there
 * is no skeleton left. So the two are used for the two different questions:
 *
 *   which song   the model, when the words are too broken to name it locally.
 *                Slow, once, and only worth asking while somebody is singing.
 *   which line   the local matcher, always. It is the thing that has to keep
 *                up with a choir, and a network round trip cannot.
 *
 * It never moves a slide and it never overrules a confident local match. All it
 * can do is name a song the follower had given up on, which is the failure a
 * congregation actually sees: a set sung to a blank screen.
 */
import { tr } from '../../../shared/i18n'
import type { ServiceContext } from '../../context'
import type { Id, ServiceItem } from '@shared/types'

/**
 * How often the model may be asked, at the outside.
 *
 * A heard line arrives every twenty-odd seconds and a set lasts minutes, so
 * asking on every line would be several requests per song for an answer that
 * cannot change that fast. Once the song is named the local matcher takes over
 * and nothing is asked again until it loses the thread.
 */
export const ASK_EVERY_MS = 25_000

/** What the model is shown of each song: enough to recognise it by. */
const shownAs = (item: ServiceItem): string => {
  const words = item.slides
    .flatMap((slide) => slide.layers.map((layer) => (layer.kind === 'text' ? layer.text : '')))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return `${item.name} — ${words.slice(0, 220)}`
}

const SCHEMA = {
  type: 'object',
  properties: {
    song: {
      type: 'string',
      description: 'The number of the song being sung, or the word none.'
    }
  },
  required: ['song']
} as const

/**
 * Which of these songs the heard words belong to, if any.
 *
 * Returns null for anything that is not a confident answer — a refusal, an
 * unparseable one, a number out of range, or no model configured. A blank
 * screen is the right answer to not knowing, and it is what the caller does
 * with null.
 */
export const nameSong = async (
  ctx: ServiceContext,
  heard: string,
  songs: ServiceItem[]
): Promise<Id | null> => {
  const ai = ctx.services.ai
  if (!ai?.configured() || !songs.length || heard.trim().length < 12) return null

  const list = songs.map((item, i) => `${i + 1}. ${shownAs(item)}`).join('\n')
  const { provider, model } = ai.defaults()
  try {
    const answer = await ai.complete({
      provider,
      model,
      temperature: 0,
      maxTokens: 16,
      json: SCHEMA as unknown as Record<string, unknown>,
      messages: [
        {
          role: 'system',
          content:
            'You identify which song a congregation is singing. The words you are given come from ' +
            'speech recognition of live singing and are badly mangled: words are missing, replaced ' +
            'by ones that sound similar, and out of order. Judge by what the words sound like and ' +
            'what they are about, not by exact wording. Answer with the number of the song from the ' +
            'list, or "none" if the words are not any of them — a wrong song on the screens is worse ' +
            'than none, and people also sing songs that are not on the list, and talk between them.'
        },
        {
          role: 'user',
          content: `Songs:\n${list}\n\nHeard just now:\n"${heard.slice(0, 600)}"\n\nWhich song is this?`
        }
      ]
    })
    /*
     * Read strictly, because a loose read is how a stray number becomes a song.
     *
     * The answer is asked for as JSON and usually arrives that way; a model
     * that ignores the schema and replies "3" is still understood. Anything
     * else — a sentence, a refusal, an answer to some other question — is not
     * mined for the first digit it happens to contain. That is how a
     * summariser's reply about the sermon would have put song number seven on
     * the screens.
     */
    const said = String(answer.text ?? '').trim()
    let picked: string | null = null
    try {
      const parsed = JSON.parse(said) as { song?: unknown }
      if (typeof parsed.song === 'string' || typeof parsed.song === 'number') picked = String(parsed.song)
    } catch {
      picked = said
    }
    if (picked === null) return null
    const bare = /^\s*(\d{1,3})\s*$/.exec(picked.trim())
    if (!bare) return null
    const at = Number(bare[1]) - 1
    return songs[at]?.id ?? null
  } catch {
    // A model that is slow, unreachable or refusing must never stop a service.
    return null
  }
}
