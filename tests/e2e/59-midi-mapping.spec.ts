/**
 * A MIDI controller drives the service.
 *
 * Settings › MIDI has always claimed it mapped MIDI to AutoSermon's actions,
 * and nothing did: inputs were never opened and there was no mapping to
 * consult. These tests stand up a fake controller in the renderer, learn a
 * binding from it the way an operator would — by pressing the pad — and then
 * prove that pressing it again actually changes the live output.
 *
 * The fake is installed before the page loads and hands out fresh port objects
 * per `requestMIDIAccess()` call, exactly as Chromium does, because the app
 * opens MIDI twice: once for the always-on listener and once for the settings
 * page.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { ProgramState, Settings } from '../../src/shared/types'

let h: Harness

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/** Installs a fake MIDI interface, then reloads so the app boots onto it. */
async function installFakeMidi(): Promise<void> {
  await h.page.addInitScript(() => {
    type Handler = ((e: { data: Uint8Array }) => void) | null
    interface FakeInput {
      id: string
      name: string
      onmidimessage: Handler
    }
    // Every input object handed out, across every access request. A real
    // controller reaches all of them at once, and so must this.
    const ports: FakeInput[] = []
    const sent: number[][] = []

    const makeAccess = (): unknown => {
      const inputs = new Map<string, FakeInput>()
      for (const [id, name] of [
        ['pedal-1', 'Fake Foot Pedal'],
        ['pad-2', 'Fake Pad Controller']
      ]) {
        const port: FakeInput = { id, name, onmidimessage: null }
        ports.push(port)
        inputs.set(id, port)
      }
      const outputs = new Map<string, unknown>([
        ['out-1', { id: 'out-1', name: 'Fake MIDI Out', send: (d: number[]) => sent.push(d) }]
      ])
      return { inputs, outputs, onstatechange: null }
    }

    Object.defineProperty(Navigator.prototype, 'requestMIDIAccess', {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(makeAccess())
    })

    Object.defineProperty(window, '__FAKE_MIDI__', {
      configurable: true,
      value: {
        /** Fires one message at every handler currently attached. */
        send(bytes: number[], from = 'pedal-1'): number {
          let hit = 0
          for (const port of ports) {
            if (port.id !== from || !port.onmidimessage) continue
            port.onmidimessage({ data: Uint8Array.from(bytes) })
            hit += 1
          }
          return hit
        },
        /** How many handlers are listening — 0 means nothing opened a port. */
        listening: (from = 'pedal-1'): number =>
          ports.filter((p) => p.id === from && p.onmidimessage).length,
        sent: (): number[][] => sent
      }
    })
  })
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await h.page.waitForTimeout(600)
}

/** Presses a control on the fake pedal. Returns how many handlers heard it. */
const press = (bytes: number[], from = 'pedal-1'): Promise<number> =>
  h.page.evaluate(
    ([b, f]) =>
      (window as unknown as { __FAKE_MIDI__: { send: (x: number[], y?: string) => number } }).__FAKE_MIDI__.send(
        b as number[],
        f as string
      ),
    [bytes, from] as const
  )

/** Opens Settings › MIDI. */
async function openMidiPage(): Promise<void> {
  await h.page.evaluate(() => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setSettingsPage: (p: string) => void } }
    }).__STORE__
    store.getState().setSettingsPage('midi')
  })
  await h.page.waitForTimeout(300)
}

const mappingRows = () => h.page.locator('[class*="row"]').filter({ hasText: 'Remove' })

