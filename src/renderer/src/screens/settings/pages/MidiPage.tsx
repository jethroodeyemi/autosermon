/**
 * MIDI.
 *
 * A mapping from notes and controllers to the actions AutoSermon already has,
 * so a lighting desk, a foot pedal or a stage remote can advance a slide or
 * clear the output without anyone touching the keyboard.
 *
 * Web MIDI lives in the renderer, so it is real here and nowhere else.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { MidiAction, MidiBinding } from '@shared/types'
import { useStore } from '@/store'
import { Button, Card, Row, Select } from '@/components/ui'
import { newId } from '@/lib/id'
import { setMidiLearning } from '@/hooks/useMidi'
import { NoteRow, PageBusy, PageHead, SelectRow, Stack, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

interface MidiInputLike {
  id: string
  name: string | null
  onmidimessage: ((event: { data: Uint8Array }) => void) | null
}

interface MidiAccessLike {
  inputs: { values: () => IterableIterator<MidiInputLike> }
  onstatechange: ((event: unknown) => void) | null
}

type MidiRequest = (options?: { sysex?: boolean }) => Promise<MidiAccessLike>

const midiRequest = (): MidiRequest | null => {
  const nav = navigator as unknown as { requestMIDIAccess?: MidiRequest }
  return typeof nav.requestMIDIAccess === 'function' ? nav.requestMIDIAccess.bind(navigator) : null
}

type Support = 'checking' | 'ready' | 'denied' | 'unsupported'

/** Every action a message can fire, in the order an operator would want them. */
const ACTIONS: Array<{ value: MidiAction; label: string }> = [
  { value: 'nextSlide', get label() { return tr('Next slide') } },
  { value: 'prevSlide', get label() { return tr('Previous slide') } },
  { value: 'clearOutput', get label() { return tr('Clear output') } },
  { value: 'clearSlideLayer', get label() { return tr('Clear slide layer') } },
  { value: 'clearMediaLayer', get label() { return tr('Clear media layer') } },
  { value: 'clearPropsLayer', get label() { return tr('Clear props') } },
  { value: 'clearMessagesLayer', get label() { return tr('Clear messages') } },
  { value: 'clearVideoInputLayer', get label() { return tr('Clear video input') } },
  { value: 'clearAudioLayer', get label() { return tr('Clear audio') } },
  { value: 'timerStart', get label() { return tr('Start timer') } },
  { value: 'timerPause', get label() { return tr('Pause timer') } },
  { value: 'timerReset', get label() { return tr('Reset timer') } },
  { value: 'stageGoNext', get label() { return tr('Next session') } },
  { value: 'toggleTranscription', get label() { return tr('Start / stop transcription') } }
]

/** "Ch 3 - Note 60", or "Ch any - CC 20". */
const describe = (b: MidiBinding): string =>
  b.channel === 0
    ? b.kind === 'note'
      ? tr('Ch any · Note {number}', { number: b.number })
      : tr('Ch any · CC {number}', { number: b.number })
    : b.kind === 'note'
      ? tr('Ch {channel} · Note {number}', { channel: b.channel, number: b.number })
      : tr('Ch {channel} · CC {number}', { channel: b.channel, number: b.number })

