/**
 * Account.
 *
 * Signing in here is the same in-app form setup shows (email and password,
 * a code by email, Google or a new account in the browser, and the browser
 * device-code flow as the fallback). It used to offer only the browser.
 *
 * Everything shown here — plan, AI credits and devices — comes from the
 * entitlement snapshot the main process keeps, so it stays correct offline.
 * AI credits are what AutoSermon Cloud spends; the gateway sends the new total
 * with every Cloud answer. There is no cloud transcription meter while cloud
 * transcription is not live.
 */
import React, { useCallback, useState } from 'react'
import { useStore } from '@/store'
import { Badge, Button, Card, Row, Spinner, useToast } from '@/components/ui'
import { checkInDescription } from '@shared/checkin-fields'
import { errorReportDescription } from '@shared/error-report'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import {
  effectivePlan,
  formatPlanPrice,
  offeredPlans,
  planOf,
  type AccountState,
  type Plan
} from '@shared/entitlements'
import { useAllowance, useDeviceSeats, type DeviceSeats } from '@/hooks/useEntitlement'
import { SignInForm } from '@/overlays/SignInForm'
import { ActionRow, InfoRow, NoteRow, PageBusy, PageHead, Stack, SwitchRow, TextRow, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

const monthly = (plan: Plan): string => `${formatPlanPrice(plan.cents.monthly, plan.cents.currency)} / month`

/**
 * The ladder the Plans card shows: every tier on offer, and the church's own.
 *
 * A tier the owner has switched off is gone from the offer, but the churches
 * on it still pay for it, so theirs is placed back in its own rung.
 */
const plansListed = (account: AccountState): readonly Plan[] => {
  const offered = offeredPlans(account)
  const own = account.signedIn ? planOf(account.plan, account) : null
  if (!own || offered.some((p) => p.id === own.id)) return offered
  return [...offered, own].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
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
      ? `${planName} covers one device.`
      : `All ${seats.cap} ${planName} device seats are in use.`
  const fix = 'To add a computer, release a seat in the workspace; signing out here keeps the seat.'
  const up = seats.moreSeats ? ` ${seats.moreSeats.name} covers ${seats.moreSeats.limits.devices}.` : ''
  return `${head} ${fix}${up}`
}

export const AccountPage: React.FC = () => {
  const settings = useSettings()
  const patchSettings = useStore((s) => s.patchSettings)
  const account = useStore((s) => s.account)
  const refreshAccount = useStore((s) => s.refreshAccount)
  const { push } = useToast()

  const [refreshing, setRefreshing] = useState(false)

  const plan = effectivePlan(account)
  const seats = useDeviceSeats()
  const credits = useAllowance('credits')

  const signOut = useCallback(async () => {
    const next = await window.autosermon['account:signOut']()
    useStore.setState({ account: next })
    push('info', 'Signed out.')
  }, [push])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await refreshAccount()
    } finally {
      setRefreshing(false)
    }
  }, [refreshAccount])

  /** Renames this computer here and, when signed in, in the workspace. */
  const rename = useCallback(
    async (name: string) => {
      try {
        const res = await window.autosermon['account:renameDevice'](name)
        if (account.signedIn && !res.synced) {
          push('warn', 'Renamed here; the workspace shows the new name after your next sign-in.')
        } else {
          push('success', `This computer is now “${res.name}”.`)
        }
      } catch (err) {
        push('error', err instanceof Error ? err.message : 'Could not rename this computer.')
      }
    },
    [account.signedIn, push]
  )

  if (!settings) return <PageBusy />

  const device = settings.account

  return (
    <>
      <PageHead
        id="account"
        actions={
          account.signedIn ? (
            <>
              <Button onClick={() => void refresh()} disabled={refreshing}>
                {refreshing ? <Spinner /> : null}
                Refresh
              </Button>
              <Button onClick={() => void signOut()}>Sign out</Button>
            </>
          ) : null
        }
      />

      <Stack>
        {!account.signedIn && (
          <Card title="Sign in">
            <div style={{ padding: '16px 20px 20px', maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SignInForm />
            </div>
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
          {CLOUD_AI_LIVE && account.signedIn && (
            <Meter
              label={`AI credits this ${plan.limits.creditPeriod}`}
              used={count(credits.used)}
              cap={count(credits.cap)}
              fraction={credits.fraction}
            />
          )}
          {account.offlineReason && (
            <NoteRow tone="warn">Showing last known plan — {account.offlineReason}</NoteRow>
          )}
          <ActionRow
            label="Plans and billing"
            desc={plan.cents.monthly === 0 ? undefined : monthly(plan)}
            button={plan.id === 'free' ? 'See plans' : 'Manage'}
            title="Opens in your browser"
            onClick={() => void window.autosermon['account:openWorkspace']('billing')}
          />
        </Card>

        <Card title="Devices">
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
                <Button size="sm" onClick={() => void window.autosermon['account:openWorkspace']('overview')}>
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

        <Card title="Plans">
          {plansListed(account).map((p) => (
            <InfoRow
              key={p.id}
              label={
                <Row>
                  <span style={{ fontWeight: p.id === plan.id ? 600 : 400 }}>{p.name}</span>
                  {p.id === plan.id && <Badge>current</Badge>}
                  {p.quoted ? <Badge>by arrangement</Badge> : !p.active && <Badge>no longer offered</Badge>}
                </Row>
              }
              value={
                <span style={{ color: 'var(--fg-muted)', fontSize: 12, textAlign: 'right' }}>
                  {p.quoted ? '' : `${monthly(p)} · `}
                  {p.blurb}
                </span>
              }
            />
          ))}
        </Card>

        <Card title="This device">
          <TextRow
            label="Name"
            desc="Shown in your workspace and on network pages"
            value={device.deviceName}
            mono={false}
            placeholder="Computer name"
            onCommit={(name) => void rename(name)}
          />
          <InfoRow
            label="Device ID"
            value={<span className="mono">{device.deviceId}</span>}
            right={
              <Button
                size="sm"
                onClick={() => {
                  void window.autosermon['system:clipboardWrite'](device.deviceId)
                  push('success', 'Device ID copied.')
                }}
              >
                Copy
              </Button>
            }
          />
          <SwitchRow
            label="Anonymous check-in"
            desc={checkInDescription()}
            checked={device.checkIn !== false}
            onChange={(checkIn) => void patchSettings({ account: { checkIn } })}
          />
          <SwitchRow
            label="Error reports"
            desc={errorReportDescription()}
            checked={device.errorReports === true}
            onChange={(errorReports) => void patchSettings({ account: { errorReports } })}
          />
        </Card>
      </Stack>
    </>
  )
}
