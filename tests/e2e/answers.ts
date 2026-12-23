/**
 * An evaluate in the main process asked once more when its result was "garbage
 * collected" before it came back. Electron's inspector does that now and then
 * (electron-playwright-helpers retries for the same reason): 0 in 1.0.10's
 * Linux full run, 2 a run in 1.0.11, each on a plain read such as the open
 * windows, and each passing on its own. Only that error is asked again,
 * and it says so.
 *
 * The function has run by then, so it is not run again: the main process keeps
 * its answer, and the second question gets that. Run twice, a ⌘K closed the
 * search it had just opened (Mac, 22 Dec).
 */
type Evaluate = (fn: unknown, arg?: unknown) => Promise<unknown>

const COLLECTED = /Resulting promise was garbage collected|Promise was collected/

/** In the main process: runs the function the first time this question is asked, and gives the same answer after. */
const askOnce = (electron: unknown, [id, source, arg]: [number, string, unknown]): Promise<unknown> => {
  const main = globalThis as unknown as { __ANSWERS__?: Map<number, Promise<unknown>> }
  if (!main.__ANSWERS__) main.__ANSWERS__ = new Map()
  const answers = main.__ANSWERS__
  const had = answers.get(id)
  if (had) return had
  const answer = new Promise((resolve) => {
    const fn = (0, eval)(`(${source})`) as (electron: unknown, arg: unknown) => unknown
    resolve(fn(electron, arg))
  })
  // One whose question was lost is still answered: main must not take it for a failure of the app's.
  answer.catch(() => undefined)
  answers.set(id, answer)
  // A lost answer is asked for again at once, so the last few are enough.
  if (answers.size > 40) answers.delete(answers.keys().next().value as number)
  return answer
}

/** How often one question is asked. Twice was not always enough (Linux, 22 Dec), and asking does nothing more. */
const ASKS = 5

/** Counted over every app this run opens, so no question has another's number. */
let asked = 0

export function answerCollectedEvaluate(app: { evaluate: unknown }): void {
  const evaluate = (app.evaluate as Evaluate).bind(app)
  const answered: Evaluate = async (fn, arg) => {
    if (typeof fn !== 'function') return evaluate(fn, arg)
    const question = [++asked, String(fn), arg]
    for (let ask = 1; ; ask++) {
      try {
        return await evaluate(askOnce, question)
      } catch (err) {
        if (ask >= ASKS || !COLLECTED.test(String(err))) throw err
        console.warn(`[e2e] app.evaluate was collected before it answered; asked again: ${String(fn).slice(0, 80)}`)
      }
    }
  }
  ;(app as { evaluate: Evaluate }).evaluate = answered
}
