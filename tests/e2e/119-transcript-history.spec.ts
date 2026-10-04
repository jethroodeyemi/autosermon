/**
 * Transcript history: the list of past sessions, a session's lines and
 * detected scripture, export, recap slides and delete — driven through the
 * real transcription pipeline (`transcribe:pushText` stands in for speech,
 * the same way other transcription specs feed it).
 */
import { expect, test, type Locator } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { TranscriptSession } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

test.beforeAll(async () => {
  h = await launch()
  // Remote mode against a local WebSocket ASR, same as the other
  // transcription specs: `pushText` still carries the words, this just gives
  // `transcribe:start` somewhere real to reach.
  asr = await startFakeAsr()
  await goTo(h.page, 'bible')
})
test.afterAll(async () => {
  await asr?.close()
  await h?.close()
})

const openMenu = async (): Promise<void> => {
  await h.page.getByLabel('Transcription options').click()
}
const openHistory = async (): Promise<void> => {
  await openMenu()
  await h.page.getByRole('menuitem', { name: 'Transcript history' }).click()
  await expect(h.page.getByRole('dialog', { name: 'Transcript history' })).toBeVisible()
}
const closeHistory = async (): Promise<void> => {
  await h.page.keyboard.press('Escape')
  await expect.poll(() => storeState<boolean>(h.page, 'transcriptHistoryOpen')).toBe(false)
}
const dialog = (): Locator => h.page.getByRole('dialog', { name: 'Transcript history' })
const row = (title: string): Locator => dialog().locator('[class*="sessRow"]', { hasText: title })
const toasts = (): Locator => h.page.getByRole('status')

test.describe('a finished session with a detected verse', () => {
  let session: TranscriptSession

  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true, remoteUrl: asr.url } })
    session = await invoke<TranscriptSession>(h.page, 'transcribe:newSession')
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
    await invoke(h.page, 'transcribe:pushText', 'welcome to the service this morning', true)
    await invoke(h.page, 'transcribe:pushText', 'our reading is from john chapter three verse sixteen', true)
    await invoke(h.page, 'transcribe:stop')
  })

  test('the row lists it, and selecting it shows its lines and the verse it detected', async () => {
    await openHistory()
    const r = row(session.title)
    await expect(r).toBeVisible()
    await r.click()
    await expect(dialog().locator('[class*="lineRow"]').first()).toContainText('welcome to the service this morning')
    await expect(dialog().locator('[class*="detRow"]')).toContainText('John 3:16')
  })

  test('Export writes the file in the format chosen', async () => {
    await h.page.getByRole('button', { name: 'Export ▾' }).click()
    await h.page.getByRole('menuitem', { name: 'Data (.json)' }).click()
    const toast = toasts().filter({ hasText: /^Exported to/ }).last()
    await expect(toast).toBeVisible()
    const text = (await toast.textContent()) ?? ''
    const path = text.replace(/^Exported to\s*/, '').trim()
    const written = JSON.parse(readFileSync(path, 'utf8')) as TranscriptSession
    expect(written.id).toBe(session.id)
    expect(written.lines.length).toBeGreaterThan(1)
  })

  test('Export ▾ offers a locked Service summary rather than hiding it', async () => {
    await h.page.getByRole('button', { name: 'Export ▾' }).click()
    await h.page.getByRole('menuitem', { name: 'Service summary (.md)' }).click()
    // Free tier: the service refuses and says so, same gate for every export path.
    await expect(toasts().last()).not.toContainText('Exported to')
  })

  test('Recap slides is offered, not hidden, and explains what unlocks it', async () => {
    const recap = h.page.getByRole('button', { name: /^Recap slides/ })
    await recap.click()
    const note = h.page.getByRole('note')
    await expect(note).toBeVisible()
    await expect(note).toContainText(/account|plan|sign/i)
  })

  test('Delete asks first, and the session is gone from the list after', async () => {
    await h.page.getByRole('button', { name: 'Delete' }).click()
    const confirm = h.page.getByRole('dialog', { name: `Delete “${session.title}”?` })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(row(session.title)).toHaveCount(0)
    expect((await invoke<Array<{ id: string }>>(h.page, 'transcribe:sessions')).some((s) => s.id === session.id)).toBe(
      false
    )
    await closeHistory()
  })
})

test('with history off, the window offers the setting instead of a list', async () => {
  await invoke(h.page, 'settings:patch', { transcription: { keepHistory: false } })
  await openHistory()
  await expect(h.page.getByText('Transcript history is turned off')).toBeVisible()
  await h.page.getByRole('button', { name: 'Open transcription settings' }).click()
  await expect.poll(() => storeState<boolean>(h.page, 'transcriptHistoryOpen')).toBe(false)
  expect(await storeState<string>(h.page, 'screen')).toBe('settings')
  expect(await storeState<string>(h.page, 'settingsPage')).toBe('transcription')
  await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true } })
})
