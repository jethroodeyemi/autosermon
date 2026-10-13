/**
 * Settings → MIDI and the pedal, every control driven.
 *
 * A fake controller stands in for Web MIDI in the page. Unlike the one in
 * 59-midi-mapping it can be unplugged and plugged back, refused, delayed, or
 * taken away altogether, and it keeps every output a test note was sent to: so
 * the states a church meets on a Sunday (a pedal swapped for another, a laptop
 * that never asked for MIDI) can be stood up and looked at.
 *
 * The 15 actions are each pressed on the pedal and read off the live output,
 * the timer or the transcription, the way an operator would see them.
 */
import { expect, test } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import type { MidiAction, MidiBinding, ProgramState, ServiceItem, Settings, TimerState } from '../../src/shared/types'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { silentWav } from './audio-fixture'

let h: Harness
let asr: FakeAsr
let trackId = ''

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

/* ------------------------------------------------------------- the fake */

/** Installs the fake interface; the page boots onto it after the reload in `boot`. */
async function installFakeMidi(): Promise<void> {
  await h.page.addInitScript(() => {
    type Message = { data: Uint8Array }
    interface Port {
      id: string
      name: string
      onmidimessage: ((e: Message) => void) | null
    }
    interface Out {
      id: string
      name: string
      send: (data: number[]) => void
    }
    interface Access {
      inputs: Map<string, Port>
      outputs: Map<string, Out>
      onstatechange: ((e: unknown) => void) | null
    }

    const inputNames = new Map([
      ['pedal-1', 'Fake Foot Pedal'],
      ['pad-2', 'Fake Pad Controller']
    ])
    const outputNames = new Map([
      ['out-1', 'Fake MIDI Out'],
      ['out-2', 'Second MIDI Out']
    ])
    // Every access handed out. Each request gets its own port objects, as Chromium
    // does, and a controller reaches all of them at once.
    const accesses: Access[] = []
    const sent: Array<[string, number[]]> = []
    let refusing = false
    let requests = 0
    let delayMs = 0

    const output = (id: string, name: string): Out => ({ id, name, send: (data) => void sent.push([id, data]) })
    const grant = (): Access => {
      const access: Access = { inputs: new Map(), outputs: new Map(), onstatechange: null }
      for (const [id, name] of inputNames) access.inputs.set(id, { id, name, onmidimessage: null })
      for (const [id, name] of outputNames) access.outputs.set(id, output(id, name))
      accesses.push(access)
      return access
    }
    const request = (): Promise<Access> => {
      requests += 1
      if (refusing) return Promise.reject(new DOMException('Permission denied', 'SecurityError'))
      if (!delayMs) return Promise.resolve(grant())
      return new Promise((resolve) => window.setTimeout(() => resolve(grant()), delayMs))
    }
    const install = (): void => {
      Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', { configurable: true, writable: true, value: request })
    }
    install()
    const changed = (): void => {
      for (const access of accesses) access.onstatechange?.({})
    }

    Object.defineProperty(window, '__FAKE_MIDI__', {
      configurable: true,
      value: {
        /** One message at every handler attached to this input. Returns how many heard it. */
        send(bytes: number[], from = 'pedal-1'): number {
          let heard = 0
          for (const access of accesses) {
            const port = access.inputs.get(from)
            if (!port?.onmidimessage) continue
            port.onmidimessage({ data: Uint8Array.from(bytes) })
            heard += 1
          }
          return heard
        },
        listening: (from = 'pedal-1'): number => accesses.filter((a) => a.inputs.get(from)?.onmidimessage).length,
        sent: (): Array<[string, number[]]> => sent,
        requests: (): number => requests,
        unplug(id: string): void {
          inputNames.delete(id)
          outputNames.delete(id)
          for (const access of accesses) {
            access.inputs.delete(id)
            access.outputs.delete(id)
          }
          changed()
        },
        plug(id: string, name: string, kind: 'input' | 'output' = 'input', quiet = false): void {
          if (kind === 'input') {
            inputNames.set(id, name)
            for (const access of accesses) access.inputs.set(id, { id, name, onmidimessage: null })
          } else {
            outputNames.set(id, name)
            for (const access of accesses) access.outputs.set(id, output(id, name))
          }
          if (!quiet) changed()
        },
        refuse(on: boolean): void {
          refusing = on
        },
        delay(ms: number): void {
          delayMs = ms
        },
        /** Off takes `requestMIDIAccess` away, as a window without Web MIDI has it. */
        supported(on: boolean): void {
          if (on) install()
          else delete (Navigator.prototype as unknown as Record<string, unknown>).requestMIDIAccess
        }
      }
    })
  })
}

