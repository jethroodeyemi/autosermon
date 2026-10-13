/**
 * MIDI in: a note or a controller does what a key does.
 *
 * Settings › MIDI has always said it maps MIDI to AutoSermon's actions, and
 * nothing did — `requestMIDIAccess()` was called for its outputs alone, inputs
 * were never opened, and there was no mapping to consult. A lighting desk, a
 * foot pedal or a stage remote can now advance a slide, clear the output or
 * start the countdown, and it goes through the same store actions the keyboard
 * uses, so a MIDI advance and a Space advance cannot drift apart.
 *
 * It lives beside useHotkeys for exactly that reason: same shape, same
 * dispatch, one place to add an action to both.
 */
import { useEffect, useRef, useState } from 'react'
import type { MidiAction, MidiBinding } from '@shared/types'
import { useStore } from '@/store'

type MidiAccessLike = {
  inputs: Map<string, MIDIInputLike>
  onstatechange: ((event: unknown) => void) | null
}
type MIDIInputLike = {
  id: string
  name?: string | null
  onmidimessage: ((event: { data: Uint8Array }) => void) | null
}

const request = (): (() => Promise<MidiAccessLike>) | null => {
  const nav = navigator as unknown as { requestMIDIAccess?: () => Promise<MidiAccessLike> }
  return typeof nav.requestMIDIAccess === 'function' ? () => nav.requestMIDIAccess!() : null
}

/**
 * A message this binding answers to.
 *
 * Channel 0 means "any", because a church with one controller should not have
 * to know which channel it transmits on to make a pedal work.
 */
const matches = (binding: MidiBinding, kind: 'note' | 'cc', channel: number, number: number): boolean =>
  binding.kind === kind &&
  binding.number === number &&
  (binding.channel === 0 || binding.channel === channel)

/** Runs one action through the same paths the operator's own controls use. */
const run = (action: MidiAction): void => {
  const s = useStore.getState()
  switch (action) {
    case 'nextSlide':
      void s.nextSlide()
      return
    case 'prevSlide':
      void s.prevSlide()
      return
    case 'clearOutput':
      void s.clearLive()
      return
    case 'clearSlideLayer':
      void s.clearSlide()
      return
    case 'clearMediaLayer':
      void s.clearMedia()
      return
    case 'clearPropsLayer':
      void s.clearProps()
      return
    case 'clearMessagesLayer':
      void s.clearMessages()
      return
    case 'clearVideoInputLayer':
      void s.clearVideoInput()
      return
    case 'clearAudioLayer':
      void s.clearAudio()
      return
    case 'blackout':
      void window.autosermon['program:blackout'](!s.program.blackout)
      return
    case 'timerStart':
      void window.autosermon['timer:start']()
      return
    case 'timerPause':
      void window.autosermon['timer:pause']()
      return
    case 'timerReset':
      void window.autosermon['timer:reset']()
      return
    case 'stageGoNext':
      void window.autosermon['timer:next']()
      return
    case 'toggleTranscription':
      void s.toggleTranscription()
  }
}

let learning = false

/**
 * Hold the bindings while Settings > MIDI is learning one.
 *
 * Without it, pressing a pad to teach it a new action would also run whatever
 * that pad was bound to before — clearing the output in the middle of setup.
 */
export const setMidiLearning = (on: boolean): void => {
  learning = on
}

export function useMidi(): void {
  const bindings = useStore((st) => st.settings?.midi.bindings)
  const inputId = useStore((st) => st.settings?.midi.inputId ?? '')

  /*
   * The handler reads the latest bindings through a ref rather than being
   * rebuilt with them: re-attaching on every settings change would drop a
   * message that arrived mid-edit, and a dropped cue during a service is the
   * thing this feature exists to avoid.
   */
  const live = useRef<MidiBinding[]>([])
  live.current = bindings ?? []

  const accessRef = useRef<MidiAccessLike | null>(null)
  /*
   * Bumped when access opens and when a device is plugged or unplugged, so
   * the attach below runs again against the ports that exist now.
   */
  const [ports, setPorts] = useState(0)

  useEffect(() => {
    const open = request()
    if (!open) return

    let stopped = false
    void open()
      .then((granted) => {
        if (stopped) return
        accessRef.current = granted
        granted.onstatechange = () => setPorts((n) => n + 1)
        setPorts((n) => n + 1)
      })
      .catch(() => {
        // No MIDI permission, or no MIDI on this machine. Settings > MIDI says
        // so; there is nothing to report from here.
      })

    return () => {
      stopped = true
      const access = accessRef.current
      if (!access) return
      access.onstatechange = null
      for (const input of access.inputs.values()) input.onmidimessage = null
    }
  }, [])

  /*
   * Attach separately from opening, because the chosen input arrives late.
   *
   * Settings load after the first render, so a listener attached once at mount
   * would have been listening to every input on a machine where the operator
   * had picked one, until the next time a device was plugged in.
   */
  useEffect(() => {
    const access = accessRef.current
    if (!access) return

    const onMessage = (event: { data: Uint8Array }): void => {
      if (learning) return
      const [status, a, b] = event.data
      if (status === undefined || a === undefined) return
      const type = status & 0xf0
      const channel = (status & 0x0f) + 1

      // A note-off, and a note-on with zero velocity, are the same thing:
      // a release. Acting on both would fire every cue twice.
      const isNoteOn = type === 0x90 && (b ?? 0) > 0
      const isCc = type === 0xb0 && (b ?? 0) > 0
      if (!isNoteOn && !isCc) return

      for (const binding of live.current) {
        if (matches(binding, isNoteOn ? 'note' : 'cc', channel, a)) run(binding.action)
      }
    }

    /*
     * Empty means every input: a church with one controller should not have
     * to pick it from a list before anything works. So does a chosen input
     * that is not plugged in — Settings › MIDI shows "All inputs" for it, and
     * listening to nothing while saying that left a replacement pedal dead.
     * Plugging the chosen one back in narrows it again.
     */
    const inputs = Array.from(access.inputs.values())
    const only = inputs.some((i) => i.id === inputId) ? inputId : ''
    for (const input of inputs) {
      input.onmidimessage = !only || input.id === only ? onMessage : null
    }

    return () => {
      const current = accessRef.current
      if (!current) return
      for (const input of current.inputs.values()) input.onmidimessage = null
    }
  }, [inputId, ports])
}
