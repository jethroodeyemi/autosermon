/**
 * Authentication.
 *
 * Clerk owns credentials; this app owns entitlements. When Clerk keys are
 * configured every request resolves through Clerk. When they are not — a fresh
 * clone, CI, or a contributor who has not signed up for Clerk yet — the app
 * falls back to a local development identity so the workspace, the gateway and
 * the test suite all still run.
 *
 * The fallback is refused outright in production. A build that shipped with it
 * live would hand every visitor the same account.
 */
import { cookies } from 'next/headers'
import { prisma } from './db'
import { freePeriodEnd } from './plans'
import type { User } from '@prisma/client'

export const clerkConfigured = (): boolean =>
  Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY)

/**
 * Whether Clerk's browser half can run, which needs the publishable key only.
 *
 * The secret key is a run-time secret on the host, so a page rendered at build
 * time never sees it. Mounting the provider on both keys built every static
 * page without one: going from the home page to Sign in crashed the form until
 * a reload, and the page Google returns to said sign-in was not configured.
 */
export const clerkClientConfigured = (): boolean => Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY)

export const isProduction = (): boolean => process.env.NODE_ENV === 'production'

/**
 * Whether the local development identity stands in for Clerk: no secret key
 * to read Clerk sessions with, and not production. The same condition
 * currentUser and devSignIn apply, so a form or a sign-out offered on this
 * basis always matches the sessions the server honours.
 */
export const devIdentity = (): boolean => !clerkConfigured() && !isProduction()

/** Cookie the dev fallback uses to remember which local identity is active. */
const DEV_COOKIE = 'autosermon_dev_user'

/** A far-future period end for the Free plan, which does not renew. */

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status = 401
  ) {
    super(message)
    this.name = 'AuthError'
  }
}

/**
 * The Clerk user id for this request, or null when signed out.
 *
 * Clerk's helper is imported lazily: importing `@clerk/nextjs/server` in a
 * project with no keys throws at module scope, which would take down routes
 * that never needed auth in the first place.
 */
async function clerkUserId(): Promise<string | null> {
  if (!clerkConfigured()) return null
  try {
    const { auth } = await import('@clerk/nextjs/server')
    /*
     * `treatPendingAsSignedOut: false` because AutoSermon does not use Clerk
     * Organizations.
     *
     * If the Clerk instance has organizations switched on, every session
     * carries a "choose-organization" task until the user joins one, and
     * Clerk reports that session as `pending`. auth() treats pending as
     * signed out by default, so the whole app decided nobody was ever signed
     * in: activation bounced back to the sign-in form, which then refused
     * with "You're already signed in."
     *
     * Churches are our own Organization rows, created by provisionUser for
     * every account, so a Clerk-side organization task means nothing here and
     * a pending session is a real one.
     */
    const { userId } = await auth({ treatPendingAsSignedOut: false })
    return userId ?? null
  } catch (err) {
    /*
     * Next signals "this route cannot be static" by throwing. Catching that
     * would tell the caller nobody is signed in AND rob Next of the signal, so
     * a route that reads the session could be prerendered as though it never
     * did. Hand it straight back.
     */
    if (err instanceof Error && /Dynamic server usage|DYNAMIC_SERVER_USAGE/.test(err.message)) throw err

    /*
     * Do not swallow this silently.
     *
     * A missing clerkMiddleware() makes auth() throw on every render, and the
     * app then believes nobody is ever signed in — activation bounces back to
     * the sign-in form, which Clerk refuses because a session already exists.
     * That took far too long to find behind a bare `catch {}`.
     */
    console.error('auth: could not read the Clerk session.', err)
    return null
  }
}

/** Resolves the signed-in user, creating the local mirror row on first sight. */
export async function currentUser(): Promise<User | null> {
  const clerkId = await clerkUserId()

  if (clerkId) {
    const existing = await prisma.user.findUnique({ where: { clerkId } })
    if (existing) return existing
    // The webhook usually creates this row; a first request that beats the
    // webhook should still work rather than 500.
    const { currentUser: clerkCurrentUser } = await import('@clerk/nextjs/server')
    /*
     * The same pending-session opt-out as auth() above, and it matters more
     * here than it looks.
     *
     * Clerk's currentUser() wraps auth() and defaults to signed-out for a
     * pending session, so without this the provisioning below is unreachable:
     * the mirror row is never created, the lookup above misses again on every
     * later request, and the account is stuck outside the app for good. That
     * is precisely why one test account worked and a real one did not — the
     * test account already had a row, written by the device sign-in, and
     * returned before this line was ever reached.
     */
    const profile = await clerkCurrentUser({ treatPendingAsSignedOut: false })
    const email = profile?.emailAddresses[0]?.emailAddress
    if (!email) return null
    return provisionUser({
      clerkId,
      email,
      name: [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || null,
      imageUrl: profile?.imageUrl ?? null
    })
  }

  if (clerkConfigured() || isProduction()) return null

  // Development fallback.
  const jar = await cookies()
  const email = jar.get(DEV_COOKIE)?.value
  if (!email) return null
  return prisma.user.findUnique({ where: { email } })
}

export async function requireUser(): Promise<User> {
  const user = await currentUser()
  if (!user) throw new AuthError('Sign in to continue.')
  return user
}

/**
 * Creates a user together with the organization that owns their subscription.
 * A solo user still gets an organization so billing has exactly one shape.
 */
export async function provisionUser(input: {
  clerkId: string
  email: string
  name?: string | null
  imageUrl?: string | null
}): Promise<User> {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.upsert({
      where: { clerkId: input.clerkId },
      update: { email: input.email, name: input.name ?? undefined, imageUrl: input.imageUrl ?? undefined },
      create: {
        clerkId: input.clerkId,
        email: input.email,
        name: input.name ?? null,
        imageUrl: input.imageUrl ?? null
      }
    })

    const membership = await tx.membership.findFirst({ where: { userId: user.id } })
    if (membership) return user

    const handle = input.email.split('@')[0].replace(/[^a-z0-9]+/gi, '-').toLowerCase()
    const org = await tx.organization.create({
      data: {
        name: input.name ? `${input.name}'s church` : handle,
        // Slugs are unique; suffix with the Clerk id so two people with the
        // same local-part cannot collide on sign-up.
        slug: `${handle || 'church'}-${input.clerkId.slice(-8).toLowerCase()}`,
        subscription: {
          create: {
            plan: 'FREE',
            status: 'ACTIVE',
            period: 'MONTHLY',
            // Free never actually renews, but the column is non-null and the
            // usage rollups key off it, so it needs a real horizon.
            currentPeriodEnd: freePeriodEnd()
          }
        }
      }
    })
    await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } })
    return user
  })
}

/** Dev-only: signs the local fallback identity in. Never reachable in prod. */
export async function devSignIn(email: string): Promise<void> {
  if (clerkConfigured() || isProduction()) throw new AuthError('Not available.', 404)
  const jar = await cookies()
  jar.set(DEV_COOKIE, email, { httpOnly: true, sameSite: 'lax', path: '/' })
}

export async function devSignOut(): Promise<void> {
  const jar = await cookies()
  jar.delete(DEV_COOKIE)
}
