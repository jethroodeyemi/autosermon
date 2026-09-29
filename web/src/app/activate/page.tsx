/**
 * Device activation.
 *
 * The browser half of the device-authorization flow: a signed-in person
 * confirms the code the desktop app is showing. Approving stamps the grant
 * with their user and organization; the app's next poll exchanges it.
 *
 * Deliberately shows what is being approved — device name, platform, version —
 * because the whole point of confirming is knowing what you are letting in.
 */
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { platformName } from '@/lib/devices'
import { CONTACT_EMAIL } from '@/lib/plans'
import { ActivateForm } from '@/components/ActivateForm'
import a from './activate.module.css'
import { LogoMark } from '@/components/LogoMark'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Connect a device — AutoSermon' }

async function decide(code: string, approve: boolean): Promise<{ ok: boolean; error?: string }> {
  'use server'

  const user = await currentUser()
  if (!user) return { ok: false, error: 'Sign in first, then approve the code.' }

  const membership = await prisma.membership.findFirst({ where: { userId: user.id } })
  if (!membership) return { ok: false, error: `This account has no workspace. Email ${CONTACT_EMAIL} for help.` }

  const grant = await prisma.deviceCode.findUnique({ where: { userCode: code.trim().toUpperCase() } })
  if (!grant) return { ok: false, error: 'That code is not recognised. Check it and try again.' }
  if (grant.expiresAt < new Date()) return { ok: false, error: 'That code has expired. Start again in the app.' }
  if (grant.status === 'CLAIMED') return { ok: false, error: 'That code has already been used. Start again in the app.' }

  await prisma.deviceCode.update({
    where: { id: grant.id },
    data: approve
      ? { status: 'APPROVED', userId: user.id, organizationId: membership.organizationId }
      : { status: 'DENIED' }
  })

  return { ok: true }
}

export default async function ActivatePage({
  searchParams
}: {
  searchParams: Promise<{ code?: string; intent?: string }>
}): Promise<React.JSX.Element> {
  const { code = '', intent = '' } = await searchParams
  const user = await currentUser()

  if (!user) {
    /*
     * Send them where they actually meant to go.
     *
     * The app opens this URL for three different buttons — sign in, create an
     * account, and Google — and without the intent all three landed on the
     * sign-in form, so "Create an account" asked people to sign in to an
     * account they had not made yet.
     */
    const back = encodeURIComponent(`/activate?code=${code}`)
    if (intent === 'signup') redirect(`/sign-up?next=${back}`)
    if (intent === 'google') redirect(`/sign-in?next=${back}&sso=google`)
    redirect(`/sign-in?next=${back}`)
  }

  const grant = code
    ? await prisma.deviceCode.findUnique({ where: { userCode: code.trim().toUpperCase() } })
    : null

  return (
    <main className={a.wrap}>
      <div className={a.card}>
        <Link href="/" className={a.brand} aria-label="AutoSermon home">
          <LogoMark className={a.mark} />
          AutoSermon
        </Link>

        <h1 className={a.h1}>Connect a device</h1>
        <p className={a.lede}>
          Signed in as <strong>{user.email}</strong>
        </p>

        {grant && grant.expiresAt > new Date() && grant.status === 'PENDING' && (
          <div className={a.device}>
            <span className={a.deviceName}>{grant.deviceName}</span>
            <span className={a.deviceMeta}>
              {platformName(grant.platform)}
              {grant.appVersion ? ` · v${grant.appVersion}` : ''}
            </span>
          </div>
        )}

        <ActivateForm initialCode={code} action={decide} />

        <p className={a.foot}>Only approve a code shown on your own computer</p>
      </div>
    </main>
  )
}
