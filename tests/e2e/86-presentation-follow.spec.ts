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

  // Through the store, as the Timer screen loads one, so it is the one on show there.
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
  await row.getByTitle('Edit session').click()
  const picker = h.page.getByTitle('The presentation to follow while this session runs')
  await expect(picker).toHaveValue(deck.id)
  await expect(picker.locator('option', { hasText: 'faith-sermon' })).toHaveCount(1)

  await picker.selectOption('')
  await h.page.getByRole('button', { name: 'Save session' }).click()
  const saved = async (): Promise<string | null | undefined> =>
    (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).schedules
      .find((s) => s.id === 'follow-deck')
      ?.sessions.find((s) => s.name === 'The WORD')?.presentationId
  await expect.poll(saved).toBeNull()

  await row.getByTitle('Edit session').click()
  await picker.selectOption(deck.id)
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

test('preaching what the next slide says moves the deck there', async () => {
  // The words before a move belong to the slide it left; give them time to go.
  await h.page.waitForTimeout(6_500)
  asr.say('Have faith in God. Jesus spoke to the fig tree, and the disciples saw it withered away from the roots.')
  await expect.poll(shownSlide, { timeout: 8_000 }).toBe(1)
})

test('a request moves the deck once, as it is heard, and not again when it settles', async () => {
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