export const MidiPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)

  const [support, setSupport] = useState<Support>('checking')
  const [inputs, setInputs] = useState<Array<{ id: string; label: string }>>([])
  const [error, setError] = useState<string | null>(null)
  /** The binding waiting for a message, if any. */
  const [learn, setLearn] = useState<string | null>(null)
  /**
   * A mapping just added and not yet taught a control. It is only on this page
   * until a control is pressed: saved at once it would be a live Middle C →
   * Next slide for as long as the page stayed on it, or for good if the
   * operator walked away.
   */
  const [draft, setDraft] = useState<MidiBinding | null>(null)
  const accessRef = useRef<MidiAccessLike | null>(null)

  const bindings = settings?.midi.bindings ?? []
  const rows = draft ? [...bindings, draft] : bindings
  const stopLearning = (): void => {
    setLearn(null)
    setDraft(null)
  }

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
      setInputs([])
      return
    }
    setSupport('checking')
    // The access being replaced stops reporting, or it would keep writing its
    // own, older list of devices over the new one.
    if (accessRef.current) accessRef.current.onstatechange = null
    try {
      const access = await request()
      accessRef.current = access
      const read = (): void => {
        setInputs(Array.from(access.inputs.values()).map((i) => ({ id: i.id, label: i.name ?? i.id })))
      }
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

  /*
   * Learning: the next note or controller becomes this binding's trigger.
   *
   * Typing a note number in would work, but nobody knows what number a pedal
   * sends. Pressing the thing is the only way most operators will ever set one
   * of these up.
   */
  useEffect(() => {
    const access = accessRef.current
    // Runs again when access arrives and when a device is plugged in, so a
    // pedal connected after Learn was pressed is heard too.
    if (!learn || !access || support !== 'ready') return
    // Existing bindings must not fire while a pad is pressed to teach it, or
    // learning a control would also run whatever it was last bound to.
    setMidiLearning(true)
    const onMessage = (event: { data: Uint8Array }): void => {
      const [status, a, b] = event.data
      if (status === undefined || a === undefined) return
      const type = status & 0xf0
      const isNote = type === 0x90 && (b ?? 0) > 0
      const isCc = type === 0xb0 && (b ?? 0) > 0
      if (!isNote && !isCc) return
      const heard = { kind: isNote ? ('note' as const) : ('cc' as const), channel: (status & 0x0f) + 1, number: a }
      const next =
        draft && draft.id === learn
          ? [...bindings, { ...draft, ...heard }]
          : bindings.map((binding) => (binding.id === learn ? { ...binding, ...heard } : binding))
      setLearn(null)
      setDraft(null)
      void patchSettings({ midi: { bindings: next } })
    }
    for (const input of access.inputs.values()) input.onmidimessage = onMessage
    return () => {
      setMidiLearning(false)
      const current = accessRef.current
      if (!current) return
      for (const input of current.inputs.values()) input.onmidimessage = null
    }
  }, [learn, draft, bindings, patchSettings, support, inputs])

  if (!settings) return <PageBusy />
  const midi = settings.midi

  const write = (next: MidiBinding[]): void => void patchSettings({ midi: { bindings: next } })

  return (
    <>
      <PageHead
        id="midi"
        actions={
          <Button onClick={() => void connect()}>
            {tr('Refresh devices')}
          </Button>
        }
      />
      <Stack>
        <Card title={tr('Actions from MIDI')}>
          {support === 'unsupported' ? (
            <NoteRow tone="warn">{tr('MIDI is not available on this computer')}</NoteRow>
          ) : null}
          {support === 'denied' ? (
            <NoteRow tone="warn" right={<Button size="sm" onClick={() => void connect()}>{tr('Retry')}</Button>}>
              {tr('MIDI access was refused. {reason}', { reason: error ?? '' })}
            </NoteRow>
          ) : null}
          <SelectRow
            label={tr('Input')}
            desc={
              inputs.length === 0
                ? tr('No MIDI inputs connected')
                : midi.inputId && !inputs.some((i) => i.id === midi.inputId)
                  ? tr('Not connected; listening to all inputs')
                  : undefined
            }
            value={inputs.some((i) => i.id === midi.inputId) ? midi.inputId : ''}
            options={[{ value: '', label: tr('All inputs') }, ...inputs.map((i) => ({ value: i.id, label: i.label }))]}
            onChange={(inputId) => void patchSettings({ midi: { inputId } })}
          />

          {rows.length === 0 ? (
            <NoteRow>{tr('No mappings yet')}</NoteRow>
          ) : (
            rows.map((binding) => {
              const isDraft = draft?.id === binding.id
              return (
                <Row
                  key={binding.id}
                  label={
                    <Select
                      value={binding.action}
                      options={ACTIONS}
                      title={tr('Action')}
                      onChange={(e) => {
                        const action = e.target.value as MidiAction
                        if (isDraft) setDraft({ ...binding, action })
                        else write(bindings.map((b) => (b.id === binding.id ? { ...b, action } : b)))
                      }}
                      style={{ maxWidth: 240 }}
                    />
                  }
                >
                  <span className={c.controls}>
                    <Button
                      variant={learn === binding.id ? 'primary' : 'default'}
                      disabled={support !== 'ready'}
                      onClick={() => {
                        // A mapping with no control yet goes when listening stops.
                        if (learn === binding.id) stopLearning()
                        else {
                          setDraft(null)
                          setLearn(binding.id)
                        }
                      }}
                      title={learn === binding.id ? tr('Stop listening') : tr('Learn a new control')}
                    >
                      {learn === binding.id ? tr('Press a control…') : describe(binding)}
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() => {
                        if (isDraft) stopLearning()
                        else write(bindings.filter((b) => b.id !== binding.id))
                      }}
                    >
                      {tr('Remove')}
                    </Button>
                  </span>
                </Row>
              )
            })
          )}

          <Row style={{ justifyContent: 'flex-end' }}>
            <Button
              disabled={support !== 'ready'}
              onClick={() => {
                if (draft) return
                const made: MidiBinding = {
                  id: newId(),
                  kind: 'note',
                  /*
                   * Any channel until a control is learned: one controller on an
                   * unknown channel is the common case, and narrowing it is the
                   * rare one. Learning replaces this with the channel it heard.
                   */
                  channel: 0,
                  number: 60,
                  action: 'nextSlide'
                }
                setDraft(made)
                setLearn(made.id)
              }}
            >
              {tr('Add mapping')}
            </Button>
          </Row>
        </Card>

      </Stack>
    </>
  )
}
