/**
 * Development-only sign-in.
 *
 * Refused outright in production and whenever Clerk is configured — a build
 * that shipped with this live would hand every visitor the same account. It
 * provisions on first use so a fresh database is usable immediately.
 */
import { clerkConfigured, devSignIn, isProduction, provisionUser } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const runtime = 'nodejs'

export async function POST(req: Request): Promise<Response> {
  if (isProduction() || clerkConfigured()) {
    return Response.json({ ok: false, error: 'Not available.' }, { status: 404 })
  }

  let email = ''
  try {
    const body = (await req.json()) as { email?: unknown }
    email = String(body.email ?? '').trim().toLowerCase()
  } catch {
    return Response.json({ ok: false, error: 'Expected a JSON body.' }, { status: 400 })
  }

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return Response.json({ ok: false, error: 'That email address looks wrong.' }, { status: 400 })
  }

  const existing = await prisma.user.findUnique({ where: { email } })
  if (!existing) {
    await provisionUser({ clerkId: `dev_${Buffer.from(email).toString('hex').slice(0, 24)}`, email })
  }

  await devSignIn(email)
  return Response.json({ ok: true })
}
