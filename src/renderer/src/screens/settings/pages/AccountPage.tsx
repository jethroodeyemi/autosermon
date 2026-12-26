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
import { appLocale, tr } from '@shared/i18n'
import React, { useCallback, useState } from 'react'
import { APP_STORE } from '@/lib/appStore'
import { useStore } from '@/store'
import { Badge, Button, Card, Row, Spinner, useToast } from '@/components/ui'
import { checkInDescription } from '@shared/checkin-fields'
import { errorReportDescription } from '@shared/error-report'
import { CLOUD_AI_LIVE } from '@shared/cloud'
import { effectivePlan, formatPlanPrice, type Period, type Plan } from '@shared/entitlements'
import { useAllowance, useDeviceSeats, type DeviceSeats } from '@/hooks/useEntitlement'
import { SignInForm } from '@/overlays/SignInForm'
import { ActionRow, InfoRow, NoteRow, PageBusy, PageHead, Stack, SwitchRow, TextRow, useSettings } from '../SettingsScreen'
import c from '../settings.module.css'

const monthly = (plan: Plan): string => tr('{price} / month', { price: formatPlanPrice(plan.cents.monthly, plan.cents.currency) })

const count = (n: number): string => (Number.isFinite(n) ? n.toLocaleString(appLocale()) : tr('Unlimited'))

const CREDITS_LABEL: Record<Period, string> = {
  get week() { return tr('AI credits this week') },
  get month() { return tr('AI credits this month') },
  get lifetime() { return tr('AI credits this lifetime') }
}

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
 * What the note beside Manage devices says of a full device allowance.
 *
 * The gateway counts devices, not sessions: the Sign out button at the top of
 * this page revokes this computer's credentials but leaves its seat taken, so
 * the button beside the note opens the workspace, where a seat is released.
 */
const seatNote = (seats: DeviceSeats): string => (seats.overLimit ? tr('Over the device limit') : tr('Device limit reached'))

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
    push('info', tr('Signed out.'))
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
        push('success', tr('Renamed to “{name}”.', { name: res.name }))
      } catch (err) {
        push('error', err instanceof Error ? err.message : tr('Could not rename this computer.'))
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
                {tr('Refresh')}
              </Button>
              <Button onClick={() => void signOut()}>{tr('Sign out')}</Button>
            </>
          ) : null
        }
      />

      <Stack>
        {!account.signedIn && (
          <Card title={tr('Sign in')}>
            <div style={{ padding: '16px 20px 20px', maxWidth: 440, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SignInForm />
            </div>
          </Card>
        )}

        <Card title={tr('Plan')}>
          <InfoRow
            label={tr('Current plan')}
            value={
              <Row>
                <Badge>{plan.name}</Badge>
                {account.signedIn && !account.active && (
                  <span style={{ color: 'var(--warning)', fontSize: 12 }}>{tr('subscription inactive')}</span>
                )}
              </Row>
            }
          />
          <InfoRow label={tr('Signed in as')} value={account.email ?? tr('Not signed in')} />
          {CLOUD_AI_LIVE && account.signedIn && (
            <Meter
              label={CREDITS_LABEL[plan.limits.creditPeriod]}
              used={count(credits.used)}
              cap={count(credits.cap)}
              fraction={credits.fraction}
            />
          )}
          {account.offlineReason && (
            <NoteRow tone="warn">{account.offlineReason}</NoteRow>
          )}
          {!APP_STORE && (
            <ActionRow
              label={tr('Plans and billing')}
              desc={plan.cents.monthly === 0 ? undefined : monthly(plan)}
              button={plan.id === 'free' ? tr('See plans') : tr('Manage')}
              title={tr('Opens in your browser')}
              onClick={() => void window.autosermon['account:openWorkspace']('billing')}
            />
          )}
        </Card>

        <Card title={tr('Devices')}>
          <Meter
            label={tr('Devices signed in')}
            used={count(seats.used)}
            cap={count(seats.cap)}
            fraction={seats.fraction}
          />
          {account.signedIn && (seats.atLimit || seats.overLimit) && (
            <NoteRow
              tone="warn"
              right={
                <Button size="sm" onClick={() => void window.autosermon['account:openWorkspace']('overview')}>
                  {tr('Manage devices')}
                </Button>
              }
            >
              {seatNote(seats)}
            </NoteRow>
          )}
        </Card>

        <Card title={tr('This device')}>
          <TextRow
            label={tr('Name')}
            value={device.deviceName}
            mono={false}
            placeholder={tr('Computer name')}
            onCommit={(name) => void rename(name)}
          />
          <InfoRow
            label={tr('Device ID')}
            value={<span className="mono">{device.deviceId}</span>}
            right={
              <Button
                size="sm"
                onClick={() => {
                  void window.autosermon['system:clipboardWrite'](device.deviceId)
                  push('success', tr('Device ID copied.'))
                }}
              >
                {tr('Copy')}
              </Button>
            }
          />
          <SwitchRow
            label={tr('Anonymous check-in')}
            desc={checkInDescription()}
            checked={device.checkIn !== false}
            onChange={(checkIn) => void patchSettings({ account: { checkIn } })}
          />
          <SwitchRow
            label={tr('Error reports')}
            desc={errorReportDescription()}
            checked={device.errorReports === true}
            onChange={(errorReports) => void patchSettings({ account: { errorReports } })}
          />
        </Card>
      </Stack>
    </>
  )
}
