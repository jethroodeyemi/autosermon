/**
 * Workspace overview: plan, AI credits, devices, and Cloud minutes once cloud
 * transcription is live.
 *
 * Everything shown is read from the same tables the gateway enforces against,
 * so the numbers here and the numbers the desktop app is refused on cannot
 * disagree. Each Cloud allowance is shown only while its half of Cloud is live
 * (lib/cloud.ts): AI credits are, cloud transcription minutes are not yet.
 */
import { currentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '@/lib/cloud'
import { prisma } from '@/lib/db'
import { platformName } from '@/lib/devices'
import { PLANS, fromDbPlan, windowStart, yearlyMonthly } from '@/lib/plans'
import { effectivePlanId } from '@/lib/gateway'
import { DeviceRow } from '@/components/DeviceRow'
import w from './workspace.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Workspace — AutoSermon' }

const hours = (minutes: number): string =>
  minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes)} min`

export default async function OverviewPage(): Promise<React.JSX.Element> {
  /*
   * The layout guards this route, but a non-null assertion here turns any
   * gap between the two into a TypeError on `user.id` rather than a redirect.
   * That is exactly what happened when the session could not be read: the
   * page crashed instead of sending the operator to sign in.
   */
  const user = await currentUser()
  if (!user) redirect('/sign-in?next=%2Fworkspace')

  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: { include: { subscription: true } } }
  })
  // provisionUser always creates one, so a miss means the row was removed
  // underneath us; start again rather than dereference null.
  if (!membership) redirect('/sign-in?next=%2Fworkspace')
  const orgId = membership.organizationId
  const sub = membership.organization.subscription

  const billed = fromDbPlan(sub?.plan ?? 'FREE')
  const { plan, active } = effectivePlanId(billed, sub?.status ?? 'ACTIVE')
  const limits = PLANS[plan].limits

  const [credits, minutes, devices] = await Promise.all([
    CLOUD_AI_LIVE
      ? prisma.usagePeriod.findFirst({
          where: { organizationId: orgId, kind: 'AI_CREDIT', periodStart: windowStart(limits.creditPeriod) }
        })
      : null,
    CLOUD_TRANSCRIPTION_LIVE
      ? prisma.usagePeriod.findFirst({
          where: { organizationId: orgId, kind: 'TRANSCRIPTION', periodStart: windowStart(limits.minutePeriod) }
        })
      : null,
    prisma.device.findMany({
      where: { organizationId: orgId, revokedAt: null },
      orderBy: { lastSeenAt: 'desc' }
    })
  ])

  const usedCredits = credits?.used ?? 0
  const usedMinutes = Math.round((minutes?.used ?? 0) / 60)
  const deviceCap = Number.isFinite(limits.devices) ? limits.devices : '∞'

  // What the plan costs, or why the plan shown is not the one being paid for.
  const current = PLANS[plan]
  const planHint = !active
    ? `${PLANS[billed].name} subscription inactive`
    : current.price === 0
      ? null
      : sub?.period === 'YEARLY'
        ? `$${yearlyMonthly(current) * 12} / year`
        : `$${current.price} / month`

  return (
    <>
      <header className={w.header}>
        <span className={w.crumb}>
          <span className={w.crumbMuted}>Workspace</span>
          <span className={w.crumbSep}>/</span>
          <strong style={{ fontWeight: 500 }}>Overview</strong>
        </span>
      </header>

      <div className={w.page}>
        <div className={w.pageHead}>
          <h1 className={w.h1}>Overview</h1>
        </div>

        <div className={w.stats}>
          <div className={w.stat}>
            <span className={w.statLabel}>Current plan</span>
            <span className={w.statValue}>{current.name}</span>
            {planHint && <span className={w.statHint}>{planHint}</span>}
          </div>
          {CLOUD_TRANSCRIPTION_LIVE && (
            <div className={w.stat}>
              <span className={w.statLabel}>Minutes left</span>
              <span className={w.statValue}>{Math.max(0, limits.cloudMinutes - usedMinutes)}</span>
              <span className={w.statHint}>
                {usedMinutes} min of {hours(limits.cloudMinutes)} used
              </span>
            </div>
          )}
          {CLOUD_AI_LIVE && (
            <div className={w.stat}>
              <span className={w.statLabel}>AI credits</span>
              <span className={w.statValue}>{Math.max(0, limits.aiCredits - usedCredits).toLocaleString()}</span>
              <span className={w.statHint}>
                {usedCredits.toLocaleString()} of {limits.aiCredits.toLocaleString()} used this{' '}
                {limits.creditPeriod}
              </span>
            </div>
          )}
          <div className={w.stat}>
            <span className={w.statLabel}>Active devices</span>
            <span className={w.statValue}>
              {devices.length}
              <span className={w.statUnit}> / {deviceCap}</span>
            </span>
          </div>
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Devices</h2>
            {devices.length > 0 && <p className={w.cardSub}>Rename a device in the app under Settings → Account</p>}
          </div>

          {devices.length === 0 ? (
            <p className={w.empty}>No devices yet. Sign in from the desktop app to add one.</p>
          ) : (
            devices.map((device) => (
              <DeviceRow
                key={device.id}
                id={device.id}
                name={device.name}
                platform={platformName(device.platform)}
                appVersion={device.appVersion}
                lastSeenAt={device.lastSeenAt.toISOString()}
              />
            ))
          )}
        </section>
      </div>
    </>
  )
}
