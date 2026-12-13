/**
 * Gateway helpers: tokens, entitlement snapshots and usage.
 *
 * The desktop app's gates are advisory — they decide what its UI offers. This
 * is where entitlement is actually enforced, because everything running on the
 * operator's machine can be edited.
 */
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { prisma } from './db'
import { planForSubscription } from './plan-catalog'
import { publicPlan, windowEnd, windowStart, type PlanId, type PublicPlan } from './plans'
import type { Prisma } from '@prisma/client'

/** How long a device-authorization code stays claimable. */
export const DEVICE_CODE_TTL_MS = 10 * 60_000
/** How long a refresh token lives before the device must sign in again. */
export const REFRESH_TTL_MS = 180 * 86_400_000
/** Access tokens are short: a leaked one should stop working quickly. */
export const ACCESS_TTL_S = 15 * 60

/**
 * The most a single usage report may claim.
 *
 * Far past any allowance a tier sells (Pro's 40,000 credits and 216,000
 * seconds of transcription when it was set), so a real report — even a long
 * offline stretch — is never touched, while a value that could overflow the
 * column is. Seconds for transcription, credits for AI. Fixed rather than read
 * from the tiers: it guards the column, not the plan.
 */
const MAX_REPORT = 10 * 40_000 * 60

/** Ambiguous characters are omitted: this gets read aloud across a room. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

export const randomToken = (): string => randomBytes(32).toString('base64url')

export function userCode(): string {
  let out = ''
  for (let i = 0; i < 8; i++) {
    if (i === 4) out += '-'
    out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  }
  return out
}

/* ------------------------------------------------------------- responses */

/**
 * `cache` stays no-store unless a route says otherwise: nearly everything here
 * is one account's state, which no shared cache may hold.
 */
export const json = (body: unknown, status = 200, cache = 'no-store'): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      // The desktop app calls these from a file:// origin, which sends
      // Origin: null. Nothing here is cookie-authenticated, so a wildcard is
      // safe and credentials stay off.
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'cache-control': cache
    }
  })

export const fail = (error: string, status = 400): Response => json({ ok: false, error }, status)

export const preflight = (): Response => json({ ok: true })

/* ---------------------------------------------------------------- tokens */

export interface Session {
  userId: string
  organizationId: string
  deviceId: string
}

/**
 * Access tokens are opaque and stored hashed alongside their session, rather
 * than being JWTs. That keeps revocation immediate: signing a device out from
 * the workspace has to stop it mid-service, and a stateless token cannot.
 */
export async function issueAccess(sessionId: string): Promise<{ token: string; expiresIn: number }> {
  const token = randomToken()
  await prisma.deviceSession.update({
    where: { id: sessionId },
    data: {
      lastUsedAt: new Date(),
      accessHash: sha256(token),
      accessExpiresAt: new Date(Date.now() + ACCESS_TTL_S * 1000)
    }
  })
  return { token, expiresIn: ACCESS_TTL_S }
}

export async function sessionFromRequest(req: Request): Promise<Session | null> {
  const header = req.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return null

  const session = await prisma.deviceSession.findUnique({ where: { accessHash: sha256(token) } })
  if (!session) return null

  // Revoked in the workspace, or simply old: either way it stops working now.
  if (session.revokedAt || session.expiresAt < new Date()) return null
  if (!session.accessExpiresAt || session.accessExpiresAt < new Date()) return null

  return { userId: session.userId, organizationId: session.organizationId, deviceId: session.deviceId }
}

/* ----------------------------------------------------------- entitlements */

export interface Entitlements {
  email: string
  /** The tier whose limits apply. Still one of free, standard, pro or scale, as 1.0.7 reads it. */
  plan: PlanId
  active: boolean
  usage: { credits: number; minutes: number; since: string; devices: number }
  /**
   * The full definition of `plan`, even once the tier is no longer offered.
   * Added after 1.0.7, which ignores it; later apps unlock features from it.
   */
  planDetail: PublicPlan
  /** The version /api/v1/plans is serving; an app fetches that list again when it changes. */
  catalogVersion: string
}

/**
 * Reads the entitlement snapshot the desktop app mirrors.
 *
 * Usage is rolled up per window rather than summed from the event log on every
 * call: a church running weekly services accumulates a lot of events, and this
 * is on the path of every app launch.
 */
