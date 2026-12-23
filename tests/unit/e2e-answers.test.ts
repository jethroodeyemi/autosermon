/**
 * The end-to-end harness's evaluate (tests/e2e/answers.ts): a lost answer is
 * asked for again without doing the thing again.
 */
import { describe, expect, it, vi } from 'vitest'
import { answerCollectedEvaluate } from '../e2e/answers'

type Evaluate = (fn: unknown, arg?: unknown) => Promise<unknown>

/** An app whose main process runs what it is asked, and loses the answers of the questions named. */
const appLosing = (...lost: number[]): { evaluate: Evaluate; asked: () => number } => {
  let n = 0
  return {
    evaluate: async (fn, arg) => {
      const at = ++n
      const answer = await (fn as (electron: unknown, arg: unknown) => unknown)({ name: 'electron' }, arg)
      if (lost.includes(at)) throw new Error('electronApplication.evaluate: Resulting promise was garbage collected.')
      return answer
    },
    asked: () => n
  }
}

const pressed = globalThis as unknown as { __PRESSED__?: number }

describe('an evaluate whose answer was lost', () => {
  it('is asked again, and what it does is done once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    pressed.__PRESSED__ = 0
    const app = appLosing(1, 2)
    answerCollectedEvaluate(app)
    const answer = await app.evaluate((_electron: unknown, by: number) => {
      const g = globalThis as unknown as { __PRESSED__: number }
      g.__PRESSED__ += by
      return g.__PRESSED__
    }, 1)
    expect(answer).toBe(1)
    expect(pressed.__PRESSED__).toBe(1)
    expect(app.asked()).toBe(3)
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('gives each question its own answer, and the function what it was given', async () => {
    const app = appLosing()
    answerCollectedEvaluate(app)
    const read = (electron: { name: string }, arg?: string): string => `${electron.name} ${arg}`
    expect(await app.evaluate(read, 'one')).toBe('electron one')
    expect(await app.evaluate(read, 'two')).toBe('electron two')
    expect(await app.evaluate(read)).toBe('electron undefined')
    expect(app.asked()).toBe(3)
  })

  it('passes on any other failure without asking again', async () => {
    const app = appLosing()
    answerCollectedEvaluate(app)
    await expect(
      app.evaluate(() => {
        throw new Error('no menu item')
      })
    ).rejects.toThrow('no menu item')
    expect(app.asked()).toBe(1)
  })
})
