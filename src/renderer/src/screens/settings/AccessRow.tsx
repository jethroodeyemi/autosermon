/**
 * Microphone or camera access, on the page of the devices it keeps away
 * (Transcription, Inputs). Drawn only while the system has not
 * given it: with access there is nothing to do, so there is nothing to see.
 *
 * The answer is given outside the app, in the system's own prompt or its
 * privacy settings, so it is read again whenever the window comes back to
 * the front.
 */
import { tr } from '@shared/i18n'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { PermissionState } from '@shared/ipc'
import { useToast } from '@/components/ui'
import { StatusRow } from './SettingsScreen'

type Kind = 'microphone' | 'camera'

const NAME: Record<Kind, string> = { get microphone() { return tr('Microphone access') }, get camera() { return tr('Camera access') } }

export const AccessRow: React.FC<{ kind: Kind; onGranted?: () => void }> = ({ kind, onGranted }) => {
  const { push } = useToast()
  const [state, setState] = useState<PermissionState[Kind] | null>(null)
  const [busy, setBusy] = useState(false)
  const granted = useRef(onGranted)
  granted.current = onGranted
  const last = useRef<PermissionState[Kind] | null>(null)

  const take = useCallback(
    (perms: PermissionState) => {
      const now = perms[kind]
      // Given while the page was open: the devices have names now, so the page reads them again.
      if (last.current !== null && last.current !== 'granted' && now === 'granted') granted.current?.()
      last.current = now
      setState(now)
    },
    [kind]
  )

  useEffect(() => {
    const read = (): void => {
      window.autosermon['system:permissions']().then(take, () => setState(null))
    }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [take])

  const ask = async (): Promise<void> => {
    setBusy(true)
    try {
      take(await window.autosermon['system:requestPermission'](kind))
    } catch (err) {
      push('error', tr('Could not ask for access. {reason}', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }

  if (state === null || state === 'granted') return null
  return (
    <StatusRow
      label={NAME[kind]}
      status={state === 'unknown' ? tr('Not allowed yet') : tr('Not allowed')}
      tone="warn"
      button={tr('Allow')}
      busy={busy}
      onClick={() => void ask()}
    />
  )
}