export async function entitlements(session: Session): Promise<Entitlements> {
  const org = await prisma.organization.findUnique({
    where: { id: session.organizationId },
    include: { subscription: true }
  })
  const user = await prisma.user.findUnique({ where: { id: session.userId } })

  const { plan, active, catalog } = await planForSubscription(org?.subscription)
  const limits = plan.limits

  const creditStart = windowStart(limits.creditPeriod)
  const minuteStart = windowStart(limits.minutePeriod)

  const [credits, minutes, devices] = await Promise.all([
    prisma.usagePeriod.findFirst({
      where: { organizationId: session.organizationId, kind: 'AI_CREDIT', periodStart: creditStart }
    }),
    prisma.usagePeriod.findFirst({
      where: { organizationId: session.organizationId, kind: 'TRANSCRIPTION', periodStart: minuteStart }
    }),
    prisma.device.count({ where: { organizationId: session.organizationId, revokedAt: null } })
  ])

  return {
    email: user?.email ?? '',
    plan: plan.id,
    active,
    usage: {
      credits: credits?.used ?? 0,
      // Transcription is metered in seconds and reported in minutes.
      minutes: Math.round(((minutes?.used ?? 0) / 60) * 100) / 100,
      since: creditStart.toISOString(),
      devices
    },
    planDetail: publicPlan(plan),
    catalogVersion: catalog.version
  }
}

/**
 * Adds consumption to the current window.
 *
 * `clientEventId` makes this idempotent: a device that retries after a dropped
 * response must not be charged twice.
 */
export async function recordUsage(
  session: Session,
  kind: 'AI_CREDIT' | 'TRANSCRIPTION',
  quantity: number,
  clientEventId: string,
  source?: string
): Promise<void> {
  if (!Number.isFinite(quantity) || quantity <= 0) return

  /*
   * Bound it, do not reject it.
   *
   * The quantity is whatever a device sent. A value past what the column holds
   * used to raise a 500, and the app reads anything that is not an auth
   * failure as a network problem — so it keeps the usage pending and resends
   * the same poisoned number forever, never syncing again.
   *
   * Clamping charges the ceiling instead of the nonsense, and the report is
   * accepted so the device can move on. Anything at this size is not real
   * usage, so it is logged rather than passed over in silence.
   */
  if (quantity > MAX_REPORT) {
    console.warn(
      `usage: clamped an implausible ${kind} report of ${quantity} from device ${session.deviceId}`
    )
    quantity = MAX_REPORT
  }

  const org = await prisma.organization.findUnique({
    where: { id: session.organizationId },
    include: { subscription: true }
  })
  const { plan } = await planForSubscription(org?.subscription)
  const limits = plan.limits
  const period = kind === 'AI_CREDIT' ? limits.creditPeriod : limits.minutePeriod
  const start = windowStart(period)
  const end = windowEnd(period)
  const allowance = kind === 'AI_CREDIT' ? limits.aiCredits : limits.cloudMinutes * 60

  try {
    await prisma.$transaction(async (tx) => {
      await tx.usageEvent.create({
        data: {
          organizationId: session.organizationId,
          userId: session.userId,
          deviceId: session.deviceId,
          kind,
          quantity: Math.round(quantity),
          source: source ?? null,
          clientEventId,
          occurredAt: new Date()
        }
      })

      await tx.usagePeriod.upsert({
        where: {
          organizationId_kind_periodStart: {
            organizationId: session.organizationId,
            kind,
            periodStart: start
          }
        },
        update: { used: { increment: Math.round(quantity) } },
        create: {
          organizationId: session.organizationId,
          kind,
          periodStart: start,
          periodEnd: end,
          used: Math.round(quantity),
          allowance: Number.isFinite(allowance) ? allowance : 2_000_000_000
        }
      })
    })
  } catch (err) {
    // A duplicate clientEventId is the retry case and is not an error.
    if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') return
    throw err
  }
}

