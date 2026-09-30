/**
 * The speech model a new install is fetching by itself, as main last said.
 *
 * It travels on the transcription status (TranscriptionStatus.setup), which
 * the store takes whole from every `transcription:status` event. The store
 * boots to an idle status, though, and a download that began before this
 * window was listening has nothing new to say until its next percent — or at
 * all, if it has already failed — so whatever shows it asks main once.
 */
import { useCallback, useEffect } from 'react'
import type { ModelSetup } from '@shared/types'
import { useStore } from '@/store'

export function useModelSetup(): { setup: ModelSetup | undefined; retry: () => void } {
  const setup = useStore((s) => s.transcription.setup)

  useEffect(() => {
    let live = true
    window.autosermon['transcribe:status']()
      .then((status) => {
        if (live) useStore.setState({ transcription: status })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  // The progress and the outcome come back with the status.
  const retry = useCallback(() => {
    void window.autosermon['transcribe:setupModel']().catch(() => undefined)
  }, [])

  return { setup, retry }
}
