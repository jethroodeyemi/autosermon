/**
 * Whether the app knows what its engine is actually running on.
 *
 * ggml loads its backends dynamically and, in a release build, says nothing at
 * all when one fails to load — it quietly leaves the processor in charge. So a
 * machine with a perfectly good graphics chip can be transcribing on its cores
 * with no sign of it anywhere, which is the failure this guards: the app must
 * read the engine's own greeting rather than trust the hardware it detected.
 *
 * Skipped where the installed engine has no accelerated backend, because then
 * there is nothing to tell apart.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { LocalEngineInfo } from '../../src/shared/ipc'

const root =
  process.platform === 'win32'
    ? join(process.env.APPDATA ?? '', 'autosermon', 'models')
    : join(process.env.HOME ?? '', '.config', 'autosermon', 'models')

/** The engine folder to test, so an accelerated build can be pointed at. */
const engineDir = join(root, process.env.ENGINE ?? 'bin')

test('the app reports the backend its engine actually loaded', async () => {
  test.skip(!existsSync(engineDir), 'no engine installed on this machine')

  const h: Harness = await launch()
  // Into the throwaway profile, which is where the app looks for an engine.
  const binDir = join(h.userData, 'models', 'bin')
  mkdirSync(binDir, { recursive: true })
  for (const f of readdirSync(engineDir)) copyFileSync(join(engineDir, f), join(binDir, f))

  const engine = await invoke<LocalEngineInfo>(h.page, 'transcribe:localEngine')
  console.log(`engine backend: ${engine.backend}, resident: ${engine.resident}`)

  expect(engine.path, 'the app did not find the engine it was given').toBeTruthy()
  expect(['cuda', 'vulkan', 'metal', 'cpu']).toContain(engine.backend)

  /*
   * When an accelerated backend is present it must be reported, and when it is
   * not the answer must be "cpu" rather than an optimistic guess — those are
   * the two ways this can be wrong and they are equally bad.
   */
  const accelerated = readdirSync(engineDir).some((f) => /ggml-(vulkan|cuda|metal)/i.test(f))
  if (accelerated) {
    expect(engine.backend, 'an accelerated engine was reported as running on the processor').not.toBe('cpu')
  } else {
    expect(engine.backend, 'a processor-only engine claimed a graphics card').toBe('cpu')
  }

  await h.close()
})
