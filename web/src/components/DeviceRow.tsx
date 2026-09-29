'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import w from '@/app/workspace/workspace.module.css'

/** "3 minutes ago" — devices are judged by how recently they checked in. */
function ago(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hrs = Math.round(minutes / 60)
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
  const days = Math.round(hrs / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

/**
 * One connected device.
 *
 * Signing out revokes the device and its sessions server-side: its seat is
 * free at once, and the machine is signed out when its next token refresh
 * fails. The name is the one the app signed in under, and is renamed there.
 */
export function DeviceRow({
  id,
  name,
  platform,
  appVersion,
  lastSeenAt
}: {
  id: string
  name: string
  platform: string
  appVersion: string
  lastSeenAt: string
}): React.JSX.Element {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const signOut = (): void => {
    setError(null)
    start(async () => {
      const failed = 'Could not sign out this device. Try again.'
      try {
        const res = await fetch(`/api/v1/devices/${id}`, { method: 'DELETE' })
        const body = (await res.json()) as { ok: boolean; error?: string }
        if (body.ok) router.refresh()
        else setError(body.error ?? failed)
      } catch {
        setError(failed)
      }
    })
  }

  return (
    <div className={w.row}>
      <span className={w.rowMain}>
        <span>{name}</span>
        <span className={w.rowSub}>
          {platform}
          {appVersion ? ` · v${appVersion}` : ''} · last seen {ago(lastSeenAt)}
          {error ? ` · ${error}` : ''}
        </span>
      </span>
      <button type="button" className={w.btn} disabled={pending} onClick={signOut}>
        {pending ? 'Signing out…' : 'Sign out'}
      </button>
    </div>
  )
}
