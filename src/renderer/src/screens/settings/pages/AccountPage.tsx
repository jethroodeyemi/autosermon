/**
 * Account.
 *
 * Sign-in is the OAuth device-authorization flow: this window shows a short
 * code, the operator approves it in a browser, and the main process polls
 * until a token comes back. No password is ever typed into the app.
 *
 * Everything shown here — plan, allowances, devices — comes from the
 * entitlement snapshot the main process keeps, so it stays correct offline.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useStore } from '@/store'
import { Badge, Button, Card, Row, Spinner, useToast } from '@/components/ui'
import { PLANS, effectivePlan, type PlanId } from '@shared/entitlements'
import { useAllowance, useDeviceSeats, type DeviceSeats } from '@/hooks/useEntitlement'
import { ActionRow, InfoRow, NoteRow, PageBusy, PageHead, Stack, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

const ORDER: PlanId[] = ['free', 'standard', 'pro', 'scale']

/** "1,800 min" / "30 h" — minutes read better as hours past a couple of hours. */
const minutes = (n: number): string => {
  if (!Number.isFinite(n)) return 'Unlimited'
  if (n >= 120) return `${Math.round(n / 60)} h`
  return `${Math.round(n)} min`
}

const count = (n: number): string => (Number.isFinite(n) ? n.toLocaleString() : 'Unlimited')

/** A used/total bar. The same shape the workspace uses, so the two agree. */
const Meter: React.FC<{ label: string; used: string; cap: string; fraction: number; note?: string }> = ({
  label,
  used,
  cap,
  fraction,
  note
}) => (
  <div className={c.listRow} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8, padding: '14px 20px' }}>
    <Row>
      <span style={{ flex: 1, fontWeight: 500 }}>{label}</span>
      <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
        {used} / {cap}
      </span>
    </Row>
    <span
      aria-hidden
      style={{ height: 4, borderRadius: 2, background: 'var(--hover)', overflow: 'hidden', display: 'block' }}
    >
      <span
        style={{
          display: 'block',
          height: '100%',
          width: `${Math.round(fraction * 100)}%`,
          background: fraction >= 1 ? 'var(--warning)' : 'var(--inverted)',
          transition: 'width .2s ease'
        }}
      />
    </span>
    {note && <span className={c.listSub}>{note}</span>}
  </div>
)

/**
 * What a full device allowance means, and the only action that empties a seat.
 *
 * The gateway counts devices, not sessions: the Sign out button at the top of
 * this page revokes this computer's credentials but leaves its seat taken, so
 * an operator trying to move the account to a second machine that way would
 * get refused twice over. The workspace is where a seat is actually released.
 */
const seatNote = (seats: DeviceSeats, planName: string): string => {
  const head = seats.overLimit
    ? `${seats.used} devices are signed in; ${planName} covers ${seats.cap}.`
    : seats.cap === 1
      ? `${planName} covers one device, and this computer has it.`
      : `All ${seats.cap} ${planName} device seats are in use, this computer included.`
  const fix =
    'The next computer to sign in will be refused. Release a seat in the workspace — signing out here ends this session but keeps the seat.'
  const up = seats.moreSeats ? ` ${seats.moreSeats.name} covers ${seats.moreSeats.limits.devices}.` : ''
  return `${head} ${fix}${up}`
}

