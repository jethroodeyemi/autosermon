/**
 * A presentation followed as it is preached.
 *
 * The sermon item names the presentation in its session, the service runs, and
 * the words arrive through a speech server the spec speaks into — the real
 * remote driver, the real transcript, the real director.
 */
import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import type { DirectorState, ProgramState, ServiceItem } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { goTo, invoke, launch, startFakeAsr, type FakeAsr, type Harness } from './helpers'

const DECK = join(__dirname, 'fixtures', 'faith-sermon.pptx')

let h: Harness
let asr: FakeAsr
let deck: ServiceItem

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const director = (): Promise<DirectorState> => invoke<DirectorState>(h.page, 'director:state')
const shownSlide = async (): Promise<number | null> => {
  const content = (await program()).content
  return content?.type === 'slide' && content.itemId === deck.id ? content.slideIndex : null
}

test.beforeAll(async () => {
  // Built from the file: which way the slides were drawn is not what this is about.
  h = await launch({ env: { AUTOSERMON_NO_POWERPOINT: '1' } })
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    // A sermon on faith quotes Mark 11; nothing here should put a verse over the deck.
    bible: { paraphrase: { enabled: false } }
  })

  const imported = await invoke<{ created: { items: string[] } }>(h.page, 'doc:import', [DECK])
  const snapshot = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  deck = snapshot.items.find((i) => i.id === imported.created.items[0])!
  expect(deck.slides.map((s) => s.title)).toEqual([
    'Faith That Moves Mountains',
    'Have faith in God',
    'Speak to the mountain',
    'Believe that you receive'
  ])

  // Through the store, as the Schedule screen loads one, so it is the one on show there.
  await h.page.evaluate(
    async (sch) =>
      (window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }).__STORE__
        .getState()
        .saveSchedule(sch),
    {
      id: 'follow-deck',
      name: 'Deck Sunday',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sessions: [
        { id: 's-welcome', name: 'Welcome', kind: 'welcome', duration: 600, triggered: false },
        { id: 's-word', name: 'The WORD', kind: 'word', duration: 2400, triggered: false, presentationId: deck.id }
      ]
    }
  )
  const schedule = (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).schedules.find((s) => s.id === 'follow-deck')!
  expect(schedule.sessions[1]?.presentationId).toBe(deck.id)
  await invoke(h.page, 'director:use', schedule.id, null)
  await invoke(h.page, 'transcribe:start')
  await asr.connected()
  await invoke(h.page, 'director:start')
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test('the session names its presentation in Edit session, and a change there is saved', async () => {
  await goTo(h.page, 'timer')
  const row = h.page.getByRole('row').filter({ hasText: 'The WORD' })
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  const picker = h.page.getByRole('dialog').getByRole('combobox', { name: 'Presentation or playlist', exact: true })
  await expect(picker).toHaveAttribute('data-value', `item:${deck.id}`)
  await expect(picker).toHaveText('faith-sermon')
  // Its list finds it by name, and None takes it off.
  await picker.click()
  await h.page.getByRole('textbox', { name: 'Search presentation or playlist' }).fill('faith')
  const list = h.page.getByRole('listbox', { name: 'Presentation or playlist' })
  await expect(list.getByRole('option')).toHaveCount(1)
  await h.page.getByRole('textbox', { name: 'Search presentation or playlist' }).fill('')
  await list.locator('[data-value=""]').click()
  await expect(picker).toHaveText('None')
  await h.page.getByRole('button', { name: 'Save session' }).click()
  const saved = async (): Promise<string | null | undefined> =>
    (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).schedules
      .find((s) => s.id === 'follow-deck')
      ?.sessions.find((s) => s.name === 'The WORD')?.presentationId
  await expect.poll(saved).toBeNull()

  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  await picker.click()
  await h.page.getByRole('listbox', { name: 'Presentation or playlist' }).locator(`[data-value="item:${deck.id}"]`).click()
  await expect(picker).toHaveText('faith-sermon')
  await h.page.getByRole('button', { name: 'Save session' }).click()
  await expect.poll(saved).toBe(deck.id)
  // The running service follows the order it started on, so reload it with the edit.
  await invoke(h.page, 'director:use', 'follow-deck', null)
})

test('the operator moving to the sermon puts its first slide up', async () => {
  const state = await invoke<DirectorState>(h.page, 'director:goToSegment', 1)
  expect(state.presentation).toMatchObject({ itemId: deck.id, name: 'faith-sermon', slides: 4 })
  await expect.poll(shownSlide).toBe(0)
})

/** Auto live, as the switch in the header turns it on. */
const autoLive = (on: boolean): Promise<void> =>
  h.page.evaluate((v) => {
    ;(window as unknown as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } }).__STORE__
      .getState()
      .setAutoLive(v)
  }, on)

