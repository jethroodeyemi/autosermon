/**
 * Passages named by their words alone, with no chapter and verse.
 *
 * Preaching quotes far more scripture than it cites. Across twelve recorded
 * services the references that never reached the screens were mostly of this
 * kind — "the Bible is there to train up a child in the way they should go",
 * "My help comes from the Lord" — quoted almost verbatim, and nothing went up.
 *
 * Every line here is taken from a real replay's transcript, complete with what
 * the recogniser got wrong ("shall two WORK together"), and paired with the
 * passage the preacher was quoting.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Detection } from '../../src/shared/types'

const QUOTED: Array<[line: string, want: string]> = [
  ['you have to keep praying for those children. Remember, the Bible is there to train up a child in the way they should go.', 'Proverbs 22:6'],
  ['the God that we need is readily available. My help comes from the Lord.', 'Psalm 121'],
  ['boundaries are very much allowed among Christians. The Bible says, "Shall two work together unless they agree."', 'Amos 3:3'],
  ['fear not, for I am with you. I will strengthen you and help you.', 'Isaiah 41:10'],
  ['if any of you lacks wisdom, let him ask of God, and it shall be given him.', 'James 1:5']
]

test.describe.configure({ timeout: 20 * 60_000 })

test('a passage quoted without its reference still reaches the operator', async () => {
  const h: Harness = await launch()
  await invoke(h.page, 'settings:patch', {
    bible: {
      searchMode: 'offline',
      paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75 }
    }
  })
  await goTo(h.page, 'service')

  /*
   * The verse index is built on demand and the first query only starts it, so
   * ask until it answers rather than assuming a fixed wait.
   */
  let ready = false
  for (let attempt = 0; attempt < 60 && !ready; attempt += 1) {
    const got = await invoke<Detection[]>(h.page, 'transcribe:detect', 'for God so loved the world that he gave his only begotten son')
    ready = got.length > 0
    if (!ready) await h.page.waitForTimeout(5000)
  }
  expect(ready, 'the verse index never became ready, so nothing here was tested').toBe(true)

  const missed: string[] = []
  for (const [line, want] of QUOTED) {
    const got = await invoke<Detection[]>(h.page, 'transcribe:detect', line)
    const refs = got.map((d) => d.ref)
    const book = want.split(/\s+\d/)[0]
    if (!refs.some((r) => r.startsWith(book))) missed.push(`${want}: got [${refs.join(', ')}] for "${line.slice(0, 60)}"`)
  }
  console.log(missed.length ? `missed:\n  ${missed.join('\n  ')}` : 'every quoted passage was found')

  await h.close()
  expect(missed, 'passages quoted almost verbatim produced no card').toEqual([])
})