test.beforeAll(async () => {
  h = await launch()
  await installFakeMidi()
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('the app opens MIDI inputs on its own, before any settings page is visited', async () => {
  // The listener is mounted in the shell, not in the settings screen: a
  // controller has to work while the operator is looking at the service.
  await expect
    .poll(() => h.page.evaluate(() => (window as unknown as { __FAKE_MIDI__: { listening: () => number } }).__FAKE_MIDI__.listening()), {
      timeout: 5000
    })
    .toBeGreaterThan(0)
})

test('a mapping is learned by pressing the control, and it persists', async () => {
  await openMidiPage()
  await h.page.locator('button:has-text("Add mapping")').click()
  await h.page.waitForTimeout(300)

  const button = mappingRows().first().locator('button', { hasText: /Press a control|Ch /i }).first()
  expect(await button.textContent(), 'adding a mapping must start listening straight away').toContain('Press a control')

  // Note 42, channel 5, velocity 100.
  expect(await press([0x94, 42, 100]), 'the learn handler was not attached').toBeGreaterThan(0)
  await h.page.waitForTimeout(400)

  const saved = (await settings()).midi.bindings
  expect(saved.length, 'the mapping was not saved').toBe(1)
  expect(saved[0].kind).toBe('note')
  expect(saved[0].channel, 'learning must capture the channel it heard').toBe(5)
  expect(saved[0].number).toBe(42)

  await expect(button, 'the row must show what it learned').toContainText('Ch 5')
  await expect(button).toContainText('Note 42')
})

test('the learned control runs the action on the live output', async () => {
  // Point it at something with a visible, checkable effect.
  const bindings = (await settings()).midi.bindings.map((b) => ({ ...b, action: 'clearOutput' as const }))
  await invoke(h.page, 'settings:patch', { midi: { bindings } })
  await h.page.waitForTimeout(400)

  await invoke(h.page, 'program:show', { type: 'message', text: '59 live' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')

  await press([0x94, 42, 100])
  await expect
    .poll(async () => (await program()).content, { timeout: 5000 })
    .toBeNull()
})

test('a release does not fire the action', async () => {
  await invoke(h.page, 'program:show', { type: 'message', text: '59 still live' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')

  // Note-off, and the note-on-with-zero-velocity that many controllers send
  // instead. Acting on either would fire every cue twice per press.
  await press([0x84, 42, 0])
  await press([0x94, 42, 0])
  await h.page.waitForTimeout(500)
  expect((await program()).content, 'a release must not run the action').not.toBeNull()

  await invoke(h.page, 'program:clear')
})

test('a different note on the same channel does nothing', async () => {
  await invoke(h.page, 'program:show', { type: 'message', text: '59 unrelated' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')

  await press([0x94, 43, 100])
  await h.page.waitForTimeout(500)
  expect((await program()).content, 'an unmapped note must be ignored').not.toBeNull()

  await invoke(h.page, 'program:clear')
})

test('a controller message can be mapped too, and channel 0 means any channel', async () => {
  await invoke(h.page, 'settings:patch', {
    midi: {
      bindings: [{ id: 'cc-any', kind: 'cc', channel: 0, number: 20, action: 'clearOutput' }]
    }
  })
  await h.page.waitForTimeout(400)

  await invoke(h.page, 'program:show', { type: 'message', text: '59 cc' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')

  // Channel 11, which the binding never named.
  await press([0xba, 20, 127])
  await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
})

test('a note is ignored by a binding that wants a controller', async () => {
  await invoke(h.page, 'program:show', { type: 'message', text: '59 kind' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')

  await press([0x90, 20, 127])
  await h.page.waitForTimeout(500)
  expect((await program()).content, 'a note must not trigger a CC binding').not.toBeNull()

  await invoke(h.page, 'program:clear')
})

test('picking one input stops the others being listened to', async () => {
  await invoke(h.page, 'settings:patch', {
    midi: {
      inputId: 'pad-2',
      bindings: [{ id: 'only-pad', kind: 'note', channel: 0, number: 50, action: 'clearOutput' }]
    }
  })
  // The listener re-reads the chosen input when a device change is reported;
  // reloading is the honest way to prove the choice is applied from settings.
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await h.page.waitForTimeout(800)

  await invoke(h.page, 'program:show', { type: 'message', text: '59 input choice' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')

  await press([0x90, 50, 100], 'pedal-1')
  await h.page.waitForTimeout(500)
  expect((await program()).content, 'the unselected input must be ignored').not.toBeNull()

  await press([0x90, 50, 100], 'pad-2')
  await expect.poll(async () => (await program()).content, { timeout: 5000 }).toBeNull()
})

test('removing a mapping removes it everywhere', async () => {
  await invoke(h.page, 'settings:patch', { midi: { inputId: '' } })
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await h.page.waitForTimeout(600)
  await openMidiPage()

  const before = await mappingRows().count()
  expect(before, 'no mapping rows were rendered to remove').toBeGreaterThan(0)
  await mappingRows().first().locator('button:has-text("Remove")').click()
  await h.page.waitForTimeout(400)

  expect((await settings()).midi.bindings.length).toBe(before - 1)

  // And with nothing mapped, the control is inert.
  await invoke(h.page, 'settings:patch', { midi: { bindings: [] } })
  await h.page.waitForTimeout(300)
  await invoke(h.page, 'program:show', { type: 'message', text: '59 unmapped' })
  await expect.poll(async () => (await program()).content?.type, { timeout: 5000 }).toBe('message')
  await press([0x90, 50, 100])
  await h.page.waitForTimeout(500)
  expect((await program()).content, 'an unmapped controller must do nothing').not.toBeNull()
  await invoke(h.page, 'program:clear')

})

test('the store is what the mapping drives, not a settings-only value', async () => {
  // Prove one non-clear action too, so this is not just testing clearLive.
  await invoke(h.page, 'settings:patch', {
    midi: { bindings: [{ id: 'bo', kind: 'note', channel: 0, number: 60, action: 'blackout' }] }
  })
  await h.page.waitForTimeout(400)

  const was = await storeState<boolean>(h.page, 'program.blackout')
  await press([0x90, 60, 100])
  await expect.poll(async () => (await program()).blackout, { timeout: 5000 }).toBe(!was)

  await press([0x90, 60, 100])
  await expect.poll(async () => (await program()).blackout, { timeout: 5000 }).toBe(was)
})

test('the test note goes out on the device, channel, note and velocity the settings name', async () => {
  await invoke(h.page, 'settings:patch', { midi: { deviceId: 'out-1', channel: 3, note: 64, velocity: 100 } })
  await openMidiPage()
  const sent = (): Promise<number[][]> =>
    h.page.evaluate(() => (window as unknown as { __FAKE_MIDI__: { sent: () => number[][] } }).__FAKE_MIDI__.sent())
  const before = (await sent()).length
  await h.page.getByRole('button', { name: 'Send test note' }).click()
  // Note on, channel 3 (status 0x92), then note off 400 ms later.
  await expect.poll(async () => (await sent()).slice(before), { timeout: 3000 }).toEqual([
    [0x92, 64, 100],
    [0x82, 64, 0]
  ])
})

test('bindings survive a restart', async () => {
  await invoke(h.page, 'settings:patch', {
    midi: { inputId: 'pad-2', bindings: [{ id: 'survivor', kind: 'cc', channel: 7, number: 33, action: 'blackout' }] }
  })
  const before = (await settings()).midi
  expect(before.bindings.length, 'nothing was mapped, so a restart proves nothing').toBeGreaterThan(0)

  // A real restart, not a reload: the mapping has to come back off disk.
  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })

  const after = await settings()
  expect(after.midi.bindings, 'the mapping did not survive a restart').toEqual(before.bindings)
  expect(after.midi.inputId, 'the chosen input did not survive a restart').toBe(before.inputId)
})