/** Whether the account may spend more of a metered allowance right now. */
export async function withinAllowance(
  session: Session,
  kind: 'AI_CREDIT' | 'TRANSCRIPTION'
): Promise<{ ok: boolean; used: number; allowance: number }> {
  const ent = await entitlements(session)
  const limits = ent.planDetail.limits
  const used = kind === 'AI_CREDIT' ? ent.usage.credits : ent.usage.minutes
  const allowance = kind === 'AI_CREDIT' ? limits.aiCredits : limits.cloudMinutes
  return { ok: used < allowance, used, allowance }
}

/* ------------------------------------------------------ device activation */

/** Maps whatever the app reports onto the schema's enum. */
/** A platform as an app sent it, or null when it sent none the site knows. */
const devicePlatform = (raw: string | null | undefined): 'MACOS' | 'WINDOWS' | 'LINUX' | null => {
  const v = (raw ?? '').trim().toUpperCase()
  if (v === 'MACOS' || v === 'MAC' || v === 'DARWIN') return 'MACOS'
  if (v === 'LINUX') return 'LINUX'
  if (v === 'WINDOWS' || v === 'WIN32') return 'WINDOWS'
  return null
}

/** What a version string must look like to be kept. */
const APP_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/

export interface ActivateInput {
  organizationId: string
  userId: string
  installId: string
  deviceName: string
  /** As the app sent it; empty when it sent none (the browser sign-in before 1.0.11). */
  platform: string
  appVersion: string
}

/**
 * Registers a device against an organization and issues its refresh token.
 *
 * Shared by both ways in: the browser-approved device code, and the in-app
 * sign-in that exchanges a Clerk session. The plan's device cap has to be
 * enforced here rather than in either caller — this is the moment an extra
 * machine would start drawing on the account's allowance, and the desktop app
 * cannot be trusted to count for us.
 *
 * Returns null when the cap is already reached, so the caller can answer in
 * its own shape.
 */
export async function activateDevice(
  input: ActivateInput
): Promise<{ refreshToken: string; deviceId: string } | { error: string }> {
  const { organizationId, userId, installId } = input

  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    include: { subscription: true }
  })
  /*
   * Cap on the EFFECTIVE plan, not the billed one.
   *
   * A past-due Pro subscription still reads PRO in the plan column, and this
   * was the one place that trusted it — /api/v1/me and the allowance checks
   * both resolve through planForSubscription. So an account whose card had
   * failed was told it was on Free, and still kept three device seats. A seat
   * is what draws on the allowance, so the two have to agree.
   */
  const { plan } = await planForSubscription(org?.subscription)
  const limit = plan.limits.devices

  const existing = await prisma.device.findUnique({
    where: { organizationId_installId: { organizationId, installId } }
  })

  if (!existing || existing.revokedAt) {
    const active = await prisma.device.count({ where: { organizationId, revokedAt: null } })
    if (active >= limit) {
      return {
        error: `Your ${plan.name} plan covers ${limit} device${limit === 1 ? '' : 's'}. Sign one out in the workspace, or upgrade.`
      }
    }
  }

  /*
   * The platform and version, from the app or else from the copy's check-in.
   *
   * The browser sign-in sent neither before 1.0.11, so every computer signed
   * in that way was listed as Windows with no version: a MacBook among them.
   * The check-in has carried both since 1.0.2, under the same install id.
   */
  let platform = devicePlatform(input.platform)
  let appVersion = APP_VERSION.test(input.appVersion.trim()) ? input.appVersion.trim() : ''
  if (!platform || !appVersion) {
    const seen = await prisma.install.findUnique({ where: { id: installId }, select: { platform: true, appVersion: true } }).catch(() => null)
    platform = platform ?? seen?.platform ?? null
    appVersion = appVersion || seen?.appVersion || ''
  }

  const device = await prisma.device.upsert({
    where: { organizationId_installId: { organizationId, installId } },
    update: {
      name: input.deviceName,
      ...(platform ? { platform } : {}),
      ...(appVersion ? { appVersion } : {}),
      lastSeenAt: new Date(),
      revokedAt: null
    },
    create: {
      organizationId,
      userId,
      installId,
      name: input.deviceName,
      platform: platform ?? 'WINDOWS',
      appVersion
    }
  })

  const refreshToken = randomToken()
  await prisma.deviceSession.create({
    data: {
      organizationId,
      userId,
      deviceId: device.id,
      hashedToken: sha256(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS)
    }
  })

  return { refreshToken, deviceId: device.id }
}
