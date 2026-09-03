/**
 * Clerk webhook receiver.
 *
 * Clerk owns credentials; this app owns entitlements, so the two need to agree
 * on who exists. Webhooks keep the local mirror current for updates and
 * deletions.
 *
 * Deliberately NOT load-bearing for sign-in: `currentUser()` provisions a
 * missing user on first sight, so a webhook that is unconfigured, delayed, or
 * unreachable (localhost during development) never blocks anyone from using
 * their account. That also means this endpoint is safe to add later.
 */
import { NextResponse } from 'next/server'
import { Webhook } from 'svix'
import { prisma } from '@/lib/db'
import { provisionUser } from '@/lib/auth'

export const runtime = 'nodejs'

interface ClerkUserEvent {
  id: string
  email_addresses?: Array<{ id: string; email_address: string }>
  primary_email_address_id?: string | null
  first_name?: string | null
  last_name?: string | null
  image_url?: string | null
}

const primaryEmail = (data: ClerkUserEvent): string | null => {
  const list = data.email_addresses ?? []
  const primary = list.find((e) => e.id === data.primary_email_address_id) ?? list[0]
  return primary?.email_address ?? null
}

const fullName = (data: ClerkUserEvent): string | null =>
  [data.first_name, data.last_name].filter(Boolean).join(' ') || null

export async function POST(req: Request): Promise<NextResponse> {
  const secret = process.env.CLERK_WEBHOOK_SECRET
  if (!secret) {
    // Say so plainly rather than accepting unverified payloads: an unsigned
    // webhook endpoint would let anyone create or delete accounts.
    return NextResponse.json(
      { ok: false, error: 'CLERK_WEBHOOK_SECRET is not configured on this deployment.' },
      { status: 503 }
    )
  }

  const payload = await req.text()
  const headers = {
    'svix-id': req.headers.get('svix-id') ?? '',
    'svix-timestamp': req.headers.get('svix-timestamp') ?? '',
    'svix-signature': req.headers.get('svix-signature') ?? ''
  }
  if (!headers['svix-id'] || !headers['svix-signature']) {
    return NextResponse.json({ ok: false, error: 'Missing Svix signature headers.' }, { status: 400 })
  }

  let event: { type: string; data: ClerkUserEvent }
  try {
    event = new Webhook(secret).verify(payload, headers) as typeof event
  } catch {
    return NextResponse.json({ ok: false, error: 'Signature verification failed.' }, { status: 401 })
  }

  try {
    switch (event.type) {
      case 'user.created':
      case 'user.updated': {
        const email = primaryEmail(event.data)
        if (!email) break
        await provisionUser({
          clerkId: event.data.id,
          email,
          name: fullName(event.data),
          imageUrl: event.data.image_url ?? null
        })
        break
      }

      case 'user.deleted': {
        // Cascades take the memberships, devices and usage events with it.
        await prisma.user.deleteMany({ where: { clerkId: event.data.id } })
        break
      }

      default:
        // Unsubscribed event types are acknowledged rather than retried.
        break
    }
  } catch (err) {
    // A 500 makes Svix retry, which is what we want for a transient DB error.
    const message = err instanceof Error ? err.message : 'Unhandled webhook error.'
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}

/** Lets the Svix dashboard's "test endpoint" reachability probe succeed. */
export function GET(): NextResponse {
  return NextResponse.json({ ok: true, endpoint: 'clerk-webhook' })
}
