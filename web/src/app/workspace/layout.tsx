/**
 * Workspace shell: sidebar with live usage meters, breadcrumb header.
 *
 * Everything under /workspace requires a signed-in user; the layout redirects
 * rather than each page repeating the check.
 */
import type { ReactNode } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { clerkConfigured, currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { PLANS, fromDbPlan } from '@/lib/plans'
import { effectivePlanId } from '@/lib/gateway'
import { WorkspaceNav } from '@/components/WorkspaceNav'
import { AccountMenu } from '@/components/AccountMenu'
import w from './workspace.module.css'
import { LogoMark } from '@/components/LogoMark'

export default async function WorkspaceLayout({ children }: { children: ReactNode }): Promise<React.JSX.Element> {
  const user = await currentUser()
  if (!user) redirect('/sign-in?next=%2Fworkspace')

  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: { include: { subscription: true } } }
  })

  const billed = fromDbPlan(membership?.organization.subscription?.plan ?? 'FREE')
  const { plan } = effectivePlanId(billed, membership?.organization.subscription?.status ?? 'ACTIVE')
  const limits = PLANS[plan].limits

  const orgId = membership?.organizationId
  const [credits, minutes] = orgId
    ? await Promise.all([
        prisma.usagePeriod.findFirst({ where: { organizationId: orgId, kind: 'AI_CREDIT' }, orderBy: { periodStart: 'desc' } }),
        prisma.usagePeriod.findFirst({ where: { organizationId: orgId, kind: 'TRANSCRIPTION' }, orderBy: { periodStart: 'desc' } })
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
          <Meter label="Cloud minutes" used={usedMinutes} total={limits.cloudMinutes} unit="" />
          <Meter label="AI credits" used={usedCredits} total={limits.aiCredits} unit="" />
          <Link href="/workspace/billing" className={w.upgrade}>
            {plan === 'free' ? 'Upgrade plan' : 'Manage plan'}
          </Link>
        </div>

        <AccountMenu email={user.email} configured={clerkConfigured()} />
      </aside>

      <div className={w.main}>{children}</div>
    </div>
  )
}

function Meter({
  label,
  used,
  total,
  unit
}: {
  label: string
  used: number
  total: number
  unit: string
}): React.JSX.Element {
  const finite = Number.isFinite(total)
  const pct = finite && total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
  return (
    <div className={w.meter}>
      <div className={w.meterHead}>
        <span>{label}</span>
        <span className={`mono ${w.meterNum}`}>
          {used.toLocaleString()} / {finite ? total.toLocaleString() : '∞'}
          {unit}
        </span>
      </div>
      <div className={w.meterTrack}>
        <div className={w.meterFill} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