export const AccountPage: React.FC = () => {
  const settings = useSettings()
  const account = useStore((s) => s.account)
  const refreshAccount = useStore((s) => s.refreshAccount)
  const { push } = useToast()

  const [pending, setPending] = useState<{ url: string; code: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const plan = effectivePlan(account)
  const credits = useAllowance('credits')
  const mins = useAllowance('minutes')
  const seats = useDeviceSeats()

  /* The outcome arrives from main once the browser half completes. */
  useEffect(() => {
    return window.autosermon.on((event) => {
      if (event.type !== 'account:signInResult') return
      setPending(null)
      setBusy(false)
      if (event.ok) push('success', 'Signed in.')
      else push('error', event.message ?? 'Sign-in did not complete.')
    })
  }, [push])

  const start = useCallback(async () => {
    setBusy(true)
    try {
      const res = await window.autosermon['account:signIn']()
      setPending({ url: res.url, code: res.code })
      await window.autosermon['app:openExternal'](res.url)
    } catch (err) {
      setBusy(false)
      push('error', err instanceof Error ? err.message : 'Could not reach AutoSermon.')
    }
  }, [push])

  const cancel = useCallback(async () => {
    await window.autosermon['account:cancelSignIn']()
    setPending(null)
    setBusy(false)
  }, [])

  const signOut = useCallback(async () => {
    const next = await window.autosermon['account:signOut']()
    useStore.setState({ account: next })
    push('info', 'Signed out on this computer.')
  }, [push])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await refreshAccount()
    } finally {
      setRefreshing(false)
    }
  }, [refreshAccount])

  if (!settings) return <PageBusy />

  const device = settings.account

  return (
    <>
      <PageHead
        id="account"
        actions={
          account.signedIn ? (
            <>
              <Button onClick={() => void refresh()} disabled={refreshing} title="Re-read your plan and usage">
                {refreshing ? <Spinner /> : null}
                Refresh
              </Button>
              <Button onClick={() => void signOut()} title="Sign this computer out">
                Sign out
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void start()}
              title="Sign in or create an account"
            >
              {busy ? <Spinner /> : null}
              Sign in
            </Button>
          )
        }
      />

      <Stack>
        {pending && (
          <Card title="Approve this sign-in">
            <div
              className={c.listRow}
              style={{ flexDirection: 'column', alignItems: 'center', gap: 10, padding: 24 }}
              aria-live="polite"
            >
              <span className="mono" style={{ fontSize: 32, letterSpacing: '.18em', fontWeight: 600 }}>
                {pending.code}
              </span>
              <span className={c.listSub}>Waiting for approval in your browser…</span>
            </div>
            <ActionRow
              label="Did the browser not open?"
              desc={pending.url}
              button="Open again"
              title="Open the approval page"
              onClick={() => void window.autosermon['app:openExternal'](pending.url)}
            />
            <ActionRow
              label="Stop waiting"
              desc="Cancel this sign-in attempt."
              button="Cancel"
              title="Cancel the sign-in"
              onClick={() => void cancel()}
            />
          </Card>
        )}

        <Card title="Plan">
          <InfoRow
            label="Current plan"
            value={
              <Row>
                <Badge>{plan.name}</Badge>
                {account.signedIn && !account.active && (
                  <span style={{ color: 'var(--warning)', fontSize: 12 }}>subscription inactive</span>
                )}
              </Row>
            }
          />
          <InfoRow label="Signed in as" value={account.email ?? 'Not signed in'} />
          {account.offlineReason && (
            <NoteRow tone="warn">
              Showing the last confirmed plan — {account.offlineReason}
            </NoteRow>
          )}
          <ActionRow
            label="Plans and billing"
            desc={`${plan.name} · ${plan.price === 0 ? 'free forever' : `$${plan.price} / month`}`}
            button={plan.id === 'free' ? 'See plans' : 'Manage'}
            title="Open the workspace billing page"
            onClick={() => void window.autosermon['account:openWorkspace']('billing')}
          />
        </Card>

        <Card title="Usage">
          <Meter
            label="AI credits"
            used={count(credits.used)}
            cap={count(credits.cap)}
            fraction={credits.fraction}
            note={`Resets every ${plan.limits.creditPeriod}.`}
          />
          <Meter
            label="Cloud transcription"
            used={minutes(mins.used)}
            cap={minutes(mins.cap)}
            fraction={mins.fraction}
            note={
              plan.limits.minutePeriod === 'lifetime'
                ? 'Lifetime allowance on Free.'
                : 'Resets every month.'
            }
          />
          <Meter
            label="Devices signed in"
            used={count(seats.used)}
            cap={count(seats.cap)}
            fraction={seats.fraction}
          />
          {account.signedIn && (seats.atLimit || seats.overLimit) && (
            <NoteRow
              tone="warn"
              right={
                <Button
                  size="sm"
                  title="Open the workspace, where a device can be signed out"
                  onClick={() => void window.autosermon['account:openWorkspace']('overview')}
                >
                  Manage devices
                </Button>
              }
            >
              {seatNote(seats, plan.name)}
            </NoteRow>
          )}
          {account.syncedAt && (
            <InfoRow label="Last checked" value={new Date(account.syncedAt).toLocaleString()} />
          )}
        </Card>

        <Card title="What each plan includes">
          {ORDER.map((id) => {
            const p = PLANS[id]
            return (
              <InfoRow
                key={id}
                label={
                  <Row>
                    <span style={{ fontWeight: p.id === plan.id ? 600 : 400 }}>{p.name}</span>
                    {p.id === plan.id && <Badge>current</Badge>}
                    {!p.available && <Badge>by arrangement</Badge>}
                  </Row>
                }
                value={
                  <span style={{ color: 'var(--fg-muted)', fontSize: 12 }}>
                    {count(p.limits.devices)} device{p.limits.devices === 1 ? '' : 's'} ·{' '}
                    {count(p.limits.aiCredits)} credits / {p.limits.creditPeriod} ·{' '}
                    {minutes(p.limits.cloudMinutes)}{' '}
                    {p.limits.minutePeriod === 'lifetime' ? 'lifetime' : '/ month'}
                  </span>
                }
              />
            )
          })}
        </Card>

        <Card title="This device">
          <InfoRow label="Name" value={device.deviceName} />
          <InfoRow label="Device ID" value={<span className="mono">{device.deviceId}</span>} />
          <ActionRow
            label="Copy device ID"
            desc="Useful when reporting a problem."
            button="Copy"
            title="Copy the device ID to the clipboard"
            onClick={() => {
              void window.autosermon['system:clipboardWrite'](device.deviceId)
              push('success', 'Device ID copied.')
            }}
          />
        </Card>
      </Stack>
    </>
  )
}