const fake = <T = void>(fn: string, ...args: unknown[]): Promise<T> =>
  h.page.evaluate(
    ([f, a]) =>
      (window as unknown as { __FAKE_MIDI__: Record<string, (...x: unknown[]) => unknown> }).__FAKE_MIDI__[f as string](
        ...(a as unknown[])
      ),
    [fn, args] as const
  ) as Promise<T>

/** Presses a control on a fake input. Returns how many handlers heard it. */
const press = (bytes: number[], from = 'pedal-1'): Promise<number> => fake<number>('send', bytes, from)

/** The app, freshly booted onto the fake with every device plugged in. */
const boot = async (): Promise<void> => {
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await expect.poll(() => fake<number>('listening'), { timeout: 10_000 }).toBeGreaterThan(0)
}

/* ------------------------------------------------------------- the app */

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const timer = (): Promise<TimerState> => invoke<TimerState>(h.page, 'timer:state')
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      const s = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } }).__STORE__.getState()
      void s[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

const binding = (number: number, action: MidiAction, over: Partial<MidiBinding> = {}): MidiBinding => ({
  id: makeId(),
  kind: 'note',
  channel: 0,
  number,
  action,
  ...over
})

/** Saves the mappings and waits until the page has them. */
const bind = async (...list: MidiBinding[]): Promise<void> => {
  await invoke(h.page, 'settings:patch', { midi: { bindings: list } })
  await expect
    .poll(async () => (await storeState<MidiBinding[]>(h.page, 'settings.midi.bindings')).map((b) => b.id))
    .toEqual(list.map((b) => b.id))
  await h.page.waitForTimeout(150)
}

const resetOutput = async (): Promise<void> => {
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:showMedia', null)
  await invoke(h.page, 'program:clearProps')
  await invoke(h.page, 'program:clearMessages')
  await invoke(h.page, 'program:blackout', false)
}

/** Something on the slide layer to clear. */
const showMessage = async (): Promise<void> => {
  await resetOutput()
  await invoke(h.page, 'program:show', { type: 'message', text: 'MIDI test' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')
}

const liveIndex = async (): Promise<number | null> => {
  const c = (await program()).content
  return c?.type === 'slide' ? c.slideIndex : null
}

const deck: ServiceItem = {
  id: makeId(),
  kind: 'presentation',
  name: 'MIDI Deck',
  color: '#8b9cf5',
  slides: [textSlide('First'), textSlide('Second'), textSlide('Third')],
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
}

const liveDeck = async (index: number): Promise<void> => {
  await resetOutput()
  await goTo(h.page, 'service')
  await store('setActiveItem', deck.id)
  await store('goLiveSlide', deck.id, index)
  await expect.poll(liveIndex, { timeout: 5000 }).toBe(index)
}

/* ------------------------------------------------------------ the page */

const openPage = async (): Promise<void> => {
  await store('setSettingsPage', 'midi')
  await expect(h.page.locator('select[title="Input"]')).toBeVisible()
}
/** The page has found the fake's two inputs (All inputs and one for each). */
const ready = (): Promise<void> => expect(h.page.locator('select[title="Input"] option')).toHaveCount(3)

const addMapping = () => h.page.getByRole('button', { name: 'Add mapping' })
const refresh = () => h.page.getByRole('button', { name: 'Refresh devices' })
const learn = (row: number) => h.page.locator('button[title="Learn a new control"], button[title="Stop listening"]').nth(row)
const actions = () => h.page.locator('select[title="Action"]')
const toast = (text: string | RegExp) => h.page.getByRole('status').filter({ hasText: text })

test.beforeAll(async () => {
  h = await launch({ fakeAudio: true })
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
  await invoke(h.page, 'library:saveItem', deck)
  await installFakeMidi()
  // A camera to put up and a track to play, for the two clears that have them (12 Oct).
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-midi-'))
  writeFileSync(join(dir, 'midi-track.wav'), silentWav(30))
  trackId = (await invoke<Array<{ id: string }>>(h.page, 'media:import', [join(dir, 'midi-track.wav')]))[0].id
  await invoke(h.page, 'settings:patch', {
    inputs: { video: [{ id: 'midi-input', name: 'MIDI camera', device: 'No such camera', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }], audio: [] }
  })
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test.beforeEach(async () => {
  await invoke(h.page, 'settings:patch', {
    midi: { inputId: '', deviceId: '', channel: 1, note: 60, velocity: 127, bindings: [] }
  })
  await boot()
})

/* -------------------------------------------------- an unplugged input */

test.describe('the input select', () => {
  test('a chosen input that was unplugged leaves the page and the pedals agreeing', async () => {
    await bind(binding(70, 'clearOutput'))
    await invoke(h.page, 'settings:patch', { midi: { inputId: 'pedal-1' } })
    await boot()
    await openPage()
    await ready()
    const input = h.page.locator('select[title="Input"]')
    await expect(input).toHaveValue('pedal-1')

    // While it is plugged in, the other input is not listened to.
    await showMessage()
    await press([0x90, 70, 100], 'pad-2')
    await h.page.waitForTimeout(400)
    expect((await program()).content, 'the input that was not chosen must be ignored').not.toBeNull()
    await press([0x90, 70, 100], 'pedal-1')
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()

    // The pedal is swapped for another that has a different id.
    await fake('unplug', 'pedal-1')
    await fake('plug', 'pedal-3', 'Replacement Pedal')
    await expect(input, 'the page shows All inputs for a chosen input that is gone').toHaveValue('')
    await expect(h.page.getByText('The chosen input is not connected; listening to all inputs')).toBeVisible()

    await showMessage()
    await press([0x90, 70, 100], 'pedal-3')
    await expect
      .poll(async () => (await program()).content, { timeout: 5000, message: 'the replacement pedal must work when the page says All inputs' })
      .toBeNull()
    await showMessage()
    await press([0x90, 70, 100], 'pad-2')
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()

    // The chosen one comes back and is the only one listened to again.
    await fake('plug', 'pedal-1', 'Fake Foot Pedal')
    await expect(input).toHaveValue('pedal-1')
    await expect(h.page.getByText('The chosen input is not connected')).toHaveCount(0)
    await showMessage()
    await press([0x90, 70, 100], 'pad-2')
    await h.page.waitForTimeout(400)
    expect((await program()).content).not.toBeNull()
    await press([0x90, 70, 100], 'pedal-1')
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })

  test('choosing an input and All inputs narrows and widens what is listened to', async () => {
    await bind(binding(70, 'clearOutput'))
    await openPage()
    await ready()
    const input = h.page.locator('select[title="Input"]')
    await expect(input.locator('option')).toHaveText(['All inputs', 'Fake Foot Pedal', 'Fake Pad Controller'])

    await input.selectOption({ label: 'Fake Foot Pedal' })
    await expect.poll(async () => (await settings()).midi.inputId).toBe('pedal-1')
    await showMessage()
    await press([0x90, 70, 100], 'pad-2')
    await h.page.waitForTimeout(400)
    expect((await program()).content, 'the pad is not the chosen input').not.toBeNull()
    await press([0x90, 70, 100], 'pedal-1')
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()

    await input.selectOption({ label: 'All inputs' })
    await expect.poll(async () => (await settings()).midi.inputId).toBe('')
    await showMessage()
    await press([0x90, 70, 100], 'pad-2')
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })

  test('with no inputs the page says so', async () => {
    await openPage()
    await ready()
    await fake('unplug', 'pedal-1')
    await fake('unplug', 'pad-2')
    await expect(h.page.getByText('No MIDI inputs connected')).toBeVisible()
    await expect(h.page.locator('select[title="Input"] option')).toHaveText(['All inputs'])
  })
})

/* ------------------------------------------------------ add and learn */

test.describe('Add mapping and Learn', () => {
  test('Add mapping saves nothing until a control is pressed', async () => {
    await openPage()
    await ready()
    await addMapping().click()
    await expect(learn(0)).toHaveText('Press a control…')
    await expect(actions()).toHaveCount(1)
    expect((await settings()).midi.bindings, 'a mapping with no control yet must not be saved').toEqual([])

    // The action can be chosen first; it is still not live.
    await actions().first().selectOption('clearOutput')
    await h.page.waitForTimeout(300)
    expect((await settings()).midi.bindings).toEqual([])

    expect(await press([0x93, 61, 90], 'pad-2'), 'the learn handler was not attached').toBeGreaterThan(0)
    await expect
      .poll(async () => (await settings()).midi.bindings.map(({ id: _id, ...rest }) => rest))
      .toEqual([{ kind: 'note', channel: 4, number: 61, action: 'clearOutput' }])
    await expect(learn(0)).toHaveText('Ch 4 · Note 61')
    await expect(learn(0)).toHaveAttribute('title', 'Learn a new control')

    // And it is live now.
    await showMessage()
    await press([0x93, 61, 90], 'pad-2')
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })

  test('stopping before a control is pressed takes the new mapping away, and Middle C does nothing', async () => {
    await liveDeck(0)
    await openPage()
    await ready()
    await addMapping().click()
    await expect(learn(0)).toHaveAttribute('title', 'Stop listening')
    await learn(0).click()
    await expect(actions(), 'a mapping that learned nothing must go').toHaveCount(0)
    await expect(h.page.getByText('No mappings yet')).toBeVisible()
    expect((await settings()).midi.bindings).toEqual([])

    await press([0x90, 60, 100])
    await h.page.waitForTimeout(600)
    expect(await liveIndex(), 'Middle C must not advance the slide').toBe(0)
  })

  test('leaving the page while a mapping waits drops it and lets the other mappings run again', async () => {
    await liveDeck(0)
    await openPage()
    await ready()
    await addMapping().click()
    await expect(learn(0)).toHaveText('Press a control…')
    await goTo(h.page, 'service')
    expect((await settings()).midi.bindings).toEqual([])
    await press([0x90, 60, 100])
    await h.page.waitForTimeout(600)
    expect(await liveIndex(), 'Middle C must not advance the slide').toBe(0)

    // Learning was released with the page, so a mapping works.
    await bind(binding(75, 'clearOutput'))
    await showMessage()
    await press([0x90, 75, 100])
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })

  test('Remove on a mapping waiting for a control drops it', async () => {
    await openPage()
    await ready()
    await addMapping().click()
    await expect(actions()).toHaveCount(1)
    await h.page.getByRole('button', { name: 'Remove' }).click()
    await expect(actions()).toHaveCount(0)
    expect((await settings()).midi.bindings).toEqual([])
    // Listening stopped with it: a press is not taught to anything.
    await press([0x90, 62, 100])
    await h.page.waitForTimeout(300)
    expect((await settings()).midi.bindings).toEqual([])
  })

  test('Add mapping while one waits does not add a second', async () => {
    await openPage()
    await ready()
    await addMapping().click()
    await addMapping().click()
    await expect(actions()).toHaveCount(1)
  })

  test('a row is learned again, and a second click on Learn stops listening', async () => {
    const row = binding(70, 'prevSlide')
    await bind(row)
    await openPage()
    await ready()
    await expect(learn(0)).toHaveText('Ch any · Note 70')

    await learn(0).click()
    await expect(learn(0)).toHaveText('Press a control…')
    await learn(0).click()
    await expect(learn(0)).toHaveText('Ch any · Note 70')
    expect((await settings()).midi.bindings.map((b) => b.number), 'stopping must change nothing').toEqual([70])

    await learn(0).click()
    expect(await press([0xb1, 21, 64], 'pad-2')).toBeGreaterThan(0)
    await expect
      .poll(async () => (await settings()).midi.bindings)
      .toEqual([{ ...row, kind: 'cc', channel: 2, number: 21 }])
    await expect(learn(0)).toHaveText('Ch 2 · CC 21')
  })

  test('the other mappings are held while one is learned', async () => {
    const clear = binding(70, 'clearOutput')
    const back = binding(80, 'prevSlide')
    await bind(clear, back)
    await showMessage()
    await openPage()
    await ready()

    await learn(1).click()
    await press([0x90, 70, 100])
    await expect.poll(async () => (await settings()).midi.bindings.find((b) => b.id === back.id)?.number).toBe(70)
    expect((await program()).content, 'Clear output ran while its pad was being taught to another mapping').not.toBeNull()

    // Learning is over, so the pad does what it was bound to.
    await press([0x90, 70, 100])
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })

  test('a pedal plugged in after Learn is pressed is heard', async () => {
    await openPage()
    await ready()
    await addMapping().click()
    await expect(learn(0)).toHaveText('Press a control…')
    await fake('plug', 'pedal-4', 'Late Pedal')
    // Pressed until the page has attached to the new port, which it does as it renders.
    await expect
      .poll(
        async () => {
          await press([0x95, 52, 100], 'pedal-4')
          return learn(0).textContent()
        },
        { timeout: 5000, message: 'the new pedal was never listened to' }
      )
      .toBe('Ch 6 · Note 52')
    expect((await settings()).midi.bindings.map((b) => b.number)).toEqual([52])
  })

  test('a mapping is not offered until MIDI is open, and a refused or missing MIDI says so', async () => {
    await bind(binding(70, 'clearOutput'))
    await openPage()
    await ready()
    await expect(addMapping()).toBeEnabled()

    // Reading devices again: nothing to learn from yet.
    await fake('delay', 1500)
    await refresh().click()
    await expect(addMapping()).toBeDisabled()
    await expect(learn(0)).toBeDisabled()
    await expect(addMapping()).toBeEnabled({ timeout: 6000 })
    await expect(learn(0)).toBeEnabled()
    await fake('delay', 0)

    // Refused.
    await fake('refuse', true)
    await refresh().click()
    await expect(h.page.getByText('MIDI access was refused. Permission denied')).toBeVisible()
    await expect(addMapping()).toBeDisabled()
    await expect(learn(0)).toBeDisabled()
    const asked = await fake<number>('requests')
    await fake('refuse', false)
    await h.page.getByRole('button', { name: 'Retry' }).click()
    await ready()
    await expect(h.page.getByText('MIDI access was refused')).toHaveCount(0)
    await expect(addMapping()).toBeEnabled()
    expect(await fake<number>('requests'), 'Retry must ask again').toBeGreaterThan(asked)

    // Not in this window at all.
    await fake('supported', false)
    await refresh().click()
    await expect(h.page.getByText('MIDI is not available on this computer')).toBeVisible()
    await expect(h.page.getByText('No MIDI inputs connected')).toBeVisible()
    await expect(h.page.getByText('No MIDI outputs connected')).toBeVisible()
    await expect(addMapping()).toBeDisabled()
    await fake('supported', true)
    await refresh().click()
    await ready()
    await expect(h.page.getByText('MIDI is not available on this computer')).toHaveCount(0)
  })

  test('Refresh devices reads the devices again', async () => {
    await openPage()
    await ready()
    // Plugged in without a word to the page, as a driver that does not report would.
    await fake('plug', 'pad-5', 'Late Pad', 'input', true)
    await expect(h.page.locator('select[title="Input"] option')).toHaveCount(3)
    const asked = await fake<number>('requests')
    await refresh().click()
    await expect(h.page.locator('select[title="Input"] option')).toHaveCount(4)
    await expect(h.page.locator('select[title="Input"]').getByRole('option', { name: 'Late Pad' })).toHaveCount(1)
    expect(await fake<number>('requests')).toBeGreaterThan(asked)
  })
})

/* ------------------------------------------------------------ actions */

test.describe('the Action select', () => {
  test('offers the 15 actions and each one is saved on its row', async () => {
    const row = binding(70, 'nextSlide', { channel: 3 })
    await bind(row)
    await openPage()
    await ready()
    const select = actions().first()
    const labels = [
      'Next slide',
      'Previous slide',
      'Clear output',
      'Clear slide layer',
      'Clear media layer',
      'Clear props',
      'Clear messages',
      'Clear video input',
      'Clear audio',
      'Blackout on / off',
      'Start timer',
      'Pause timer',
      'Reset timer',
      'Stage go next',
      'Start / stop transcription'
    ]
    const values: MidiAction[] = [
      'nextSlide',
      'prevSlide',
      'clearOutput',
      'clearSlideLayer',
      'clearMediaLayer',
      'clearPropsLayer',
      'clearMessagesLayer',
      'clearVideoInputLayer',
      'clearAudioLayer',
      'blackout',
      'timerStart',
      'timerPause',
      'timerReset',
      'stageGoNext',
      'toggleTranscription'
    ]
    await expect(select.locator('option')).toHaveText(labels)
    for (const [i, value] of values.entries()) {
      await select.selectOption({ label: labels[i] })
      await expect.poll(async () => (await settings()).midi.bindings[0]?.action).toBe(value)
    }
    expect((await settings()).midi.bindings, 'the control it listens to is kept').toEqual([{ ...row, action: 'toggleTranscription' }])
  })
})

/* -------------------------------------------- the output and test note */

test.describe('the test note', () => {
  test('goes to the chosen output on the channel, note and velocity typed in', async () => {
    await openPage()
    await ready()
    const device = h.page.locator('select[title="Output device"]')
    await expect(device.locator('option')).toHaveText(['Fake MIDI Out', 'Second MIDI Out'])
    await device.selectOption({ label: 'Second MIDI Out' })
    await expect.poll(async () => (await settings()).midi.deviceId).toBe('out-2')

    const field = async (label: RegExp, value: string): Promise<void> => {
      const input = h.page.getByTitle(label)
      await input.fill(value)
      await input.press('Enter')
    }
    await expect(h.page.getByText('Middle C')).toBeVisible()
    await field(/^Channel \(1–16\)/, '5')
    await field(/^Note \(0–127\)/, '64')
    await field(/^Velocity \(0–127\)/, '99')
    await expect
      .poll(async () => {
        const m = (await settings()).midi
        return [m.channel, m.note, m.velocity]
      })
      .toEqual([5, 64, 99])
    await expect(h.page.getByText('Middle C'), 'the Middle C hint is for note 60 only').toHaveCount(0)

    const before = (await fake<Array<[string, number[]]>>('sent')).length
    await h.page.getByRole('button', { name: 'Send test note' }).click()
    await expect(toast('Sent note 64 on channel 5.')).toBeVisible()
    await expect
      .poll(async () => (await fake<Array<[string, number[]]>>('sent')).slice(before), { timeout: 3000 })
      .toEqual([
        ['out-2', [0x94, 64, 99]],
        ['out-2', [0x84, 64, 0]]
      ])
  })

  test('a number out of range is brought back to the range', async () => {
    await openPage()
    await ready()
    const field = async (label: RegExp, value: string): Promise<void> => {
      const input = h.page.getByTitle(label)
      await input.fill(value)
      await input.press('Enter')
    }
    await field(/^Channel \(1–16\)/, '99')
    await field(/^Note \(0–127\)/, '500')
    await field(/^Velocity \(0–127\)/, '-4')
    await expect
      .poll(async () => {
        const m = (await settings()).midi
        return [m.channel, m.note, m.velocity]
      })
      .toEqual([16, 127, 0])
  })

  test('with no output the button says so', async () => {
    await openPage()
    await ready()
    await fake('unplug', 'out-1')
    await fake('unplug', 'out-2')
    await expect(h.page.getByText('No MIDI outputs connected')).toBeVisible()
    await expect(h.page.locator('select[title="Output device"]')).toHaveCount(0)
    await h.page.getByRole('button', { name: 'Send test note' }).click()
    await expect(toast('No MIDI output connected; connect one, then refresh devices.')).toBeVisible()

    await fake('plug', 'out-1', 'Fake MIDI Out', 'output')
    await expect(h.page.locator('select[title="Output device"]')).toBeVisible()
  })
})

/* ------------------------------------------------ the 15 actions, live */

interface Case {
  action: MidiAction
  /** Puts the app where the action has something to do. */
  setup: () => Promise<void>
  /** What the action changes. */
  read: () => Promise<string>
  before: string
  /** null: anything but `before`. */
  after: string | null
  cleanup?: () => Promise<void>
}

const layers = async (): Promise<string> => {
  const p = await program()
  return `${p.content?.type ?? 'none'} media:${p.media ? 1 : 0} props:${p.props?.length ?? 0} messages:${p.messages?.length ?? 0}`
}
/** Slide, background, prop and message all up at once. */
const layered = async (): Promise<void> => {
  await showMessage()
  await invoke(h.page, 'program:showMedia', { type: 'solid', value: '#123456' })
  await invoke(h.page, 'program:showProp', 'prop-corner-text')
  await invoke(h.page, 'program:showMessage', 'msg-announcement')
  await expect.poll(layers, { timeout: 5000 }).toBe('message media:1 props:1 messages:1')
}
const countdown = async (): Promise<void> => {
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 600 })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:pause')
}
const running = async (): Promise<string> => String((await timer()).running)

const CASES: Case[] = [
  {
    action: 'nextSlide',
    setup: () => liveDeck(0),
    read: async () => String(await liveIndex()),
    before: '0',
    after: '1'
  },
  {
    action: 'prevSlide',
    setup: () => liveDeck(1),
    read: async () => String(await liveIndex()),
    before: '1',
    after: '0'
  },
  { action: 'clearOutput', setup: layered, read: layers, before: 'message media:1 props:1 messages:1', after: 'none media:0 props:0 messages:0' },
  { action: 'clearSlideLayer', setup: layered, read: layers, before: 'message media:1 props:1 messages:1', after: 'none media:1 props:1 messages:1' },
  { action: 'clearMediaLayer', setup: layered, read: layers, before: 'message media:1 props:1 messages:1', after: 'message media:0 props:1 messages:1' },
  { action: 'clearPropsLayer', setup: layered, read: layers, before: 'message media:1 props:1 messages:1', after: 'message media:1 props:0 messages:1' },
  { action: 'clearMessagesLayer', setup: layered, read: layers, before: 'message media:1 props:1 messages:1', after: 'message media:1 props:1 messages:0' },
  {
    action: 'clearVideoInputLayer',
    setup: async () => {
      await invoke(h.page, 'program:showVideoInput', 'midi-input')
    },
    read: async () => String(Boolean((await program()).videoInput)),
    before: 'true',
    after: 'false'
  },
  {
    action: 'clearAudioLayer',
    setup: async () => {
      await invoke(h.page, 'program:playAudio', trackId)
    },
    read: async () => String(Boolean((await program()).audio)),
    before: 'true',
    after: 'false'
  },
  {
    action: 'blackout',
    setup: async () => {
      await invoke(h.page, 'program:blackout', false)
    },
    read: async () => String((await program()).blackout),
    before: 'false',
    after: 'true',
    cleanup: async () => {
      await invoke(h.page, 'program:blackout', false)
    }
  },
  {
    action: 'timerStart',
    setup: countdown,
    read: running,
    before: 'false',
    after: 'true',
    cleanup: async () => {
      await invoke(h.page, 'timer:pause')
    }
  },
  {
    action: 'timerPause',
    setup: async () => {
      await countdown()
      await invoke(h.page, 'timer:start')
      await expect.poll(running, { timeout: 5000 }).toBe('true')
    },
    read: running,
    before: 'true',
    after: 'false'
  },
  {
    action: 'timerReset',
    setup: async () => {
      await countdown()
      await invoke(h.page, 'timer:start')
      await expect.poll(async () => (await timer()).remaining, { timeout: 8000 }).toBeLessThan(600)
      await invoke(h.page, 'timer:pause')
    },
    read: async () => {
      const t = await timer()
      return `${t.running} ${t.remaining >= 600 ? 'full' : 'spent'}`
    },
    before: 'false spent',
    after: 'false full'
  },
  {
    action: 'stageGoNext',
    setup: async () => {
      const snap = await invoke<{ schedules: Array<{ sessions: Array<{ id: string }> }> }>(h.page, 'library:snapshot')
      await invoke(h.page, 'timer:startSession', snap.schedules[0].sessions[0].id)
      await expect.poll(async () => (await timer()).currentSessionId, { timeout: 5000 }).not.toBeNull()
    },
    read: async () => String((await timer()).currentSessionId),
    before: '',
    after: null,
    cleanup: async () => {
      await invoke(h.page, 'timer:pause')
    }
  },
  {
    action: 'toggleTranscription',
    setup: async () => {
      await invoke(h.page, 'transcribe:stop').catch(() => undefined)
      await expect.poll(async () => (await storeState<{ state: string }>(h.page, 'transcription')).state, { timeout: 8000 }).toBe('idle')
    },
    read: async () => (await storeState<{ state: string }>(h.page, 'transcription')).state,
    before: 'idle',
    after: null,
    cleanup: async () => {
      await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    }
  }
]

test.describe('each action, pressed on the pedal', () => {
  for (const [i, c] of CASES.entries()) {
    test(`${c.action}`, async () => {
      await c.setup()
      await bind(binding(30 + i, c.action))
      const before = await c.read()
      if (c.before) expect(before, 'the app was not set up for this action').toBe(c.before)
      try {
        expect(await press([0x90, 30 + i, 100]), 'nothing was listening on the pedal').toBeGreaterThan(0)
        if (c.after === null) await expect.poll(c.read, { timeout: 8000 }).not.toBe(before)
        else await expect.poll(c.read, { timeout: 8000 }).toBe(c.after)
      } finally {
        await c.cleanup?.()
      }
    })
  }

  test('a controller at zero is a release', async () => {
    await bind(binding(20, 'clearOutput', { kind: 'cc' }))
    await showMessage()
    await press([0xb0, 20, 0])
    await h.page.waitForTimeout(500)
    expect((await program()).content, 'a controller at zero must not run the action').not.toBeNull()
    await press([0xb0, 20, 64])
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })

  test('a mapping on one channel ignores the same note on another', async () => {
    await bind(binding(44, 'clearOutput', { channel: 3 }))
    await showMessage()
    await press([0x90, 44, 100]) // channel 1
    await h.page.waitForTimeout(500)
    expect((await program()).content, 'channel 3 only').not.toBeNull()
    await press([0x92, 44, 100]) // channel 3
    await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
  })
})
