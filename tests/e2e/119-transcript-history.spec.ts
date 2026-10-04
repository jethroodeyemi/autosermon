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
/**
 * The toast stack sits bottom-right, over the same corner as this dialog's
 * footer buttons; with one still showing, a real click there can land on the
 * toast instead. Let it clear first rather than reach through it.
 */
const waitForToastsGone = (): Promise<void> => expect(toasts()).toHaveCount(0, { timeout: 6_000 })

/** A clean reopen on this session: each footer action gets a fresh render rather than one still carrying the last. */
const reopenOn = async (title: string): Promise<void> => {
  if (await storeState<boolean>(h.page, 'transcriptHistoryOpen')) await closeHistory()
  await openHistory()
  await row(title).click()
  await waitForToastsGone()
}

test.describe('a finished session with a detected verse', () => {
  let session: TranscriptSession

  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', {
      transcription: { keepHistory: true, remoteUrl: asr.url },
      // Off, so starting transcription does not also kick off the minutes-long
      // semantic index build for KJV — these tests have nothing to do with
      // paraphrase matching, and that background work was found to starve the
      // renderer long enough to make every click here look like it had hung.
      bible: { paraphrase: { enabled: false } }
    })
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
    await reopenOn(session.title)
    await h.page.getByRole('button', { name: 'Export ▾' }).click()
    await h.page.getByRole('menuitem', { name: 'Data (.json)' }).click()
    const toast = toasts().filter({ hasText: /^Exported to/ }).last()
    await expect(toast).toBeVisible()
    // The message span only: the toast also holds a "×" dismiss button, whose
    // glyph textContent() would otherwise concatenate onto the path.
    const text = (await toast.locator('.pretty').textContent()) ?? ''
    const path = text.replace(/^Exported to\s*/, '').trim()
    const written = JSON.parse(readFileSync(path, 'utf8')) as TranscriptSession
    expect(written.id).toBe(session.id)
    expect(written.lines.length).toBeGreaterThan(0)
    expect(written.lines.map((l) => l.text).join(' ')).toContain('welcome to the service')
  })

  test('Export ▾ offers a locked Service summary rather than hiding it', async () => {
    await reopenOn(session.title)
    await h.page.getByRole('button', { name: 'Export ▾' }).click()
    await h.page.getByRole('menuitem', { name: 'Service summary (.md)' }).click()
    // Free tier: the service refuses and says so, same gate for every export path.
    await expect(toasts().last()).not.toContainText('Exported to')
  })

  test('Recap slides saves a presentation from the transcript', async () => {
    // Not gated: it is composed from the service's own points and verses,
    // AutoSermon Cloud's polish aside, so this is every plan's to use.
    await reopenOn(session.title)
    await h.page.getByRole('button', { name: /^Recap slides/ }).click()
    await expect(toasts().last()).toContainText(`Saved “${session.title} recap”`)
    const items = (await invoke<{ items: Array<{ name: string; kind: string }> }>(h.page, 'library:snapshot')).items
    expect(items.some((i) => i.name === `${session.title} recap` && i.kind === 'presentation')).toBe(true)
  })

  test('Delete asks first, and the session is gone from the list after', async () => {
    await reopenOn(session.title)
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

test.describe('deleting the session being transcribed into', () => {
  test('clears the transcript and detected-scripture panels, the way "+ New session" does', async () => {
    await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true, remoteUrl: asr.url } })
    const live = await invoke<TranscriptSession>(h.page, 'transcribe:newSession')
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
    await invoke(h.page, 'transcribe:pushText', 'the live words on screen right now', true)
    await expect.poll(() => storeState<unknown[]>(h.page, 'transcript')).not.toEqual([])

    await openHistory()
    // Sorted newest first: whichever row this session is, it is the top one.
    const top = dialog().locator('[class*="sessRow"]').first()
    await expect(top).toContainText(live.title)
    await top.click()
    await waitForToastsGone()
    await h.page.getByRole('button', { name: 'Delete' }).click({ force: true })
    await h.page
      .getByRole('dialog', { name: `Delete “${live.title}”?` })
      .getByRole('button', { name: 'Delete', exact: true })
      .click()
    await expect
      .poll(async () =>
        (await invoke<Array<{ id: string }>>(h.page, 'transcribe:sessions')).some((s) => s.id === live.id)
      )
      .toBe(false)

    // What the live panels were showing for the session just deleted is not
    // the fresh one the service replaced it with.
    await expect.poll(() => storeState<unknown[]>(h.page, 'transcript')).toEqual([])
    expect(await storeState<unknown[]>(h.page, 'detections')).toEqual([])

    await closeHistory()
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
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