/*
 * A verse the preacher's own slide carries is the slide's. On 27 Sep the
 * operator never put one of the sermon's verses up as scripture; they read
 * it off the slide. The app put each one up over the sermon.
 */
test('a verse its slide carries stays the slide, even with Auto live on', async () => {
  await autoLive(true)
  asr.say('Turn with me to Mark chapter 11 verse 23.')
  // Heard, and found: this is not a verse the detector missed.
  const found = (): Promise<string[]> =>
    h.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { detections: Array<{ ref: string }> } } }).__STORE__
        .getState()
        .detections.map((d) => d.ref)
    )
  await expect.poll(found, { timeout: 6_000 }).toContain('Mark 11:23')
  await h.page.waitForTimeout(1_500)
  expect((await program()).content?.type, 'the verse went up over the slide that carries it').toBe('slide')
  expect(await shownSlide()).toBe(0)
  // Left on: turned off while the service runs, the deck is held too (spec 153), and the tests after this follow it.
})

test('preaching what the next slide says moves the deck there', async () => {
  // A sermon slide stays up fifteen seconds before preached words move it on.
  await h.page.waitForTimeout(15_500)
  asr.say('Have faith in God. Jesus spoke to the fig tree, and the disciples saw it withered away from the roots.')
  await expect.poll(shownSlide, { timeout: 8_000 }).toBe(1)
})

test('a request moves the deck once, as it is heard, and not again when it settles', async () => {
  // Just after the words took the deck on, "next slide" asks for the slide they took it to, and it stays (deck.ts requests).
  asr.say('Next slide.', true)
  await h.page.waitForTimeout(1_500)
  expect(await shownSlide(), 'the screens caught up with the sermon, and went past it').toBe(1)

  asr.say('Okay, next slide', false)
  await expect.poll(shownSlide, { timeout: 5_000 }).toBe(2)
  asr.say('Okay, next slide please.', true)
  await h.page.waitForTimeout(1_500)
  expect(await shownSlide(), 'the settled words of the same request moved the deck again').toBe(2)

  asr.say('Sorry, can you go back?')
  await expect.poll(shownSlide, { timeout: 5_000 }).toBe(1)
})

test('the same words in the sermon are the sermon, not a request', async () => {
  asr.say('Church, you have to move on from your past, and go back to what God said.')
  await h.page.waitForTimeout(1_500)
  expect(await shownSlide()).toBe(1)
})

test('carries on from wherever the operator puts it, and says where it is', async () => {
  await invoke(h.page, 'program:show', { type: 'slide', itemId: deck.id, slideIndex: 3, slide: deck.slides[3] })
  asr.say('Go back one slide.')
  await expect.poll(shownSlide, { timeout: 5_000 }).toBe(2)
  await expect.poll(async () => (await director()).presentation?.slide).toBe(2)

  await goTo(h.page, 'service')
  await h.page.locator('[data-tour="auto"]').click()
  await expect(h.page.getByText('Following faith-sermon — slide 3 of 4')).toBeVisible()
  await h.page.keyboard.press('Escape')
})

/*
 * The operator has the next point up as it is begun; a paragraph can run
 * twenty seconds before the recogniser settles it.
 */
test('preached words move the deck as they are heard, before their paragraph settles', async () => {
  await h.page.waitForTimeout(15_500)
  asr.say('What things soever ye desire, when ye pray, believe that ye receive them', false)
  await expect.poll(shownSlide, { timeout: 5_000 }).toBe(3)
  asr.say('What things soever ye desire, when ye pray, believe that ye receive them, and ye shall have them.', true)
})

test('a slide stays up while it is being preached, and goes when the room is quiet', async () => {
  await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 4 } })
  try {
    // Put up under the short hold: a slide already up keeps the hold it went up with.
    asr.say('Go back one slide.')
    await expect.poll(shownSlide, { timeout: 5_000 }).toBe(2)
    // Twice the hold, talking all the way through it.
    const until = Date.now() + 8_000
    while (Date.now() < until) {
      asr.say('Speak to the mountain, and say be thou removed.', true)
      await h.page.waitForTimeout(1_000)
    }
    expect(await shownSlide(), 'the slide came down while it was still being preached').toBe(2)
    await expect.poll(shownSlide, { timeout: 8_000 }).toBeNull()
  } finally {
    await invoke(h.page, 'settings:patch', { display: { autoClearSeconds: 120 } })
  }
})

// Last, because a verse up outranks the deck and would hold the screens from the tests after it.
test('a verse the deck does not carry still goes up with Auto live on', async () => {
  await autoLive(true)
  asr.say('John chapter 3 verse 16, for God so loved the world.')
  await expect.poll(async () => (await program()).content?.type, { timeout: 6_000 }).toBe('scripture')
  await autoLive(false)
})
