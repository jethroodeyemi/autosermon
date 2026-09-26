/**
 * Replays recorded transcripts through the detector, without the audio.
 *
 * Transcription and detection are separate problems, and the slow one is
 * already solved: every sermon run recorded exactly what the app heard. Feeding
 * those lines back through the detector measures a detection change across the
 * whole corpus in seconds rather than the hours a re-run of the audio costs —
 * and measures it on real, misheard, live-service text rather than anything
 * synthesised.
 *
 *   RUNS=<dir of *.run.json>   OUT=<path to json>
 */
import { expect, test } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { Detection } from '../../src/shared/types'

const RUNS = process.env.RUNS ?? ''
const OUT = process.env.OUT ?? ''

test.describe.configure({ timeout: 60 * 60_000 })

/** One entry per paragraph, not one per time it grew. */
const paragraphs = (lineLog: Array<{ text: string }>): string[] =>
  lineLog
    .reduce<Array<{ text: string }>>((kept, entry) => {
      const last = kept[kept.length - 1]
      if (last && entry.text.startsWith(last.text)) kept[kept.length - 1] = entry
      else kept.push(entry)
      return kept
    }, [])
    .map((l) => l.text)

test('replay every recorded transcript through the detector', async () => {
  test.skip(!RUNS || !existsSync(RUNS), 'set RUNS to a directory of run.json files')
  const h: Harness = await launch()

  /*
   * A real driver has to be running, because `transcribe:pushText` is refused
   * outright when nothing is listening. Local is the cheap one for this: its
   * pushText hands the line straight to the detector without the speech model
   * being asked for anything.
   */
  const root =
    process.platform === 'win32'
      ? join(process.env.APPDATA ?? '', 'autosermon', 'models')
      : join(process.env.HOME ?? '', '.config', 'autosermon', 'models')
  const binary = [join(root, 'bin', 'whisper-cli.exe'), join(root, 'whisper-cli')].find((p) => existsSync(p))
  // Only a model the app still offers; the profile may keep files it no longer lists.
  const model = ['ggml-small.bin', 'ggml-base.bin'].find((f) => existsSync(join(root, f)))
  test.skip(!binary || !model, 'no whisper engine and model on this machine')
  const profileModels = join(h.userData, 'models')
  mkdirSync(profileModels, { recursive: true })
  copyFileSync(join(root, model!), join(profileModels, model!))

  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'local', localBinary: binary!, microphoneId: 'no-such-microphone' },
    bible: {
      searchMode: 'offline',
      paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75 }
    }
  })
  const offered = await invoke<Array<{ id: string; installed: boolean }>>(h.page, 'transcribe:localModels')
  const usable = offered.find((m) => m.installed)
  expect(usable, 'the borrowed model is not one the app offers').toBeTruthy()
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable!.id } })

  const files = readdirSync(RUNS).filter((f) => f.endsWith('.run.json'))
  const out: Record<string, Array<{ ref: string; kind: string; confidence: number; source: string }>> = {}

  for (const file of files) {
    const id = file.replace(/\.run\.json$/, '')
    const run = JSON.parse(readFileSync(join(RUNS, file), 'utf8'))
    const lines = paragraphs(run.lineLog ?? [])

    /*
     * A fresh session per sermon: the detector carries a chapter forward from
     * one line to the next, and that state must not leak between preachers.
     */
    await h.page.evaluate(async () => {
      const store = (window as unknown as {
        __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
      }).__STORE__
      await store.getState().newTranscriptSession()
    })
    await invoke(h.page, 'transcribe:start', 'local')

    for (const line of lines) {
      await invoke(h.page, 'transcribe:pushText', line, true)
    }
    // The detector defers a chapter briefly in case a verse follows it.
    await h.page.waitForTimeout(3500)

    const dets = await storeState<Detection[]>(h.page, 'detections')
    out[id] = dets.map((d) => ({
      ref: d.ref,
      kind: d.kind,
      confidence: d.confidence,
      source: (d.sourceText ?? '').slice(0, 70)
    }))
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    console.log(`  ${id}: ${lines.length} lines -> ${out[id].length} detections`)
  }

  writeFileSync(OUT || join(RUNS, 'replay.json'), JSON.stringify(out, null, 1))
  console.log(`REPLAY ${OUT || join(RUNS, 'replay.json')}`)
  await h.close()
  expect(Object.keys(out).length).toBeGreaterThan(0)
})
