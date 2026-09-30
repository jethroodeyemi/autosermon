/**
 * Workspace shell: sidebar with the plan and its live Cloud allowances (AI
 * credits; cloud minutes once cloud transcription is live), breadcrumb header.
 *
 * Everything under /workspace requires a signed-in user. Each page redirects
 * to sign-in with its own address, so signing in lands back on it.
 */
import type { ReactNode } from 'react'
import Link from 'next/link'
import { clerkClientConfigured, currentUser, devIdentity } from '@/lib/auth'
import { CLOUD_AI_LIVE, CLOUD_TRANSCRIPTION_LIVE } from '@/lib/cloud'
import { prisma } from '@/lib/db'
import { PLANS, fromDbPlan, windowStart } from '@/lib/plans'
import { effectivePlanId } from '@/lib/gateway'
import { WorkspaceNav } from '@/components/WorkspaceNav'
import { AccountMenu } from '@/components/AccountMenu'
import w from './workspace.module.css'
import { LogoMark } from '@/components/LogoMark'

/*
 * Never prerendered.
 *
 * Every page here reads the session, and the session can only be read with
 * the Clerk secret key, which the host supplies at run time only. A child
 * page without its own `dynamic` export (Download app had none) was built
 * with no secret, found nobody signed in, and shipped as a static redirect to
 * sign-in — for everyone, signed in or not.
 */
export const dynamic = 'force-dynamic'

export default async function WorkspaceLayout({ children }: { children: ReactNode }): Promise<React.JSX.Element> {
  /*
   * Signed out: no shell, and no redirect from here. A layout is not told
   * which page was asked for, so its redirect sent every visitor back to the
   * overview after signing in. Each page sends them to sign-in with its own
   * address instead.
   */
  const user = await currentUser()
  if (!user) return <>{children}</>

  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: { include: { subscription: true } } }
  })

  const billed = fromDbPlan(membership?.organization.subscription?.plan ?? 'FREE')
  const { plan } = effectivePlanId(billed, membership?.organization.subscription?.status ?? 'ACTIVE')
  const limits = PLANS[plan].limits

  // Each Cloud allowance is only read, and only shown, while its half is live.
  const orgId = membership?.organizationId
  const [credits, minutes] = orgId
    ? await Promise.all([
        CLOUD_AI_LIVE
          ? prisma.usagePeriod.findFirst({
              where: { organizationId: orgId, kind: 'AI_CREDIT', periodStart: windowStart(limits.creditPeriod) }
            })
          : null,
        CLOUD_TRANSCRIPTION_LIVE
          ? prisma.usagePeriod.findFirst({
              where: { organizationId: orgId, kind: 'TRANSCRIPTION', periodStart: windowStart(limits.minutePeriod) }
            })
          : null
      ])
    : [null, null]

  const usedCredits = credits?.used ?? 0
  const usedMinutes = Math.round((minutes?.used ?? 0) / 60)

  return (
    <div className={w.shell}>
      <aside className={w.side}>
        <Link href="/" className={w.brand} aria-label="AutoSermon home">
          <LogoMark className={w.mark} />
          <span className={w.brandText}>
            AutoSermon
            <span className={w.brandSub}>Workspace</span>
          </span>
        </Link>

        <WorkspaceNav />

        <div className={w.usage}>
          <div className={w.meterHead}>
            <span>Plan</span>
            <span>{PLANS[plan].name}</span>
          </div>
          {CLOUD_TRANSCRIPTION_LIVE && (
            <Meter label="Cloud minutes" used={usedMinutes} total={limits.cloudMinutes} />
          )}
          {CLOUD_AI_LIVE && <Meter label="AI credits" used={usedCredits} total={limits.aiCredits} />}
          <Link href="/workspace/billing" className={w.upgrade}>
            {plan === 'free' ? 'Upgrade plan' : 'Manage plan'}
          </Link>
        </div>

        {/*
          Clerk's sign-out whenever the session is Clerk's. That needs only
          the browser half, mounted on the publishable key; the development
          identity has its own route.
        */}
        <AccountMenu email={user.email} clerk={!devIdentity() && clerkClientConfigured()} />
      </aside>

      <div className={w.main}>{children}</div>
    </div>
  )
}

function Meter({ label, used, total }: { label: string; used: number; total: number }): React.JSX.Element {
  const finite = Number.isFinite(total)
  const pct = finite && total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
  return (
    <div className={w.meter}>
      <div className={w.meterHead}>
        <span>{label}</span>
        <span className={`mono ${w.meterNum}`}>
          {used.toLocaleString()} / {finite ? total.toLocaleString() : '∞'}
        </span>
      </div>
      <div className={w.meterTrack}>
        <div className={w.meterFill} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
