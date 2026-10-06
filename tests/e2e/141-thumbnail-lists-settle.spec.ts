/**
 * A list of slide pictures holds still at every height.
 *
 * Seen on the desk: a click on Alert in the message theme editor set the list
 * of message themes jumping, frame after frame, until the pane was widened.
 * Each picture took its height from the width it measured a frame before. A
 * list within a few pixels of fitting got a scrollbar, which narrowed it; the
 * pictures shrank a frame later and the list fitted, so the scrollbar went,
 * the list widened, the pictures grew back, and round again — every frame.
 * The pictures now take their height from their width in CSS, so the
 * browser settles the scrollbar in one layout.
 *
 * Each list here is held at every height from just under its content to
 * just over it (the band where the scrollbar decides whether it is needed),
 * and its width is watched for a change it did not ask for.
 */
import { expect, test, type Locator } from '@playwright/test'
import { goTo, launch, storeState, type Harness } from './helpers'
import type { MessageTheme, Theme } from '../../src/shared/types'

let h: Harness

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => void> } }
const call = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

/**
 * Heights at which the list's width kept changing by itself, with how often.
 * Empty is a list that settles. The band covers a scrollbar's worth of
 * picture height for every picture in the list.
 */
const unsettled = (scroller: Locator): Promise<Array<{ height: number; changes: number }>> =>
  scroller.evaluate(async (el) => {
    const box = el as HTMLElement
    const frames = (n: number): Promise<void> =>
      new Promise((done) => {
        const step = (left: number): void => {
          if (left <= 0) done()
          else requestAnimationFrame(() => step(left - 1))
        }
        step(n)
      })
    const was = { flex: box.style.flex, height: box.style.height }
    box.style.flex = 'none'
    box.style.height = '40px'
    await frames(3)
    // The content's height with the bar showing; without it, the pictures are taller.
    const content = box.scrollHeight
    const out: Array<{ height: number; changes: number }> = []
    for (let height = content - 2; height <= content + 48; height++) {
      box.style.height = `${height}px`
      await frames(2)
      let changes = 0
      let width = box.clientWidth
      for (let i = 0; i < 12; i++) {
        await frames(1)
        if (box.clientWidth !== width) {
          changes++
          width = box.clientWidth
        }
      }
      if (changes) out.push({ height, changes })
    }
    box.style.flex = was.flex
    box.style.height = was.height
    return out
  })

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

test('the message theme editor’s list of themes', async () => {
  const themes = await storeState<MessageTheme[]>(h.page, 'messageThemes')
  await call('openOverlayEditor', 'messageTheme', themes[themes.length - 1]!.id)
  const list = h.page.locator('[data-editor-entries]')
  await expect(list.locator('[data-editor-entry]')).toHaveCount(themes.length)
  expect(await unsettled(list)).toEqual([])
  await call('closeOverlayEditor')
})

test('the theme editor’s list of slides', async () => {
  const themes = await storeState<Theme[]>(h.page, 'themes')
  await call('openThemeEditor', themes[0]!.id)
  const list = h.page.locator('[data-editor-entries], [data-editor-slides]').first()
  await expect(list).toBeVisible()
  expect(await unsettled(list)).toEqual([])
  await call('closeOverlays')
})

for (const tab of ['props'] as const) {
  test(`the ${tab === 'props' ? 'Props' : 'Messages'} tab beside the slides`, async () => {
    await goTo(h.page, 'service')
    await h.page.getByRole('tablist', { name: 'Rail' }).getByRole('tab', { name: tab === 'props' ? 'Props' : 'Messages' }).click()
    const pane = h.page.locator(`[data-rail-pane="${tab}"]`)
    await expect(pane).toBeVisible()
    const scroller = pane.locator('*').filter({ hasNot: h.page.locator('[data-rail-pane]') })
    const index = await scroller.evaluateAll((els) =>
      els.findIndex((el) => {
        const y = getComputedStyle(el).overflowY
        return (y === 'auto' || y === 'scroll') && el.querySelector('[data-slide-auto]') !== null
      })
    )
    expect(index, 'a scrolling list with slide pictures in it').toBeGreaterThanOrEqual(0)
    expect(await unsettled(scroller.nth(index))).toEqual([])
  })
}
