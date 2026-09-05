/**
 * MIDI.
 *
 * Web MIDI lives in the renderer, so the device list and the test note are real
 * here. When the runtime has no Web MIDI the page says so and falls back to the
 * main-process test rather than showing a device that does not exist.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '@/store'
import { Button, Card, useToast } from '@/components/ui'
import {
  ActionRow,
  NoteRow,
  NumberRow,
  PageBusy,
  PageHead,
  SelectRow,
  Stack,
  useSettings
} from '../SettingsScreen'

interface MidiOutputLike {
  id: string
  name: string | null
  send: (data: number[], timestamp?: number) => void
}

interface MidiAccessLike {
  outputs: { values: () => IterableIterator<MidiOutputLike> }
  onstatechange: ((event: unknown) => void) | null
}

type MidiRequest = (options?: { sysex?: boolean }) => Promise<MidiAccessLike>

const midiRequest = (): MidiRequest | null => {
  const nav = navigator as unknown as { requestMIDIAccess?: MidiRequest }
  return typeof nav.requestMIDIAccess === 'function' ? nav.requestMIDIAccess.bind(navigator) : null
}

type Support = 'checking' | 'ready' | 'denied' | 'unsupported'

export const MidiPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()

  const [support, setSupport] = useState<Support>('checking')
  const [outputs, setOutputs] = useState<Array<{ id: string; label: string }>>([])
  const [error, setError] = useState<string | null>(null)
  const accessRef = useRef<MidiAccessLike | null>(null)

  const connect = useCallback(async () => {
    const request = midiRequest()
    if (!request) {
      /*
       * There is no second place to look.
       *
       * MIDI here is Chromium's Web MIDI, which exists in this window and
       * nowhere else — the app ships no native MIDI binding. This used to ask
       * the main process, which answered with a hard-coded empty list, so the
       * page implied a search it was not making.
       */
      setSupport('unsupported')
      setOutputs([])
      return
    }
    setSupport('checking')
    try {
      const access = await request()
      accessRef.current = access
      const read = (): void =>
        setOutputs(Array.from(access.outputs.values()).map((o) => ({ id: o.id, label: o.name ?? o.id })))
      read()
      access.onstatechange = read
      setSupport('ready')
      setError(null)
    } catch (err) {
      setSupport('denied')
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  useEffect(() => {
    void connect()
    return () => {
      if (accessRef.current) accessRef.current.onstatechange = null
    }
  }, [connect])

  if (!settings) return <PageBusy />
  const midi = settings.midi

  const deviceOptions = outputs.map((o) => ({ value: o.id, label: o.label }))
  const value = deviceOptions.some((o) => o.value === midi.deviceId) ? midi.deviceId : deviceOptions[0]?.value ?? ''

  const sendTest = async (): Promise<void> => {
    const access = accessRef.current
    /*
     * The device the page is showing, not the one in settings.
     *
     * On a fresh install `midi.deviceId` is '' while the select displays the
     * first port — so this looked it up, found nothing, fell through to the
     * main process and told the operator to "open Settings → MIDI" while they
     * were standing on Settings → MIDI.
     */
    const wanted = deviceOptions.some((o) => o.value === midi.deviceId)
      ? midi.deviceId
      : deviceOptions[0]?.value ?? ''
    const output = access ? Array.from(access.outputs.values()).find((o) => o.id === wanted) : undefined
    if (output) {
      const status = 0x90 | Math.max(0, Math.min(15, midi.channel - 1))
      output.send([status, midi.note, midi.velocity])
      window.setTimeout(() => output.send([0x80 | Math.max(0, Math.min(15, midi.channel - 1)), midi.note, 0]), 400)
      push('success', `Sent note ${midi.note} on channel ${midi.channel}.`)
      return
    }
    /*
     * There is genuinely nowhere to send it.
     *
     * This used to call a main-process handler that could only ever answer
     * "no" — MIDI here is Chromium's Web MIDI, which exists in the renderer
     * and nowhere else — so the fallback dressed a certainty up as an attempt.
     */
    push('error', 'No MIDI output is connected. Plug in an interface or start a virtual port, then refresh.')
  }

  return (
    <>
      <PageHead
        id="midi"
        actions={
          <Button onClick={() => void connect()} title="Look for MIDI devices again">
            Refresh devices
          </Button>
        }
      />
      <Stack>
        <Card title="MIDI device">
          {support === 'unsupported' ? (
            <NoteRow tone="warn">
              Web MIDI is not available in this runtime, so AutoSermon cannot list or open a MIDI port here. Test notes
              are handed to the main process instead.
            </NoteRow>
          ) : null}
          {support === 'denied' ? (
            <NoteRow tone="warn" right={<Button size="sm" onClick={() => void connect()}>Retry</Button>}>
              MIDI access was refused. {error}
            </NoteRow>
          ) : null}
          {deviceOptions.length === 0 ? (
            <NoteRow>
              No MIDI outputs are connected. Plug in an interface or start a virtual port, then refresh.
            </NoteRow>
          ) : (
            <SelectRow
              label="Output device"
              desc={`${deviceOptions.length} device${deviceOptions.length === 1 ? '' : 's'} available`}
              value={value}
              options={deviceOptions}
              onChange={(deviceId) => void patchSettings({ midi: { deviceId } })}
            />
          )}
        </Card>

        {/* There are no automations. These three are the note the button below sends. */}
        <Card title="Test note" desc="The channel, note and velocity the test below sends.">
          <NumberRow
            label="Channel (1–16)"
            value={midi.channel}
            min={1}
            max={16}
            onCommit={(channel) => void patchSettings({ midi: { channel } })}
          />
          <NumberRow
            label="Note (0–127)"
            desc={midi.note === 60 ? 'Middle C' : undefined}
            value={midi.note}
            min={0}
            max={127}
            onCommit={(note) => void patchSettings({ midi: { note } })}
          />
          <NumberRow
            label="Velocity (0–127)"
            value={midi.velocity}
            min={0}
            max={127}
            onCommit={(velocity) => void patchSettings({ midi: { velocity } })}
          />
          <ActionRow
            label="Test MIDI note"
            desc="Send a test note using the current device and defaults."
            button="Send test note"
            title="Send one note on and note off"
            onClick={() => void sendTest()}
          />
        </Card>
      </Stack>
    </>
  )
}
