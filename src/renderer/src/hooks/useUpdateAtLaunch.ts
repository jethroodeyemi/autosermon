import { useEffect, useRef } from 'react'
import { useStore } from '@/store'
import { dialogOpen } from '@/lib/typing'

/** How long an update found at launch waits for a dialog already open (first-run setup, a draft to recover) to close. */
const WAIT_MS = 5 * 60_000
const RETRY_MS = 1000

/**
 * An update the check at launch found opens its What's new dialog by itself:
 * the header's Update available button alone was easy to miss (the user,
 * 13 Dec). At most once a launch, and only while it is in nobody's way: never
 * with the screens on or transcription running, when the dialog would take
 * the keyboard from an operator mid-service, and never over another dialog,
 * which it waits for. Otherwise the button is there, as it always was.
 */
export function useUpdateAtLaunch(): void {
  const found = useStore((st) => (st.update.state === 'available' && st.update.atLaunch === true ? (st.update.version ?? '') : null))
  const opened = useRef(false)

  useEffect(() => {
    if (found === null || opened.current) return
    const until = Date.now() + WAIT_MS
    let timer = 0
    const offer = (): void => {
      const st = useStore.getState()
      if (st.update.state !== 'available' || st.program.live || st.transcription.state !== 'idle') return
      // Looking at it already: Settings → General shows the same release.
      if (st.updateOpen || (st.screen === 'settings' && st.settingsPage === 'version')) {
        opened.current = true
        return
      }
      if (dialogOpen()) {
        if (Date.now() < until) timer = window.setTimeout(offer, RETRY_MS)
        return
      }
      opened.current = true
      st.setOverlay({ updateOpen: true })
    }
    offer()
    return () => window.clearTimeout(timer)
  }, [found])
}
