/**
 * Signing a device in from inside the app.
 *
 * The device-code flow (authorize → token) sends the operator to a browser.
 * That is the right answer for a shared media-desk machine, but it is a lot of
 * ceremony for someone who just wants to type their own email and password on
 * their own laptop. This is the other way in: the app authenticates against
 * Clerk directly, and hands the resulting session token here to be traded for
 * a device refresh token.
 *
 * The session token is the only thing trusted. It is a short-lived JWT signed
 * by Clerk, verified here against Clerk's keys — the app never sends us a
 * password, and a replayed token dies with the JWT's own expiry.
 */
import { verifyToken, createClerkClient } from '@clerk/backend'
import { prisma } from '@/lib/db'
import { provisionUser } from '@/lib/auth'
import { activateDevice, fail, json, preflight } from '@/lib/gateway'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.CLERK_SECRET_KEY
  if (!secret) return fail('This deployment has no authentication configured.', 503)

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail('Expected a JSON body.')
  }

  const sessionToken = String(body.sessionToken ?? '').trim()
  const installId = String(body.installId ?? '').trim()
  if (!sessionToken) return fail('sessionToken is required.')
  if (!installId) return fail('installId is required.')

  /* Verify, then trust. An unverified token tells us nothing at all. */
  let clerkUserId: string
  try {
    const claims = await verifyToken(sessionToken, { secretKey: secret })
    clerkUserId = String(claims.sub ?? '')
    if (!clerkUserId) return fail('That sign-in token carries no subject.', 401)
  } catch {
    // Deliberately vague: a bad signature and an expired token are the same
    // answer to a caller, and the difference only helps someone probing.
    return fail('That sign-in could not be verified. Sign in again from the app.', 401)
  }

  /* The session JWT does not carry an email, so ask Clerk who this is. */
  let email = ''
  let name: string | null = null
  let imageUrl: string | null = null
  try {
    const clerk = createClerkClient({ secretKey: secret })
    const user = await clerk.users.getUser(clerkUserId)
    email =
      user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress ??
      user.emailAddresses[0]?.emailAddress ??
      ''
    name = [user.firstName, user.lastName].filter(Boolean).join(' ') || null
    imageUrl = user.imageUrl ?? null
  } catch {
    return fail('Could not read your account details. Try again shortly.', 502)
  }
  if (!email) return fail('That account has no email address on file.', 409)

  /* First sign-in on a fresh account can arrive before the Clerk webhook has
     created the rows, so provision rather than assume they exist. */
  const user = await provisionUser({ clerkId: clerkUserId, email, name, imageUrl })
  const membership = await prisma.membership.findFirst({ where: { userId: user.id } })
  if (!membership) return fail('That account is not attached to a church yet.', 409)

  const result = await activateDevice({
    organizationId: membership.organizationId,
    userId: user.id,
    installId,
    deviceName: String(body.deviceName ?? 'AutoSermon'),
    platform: String(body.platform ?? 'WINDOWS'),
    appVersion: String(body.appVersion ?? '')
  })

  if ('error' in result) return fail(result.error, 409)
  return json({ ok: true, refreshToken: result.refreshToken, deviceId: result.deviceId })
}
