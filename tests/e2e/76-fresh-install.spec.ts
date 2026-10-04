/**
 * A church that has just installed AutoSermon, and nothing else.
 *
 * Every other test that needs local transcription borrows the engine and the
 * model from whatever is already on this machine — the service suite copies
 * both out of the developer's own profile. That is a fine way to run a replay
 * quickly and a poor way to know whether anybody else could. Deleting that
 * profile broke every one of those tests at once, which is the honest signal:
 * they were testing an app somebody had already provisioned by hand.
 *
 * This one starts from nothing and uses only what an operator can reach. It
 * downloads, so it is slower than the rest and needs the network; where there
 * is none it says so rather than passing quietly.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { LocalEngineInfo } from '../../src/shared/ipc'

let h: Harness

/** The smallest model the app offers, because this test pays for the bytes. */
const MODEL = 'whisper-base'

test.describe.configure({ mode: 'serial', timeout: 15 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

const online = async (): Promise<boolean> => {
  try {
    const res = await fetch('https://api.github.com/', { method: 'HEAD' })
    return res.ok || res.status === 403
  } catch {
    return false
  }
}

test('a fresh profile has no engine, and says so', async () => {
  const found = await invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')
  test.skip(found.path !== null, 'this machine has a whisper.cpp build on its PATH')
  expect(found.source, 'an empty profile claimed to have an engine').toBeNull()
})

test('the app can fetch its own speech engine', async () => {
  test.skip(!(await online()), 'no network to download an engine with')
  const can = await invoke<boolean>(h.page, 'transcribe:engineInstallable')
  test.skip(!can, `whisper.cpp publishes no build for ${process.platform}/${process.arch}`)

  const res = await invoke<{ ok: boolean; error?: string }>(h.page, 'transcribe:installLocalEngine')
  expect(res.error ?? '', 'installing the engine failed').toBe('')
  expect(res.ok).toBe(true)

  /*
   * And the app can find what it just installed. Downloading into a directory
   * nothing looks in is the failure this guards: the archive lands, the page
   * says it worked, and Start still reports no engine.
   */
  const found = await invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')
  expect(found.path, 'the engine was installed and then not found').toBeTruthy()
  expect(found.source, 'an installed engine should say it was installed').toBe('installed')
})

test('the app can fetch a model, and reports it as installed', async () => {
  test.skip(!(await online()), 'no network to download a model with')
  const before = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  expect(before.some((m) => m.id === MODEL), `${MODEL} is not one of the models the app offers`).toBe(true)

  const res = await invoke<{ ok: boolean; error?: string }>(h.page, 'transcribe:installLocalModel', MODEL)
  expect(res.ok, `installing the model failed: ${res.error ?? ''}`).toBe(true)
  // Where no engine build is published (a Mac), the model still lands, with a note on where the engine comes from.
  if (await invoke<boolean>(h.page, 'transcribe:engineInstallable')) expect(res.error ?? '', 'the model came with a warning').toBe('')
  else expect(res.error ?? '').toMatch(/No speech engine to download/)

  const after = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  expect(after.find((m) => m.id === MODEL)?.installed, 'the model downloaded but is not reported installed').toBe(
    true
  )
})

test('and local transcription starts on what it downloaded, with nothing borrowed', async () => {
  test.skip(!(await online()), 'nothing was downloaded to start')
  const engine = await invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')
  test.skip(!engine.path, 'no engine was installed')

  await invoke(h.page, 'settings:patch', {
    transcription: {
      mode: 'local',
      localModel: MODEL,
      /*
       * The operator's real microphone must not be opened: with one attached,
       * a room with a fan in it is enough to make this pass whatever the app
       * did.
       */
      microphoneId: 'no-such-microphone'
    }
  })

  /*
   * Started, not transcribing. What is being proved is that an app provisioned
   * entirely by itself gets as far as a running engine — the words are the
   * subject of 54-local-transcription, which borrows a bigger model to get
   * them. Tiny on a silent fixture would be a slow way to test nothing.
   */
  // `transcribe:start` resolves to nothing and throws on refusal, so the
  // failure to catch is the throw and then the status the store settles on.
  await invoke(h.page, 'transcribe:start', 'local')

  const status = await storeState<{ state: string; message?: string }>(h.page, 'transcription')
  expect(status.state, `Local fell over: ${status.message ?? ''}`).not.toBe('error')
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
})
