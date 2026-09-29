/**
 * Workspace overview: plan, allowances, devices.
 *
 * Everything shown is read from the same tables the gateway enforces against,
 * so the numbers here and the numbers the desktop app is refused on cannot
 * disagree.
 */
import Link from 'next/link'
import { currentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db'
import { PLANS, fromDbPlan, windowStart } from '@/lib/plans'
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
    prisma.usagePeriod.findFirst({
      where: { organizationId: orgId, kind: 'AI_CREDIT', periodStart: windowStart(limits.creditPeriod) }
    }),
    prisma.usagePeriod.findFirst({
      where: { organizationId: orgId, kind: 'TRANSCRIPTION', periodStart: windowStart(limits.minutePeriod) }
    }),
    prisma.device.findMany({
      where: { organizationId: orgId, revokedAt: null },
      orderBy: { lastSeenAt: 'desc' }
    })
  ])

  const usedCredits = credits?.used ?? 0
  const usedMinutes = Math.round((minutes?.used ?? 0) / 60)
  const deviceCap = Number.isFinite(limits.devices) ? limits.devices : '∞'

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
          <span className={w.eyebrow}>AutoSermon</span>
          <h1 className={w.h1}>Welcome back, {user.name ?? user.email.split('@')[0]}</h1>
          <p className={w.sub}>Your plan, its allowances and the computers signed in to it.</p>
        </div>

        <div className={w.stats}>
          <div className={w.stat}>
            <span className={w.statLabel}>Current plan</span>
            <span className={w.statValue}>{PLANS[plan].name}</span>
            <span className={w.statHint}>
              {active ? (plan === 'free' ? 'Free tier' : 'Active subscription') : 'Subscription inactive'}
            </span>
          </div>
          <div className={w.stat}>
            <span className={w.statLabel}>Minutes left</span>
            <span className={w.statValue}>{Math.max(0, limits.cloudMinutes - usedMinutes)}</span>
            <span className={w.statHint}>
              {usedMinutes} of {hours(limits.cloudMinutes)} used · cloud transcription, coming soon
            </span>
          </div>
          <div className={w.stat}>
            <span className={w.statLabel}>AI credits</span>
            <span className={w.statValue}>{Math.max(0, limits.aiCredits - usedCredits).toLocaleString()}</span>
            <span className={w.statHint}>
              {usedCredits.toLocaleString()} used this {limits.creditPeriod} of{' '}
              {limits.aiCredits.toLocaleString()} · AutoSermon Cloud, coming soon
            </span>
          </div>
          <div className={w.stat}>
            <span className={w.statLabel}>Active devices</span>
            <span className={w.statValue}>
              {devices.length}
              <span className={w.statUnit}> / {deviceCap}</span>
            </span>
            <span className={w.statHint}>{PLANS[plan].name} device allowance</span>
          </div>
        </div>

        <section className={w.card}>
          <div className={w.cardHead}>
            <h2 className={w.cardTitle}>Devices</h2>
            <p className={w.cardSub}>Computers signed in to this account from the desktop app.</p>
            <span className={w.cardRight}>
              <span className={`mono ${w.cardSub}`}>
                {devices.length} / {deviceCap} active
              </span>
            </span>
          </div>

          {devices.length === 0 ? (
            <p className={w.empty}>
              No devices yet. They appear here when the desktop app signs in — open AutoSermon, choose Sign in,
              and approve the code it shows.
            </p>
          ) : (
            devices.map((device) => (
              <DeviceRow
                key={device.id}
                id={device.id}
                name={device.name}
                platform={device.platform}
                appVersion={device.appVersion}
                lastSeenAt={device.lastSeenAt.toISOString()}
              />
            ))
          )}
        </section>

        <p className={w.sub}>
          Need more devices, web output or ProPresenter output?{' '}
          <Link href="/workspace/billing" style={{ textDecoration: 'underline' }}>
            Compare plans →
          </Link>
        </p>
      </div>
    </>
  )
}
