/**
 * How long props and messages fade, in the rail pane's footer: the setting
 * both layers use, written a moment after the slider stops so a drag is one
 * write rather than thirty.
 */
import React, { useEffect, useRef, useState } from 'react'
import { useStore } from '@/store'
import { useToast } from '@/components/ui'
import r from './rail.module.css'

export const TransitionSlider: React.FC = () => {
  const fadeMs = useStore((st) => st.settings?.props?.fadeMs ?? 600)
  const patchSettings = useStore((st) => st.patchSettings)
  const { push } = useToast()
  const [draft, setDraft] = useState<number | null>(null)
  const pending = useRef<number | undefined>(undefined)
  const save = useRef<(ms: number) => Promise<void>>(async () => undefined)
  save.current = (ms) =>
    patchSettings({ props: { fadeMs: ms } }).catch((err: unknown) =>
      push('error', `Could not change the transition. ${err instanceof Error ? err.message : String(err)}`)
    )
  const latest = useRef(fadeMs)
  /*
   * Saved at once when the pane closes with a change still waiting: Props and
   * Messages each mount the slider, so switching tabs within the moment after
   * a move would otherwise drop the new length without a word.
   */
  useEffect(
    () => () => {
      if (pending.current === undefined) return
      window.clearTimeout(pending.current)
      pending.current = undefined
      void save.current(latest.current)
    },
    []
  )
  const value = draft ?? fadeMs
  return (
    <>
      <span>Transition</span>
      <input
        type="range"
        min={0}
        max={3000}
        step={100}
        value={value}
        aria-label="Transition"
        style={{ flex: 1, minWidth: 0 }}
        onChange={(e) => {
          const ms = Number(e.target.value)
          setDraft(ms)
          latest.current = ms
          window.clearTimeout(pending.current)
          pending.current = window.setTimeout(() => {
            pending.current = undefined
            void save.current(ms).finally(() => setDraft(null))
          }, 250)
        }}
      />
      <span className={r.value}>{(value / 1000).toFixed(1)}s</span>
    </>
  )
}
