/** Throwaway. The Psalm 24 reading played as SOUND through the whole app. */
import { expect, test } from '@playwright/test'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Detection } from '../../src/shared/types'

const FROM = Number(process.env.FROM ?? '4470')
const SECONDS = Number(process.env.SECONDS ?? '150')
const WAV = '.cache/services/s13.wav'

const pcmOf = (file: string): Int16Array => {
  const buf = readFileSync(file)
  let at = 12
  while (at + 8 <= buf.length) {
    const id = buf.toString('ascii', at, at + 4)
    const size = buf.readUInt32LE(at + 4)
    if (id === 'data') return new Int16Array(buf.buffer, buf.byteOffset + at + 8, Math.floor(size / 2))
    at += 8 + size + (size % 2)
  }
  throw new Error('no data chunk')
}

test.describe.configure({ timeout: 40 * 60_000 })

test('psalm 24 as audio', async () => {
  test.skip(!existsSync(WAV), 'no recording')
  const h: Harness = await launch()
  const root = join(process.env.APPDATA ?? '', 'autosermon', 'models')
  const engineDir = join(root, 'bin')
  const binary = join(engineDir, 'whisper-cli.exe')
  const model = readdirSync(root).find((f) => f.startsWith('ggml-') && f.includes('turbo'))
  test.skip(!existsSync(binary) || !model, 'no engine/model')
  const profileModels = join(h.userData, 'models')
  mkdirSync(join(profileModels, 'bin'), { recursive: true })
  copyFileSync(join(root, model!), join(profileModels, model!))
  for (const f of readdirSync(engineDir)) copyFileSync(join(engineDir, f), join(profileModels, 'bin', f))

  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'local', localBinary: binary, microphoneId: 'no-such-microphone', language: 'en' },
    bible: {
      searchMode: 'offline',
      aiNotes: { enabled: false },
      paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75 },
      general: { autoLiveThreshold: 85, autoLiveKinds: ['verse', 'point', 'application', 'quote'] }
    }
  })
  const offered = await invoke<Array<{ id: string; installed: boolean; name: string }>>(h.page, 'transcribe:localModels')
  const usable = offered.find((m) => m.installed)
  console.log(`model offered: ${JSON.stringify(offered.map((m) => [m.id, m.installed]))}`)
  expect(usable).toBeTruthy()
  await invoke(h.page, 'settings:patch', { transcription: { localModel: usable!.id } })
  await goTo(h.page, 'service')
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
  await invoke(h.page, 'program:setLive', true)
  await h.page.evaluate(() => {
    ;(window as never as { __STORE__: { getState: () => { setAutoLive: (v: boolean) => void } } })
      .__STORE__.getState().setAutoLive(true)
  })
  await invoke(h.page, 'transcribe:start', 'local')
  await h.page.waitForTimeout(4000)
  console.log('status: ' + JSON.stringify(await invoke(h.page, 'transcribe:status')))

  const whole = pcmOf(WAV)
  const audio = whole.subarray(Math.floor(FROM * 16_000), Math.floor((FROM + SECONDS) * 16_000))
  const BLOCK = 16_000 * 20
  const clockFrom = Date.now()
  let done = 0
  for (let from = 0; from < audio.length; from += BLOCK) {
    const slice = audio.subarray(from, Math.min(audio.length, from + BLOCK))
    const b64 = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength).toString('base64')
    await h.page.evaluate(async ([encoded, base, off]) => {
      const raw = atob(encoded as string)
      const bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i)
      const samples = new Int16Array(bytes.buffer)
      const step = 16_000 / 4
      const api = (window as never as { autosermon: Record<string, (...a: unknown[]) => Promise<unknown>> }).autosermon
      for (let at = 0; at < samples.length; at += step) {
        const part = samples.slice(at, Math.min(samples.length, at + step))
        await api['transcribe:pushAudio'](part.buffer, false)
        const wait = (base as number) + ((off as number) + (at + part.length) / 16_000) * 1000 - Date.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
    }, [b64, clockFrom, done] as [string, number, number])
    done += slice.length / 16_000
    console.log(`  played ${done}s / ${SECONDS}s  status=${JSON.stringify(await invoke(h.page, 'transcribe:status'))}`)
  }
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await h.page.waitForTimeout(15_000)

  const t = await storeState<Array<{ t: number; text: string; final: boolean }>>(h.page, 'transcript')
  console.log('\n=== PARAGRAPHS the app kept ===')
  for (const l of t) console.log(`  t=${l.t} final=${l.final}  ${l.text}`)
  const dets = await storeState<Detection[]>(h.page, 'detections')
  console.log('\n=== DETECTIONS ===')
  console.log(dets.length ? dets.map((d) => `  ${d.kind} ${String(d.confidence).padStart(3)} ${d.ref}  <- ${(d.sourceText ?? '').slice(0, 80)}`).join('\n') : '  (nothing)')
  await h.close()
  expect(true).toBe(true)
})
