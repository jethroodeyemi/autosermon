/**
 * Account.
 *
 * Sign in is deliberately local-only: there is no AutoSermon account server in
 * this build, so signing in records the address on this computer and says so
 * rather than pretending a session was created somewhere.
 */
import React, { useState } from 'react'
import { useStore } from '@/store'
import { Badge, Button, Card, Input, Row, Segmented, useToast } from '@/components/ui'
import {
  ActionRow,
  InfoRow,
  PageBusy,
  PageHead,
  Stack,
  TextRow,
  useSettings
} from '../SettingsScreen'
import c from '../settings.module.css'

type Mode = 'Sign in' | 'Create account'

const PLAN_LABEL: Record<string, string> = {
  free: 'Free',
  standard: 'Standard',
  pro: 'Pro'
}

const PLAN_BLURB: Record<string, string> = {
  free: 'Local transcription, the full slide and timer workspace, and one Bible translation.',
  standard: 'Everything in Free plus cloud transcription and additional translations.',
  pro: 'Everything in Standard plus AI notes, paraphrase detection and unlimited devices.'
}

const PRICING_URL = 'https://autosermon.app/pricing'

export const AccountPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const { push } = useToast()

  const [mode, setMode] = useState<Mode>('Sign in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  if (!settings) return <PageBusy />
  const account = settings.account

  const submit = async (): Promise<void> => {
    const address = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      push('error', 'Enter a valid email address.')
      return
    }
    if (password.length < 6) {
      push('error', 'Passwords must be at least 6 characters.')
      return
    }
    setBusy(true)
    try {
      await patchSettings({ account: { signedIn: true, email: address } })
      setPassword('')
      push(
        'info',
        mode === 'Sign in'
          ? 'Signed in on this computer. Cloud sync is not connected yet, so nothing was sent anywhere.'
          : 'Account details saved on this computer. Cloud sign-up is not connected yet.'
      )
    } finally {
      setBusy(false)
    }
  }

  const signOut = async (): Promise<void> => {
    await patchSettings({ account: { signedIn: false, email: null } })
    setEmail('')
    setPassword('')
    push('info', 'Signed out on this computer.')
  }

  const copyId = async (): Promise<void> => {
    try {
      await window.autosermon['system:clipboardWrite'](account.deviceId)
      push('success', 'Device ID copied.')
    } catch {
      push('error', 'Could not copy the device ID.')
    }
  }

  return (
    <>
      <PageHead id="account" />
      <Stack>
        <Card title="Account session">
          <Row>
            <Segmented
              fill
              value={mode}
              options={[
                { value: 'Sign in' as Mode, label: 'Sign in', title: 'Sign in with an existing account' },
                { value: 'Create account' as Mode, label: 'Create account', title: 'Create a new AutoSermon account' }
              ]}
              onChange={setMode}
            />
          </Row>
          <Row label="Email">
            <Input
              type="email"
              value={email}
              autoComplete="username"
              placeholder="you@example.com"
              title="Account email address"
              disabled={account.signedIn}
              onChange={(e) => setEmail(e.target.value)}
              style={{ width: 260, height: 30 }}
            />
          </Row>
          <Row label="Password">
            <Input
              type="password"
              value={password}
              autoComplete={mode === 'Sign in' ? 'current-password' : 'new-password'}
              placeholder="••••••••"
              title="Account password"
              disabled={account.signedIn}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submit()
              }}
              style={{ width: 260, height: 30 }}
            />
          </Row>
          {account.signedIn ? (
            <Row
              label={`Signed in as ${account.email ?? 'this computer'}`}
              desc="Stored on this computer only — cloud sync is not connected in this build."
            >
              <Button onClick={() => void signOut()} title="Forget these account details">
                Sign out
              </Button>
            </Row>
          ) : (
            <ActionRow
              label="Not signed in"
              desc="Sign in to sync your library and usage."
              button={mode}
              busy={busy}
              title={mode === 'Sign in' ? 'Sign in on this computer' : 'Create an account on this computer'}
              onClick={() => void submit()}
            />
          )}
        </Card>

        <Card title="Current device">
          <TextRow
            label="Device"
            desc="The name other computers on your network see."
            value={account.deviceName}
            mono={false}
            onCommit={(deviceName) => void patchSettings({ account: { deviceName: deviceName.trim() || 'This computer' } })}
          />
          <InfoRow
            label="Device ID"
            value={account.deviceId}
            right={
              <Button size="sm" onClick={() => void copyId()} title="Copy the device ID">
                Copy
              </Button>
            }
          />
          <InfoRow label="Status" value={account.signedIn ? 'Signed in locally' : 'Not connected'} />
        </Card>

        <Card title="Plan">
          <Row label="Current plan" desc={PLAN_BLURB[account.plan]}>
            <span className={c.controls}>
              <Badge title="The plan stored for this computer">{PLAN_LABEL[account.plan] ?? account.plan}</Badge>
            </span>
          </Row>
          <ActionRow
            label={account.plan === 'pro' ? 'Manage subscription' : 'Upgrade'}
            desc="Opens the AutoSermon pricing page in your browser."
            button={account.plan === 'pro' ? 'Open billing' : 'Upgrade'}
            title="Open the pricing page"
            onClick={() => {
              void window.autosermon['app:openExternal'](PRICING_URL).catch(() =>
                push('error', 'Could not open your browser.')
              )
            }}
          />
        </Card>
      </Stack>
    </>
  )
}
