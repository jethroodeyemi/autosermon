/**
 * Device authorization, step 1.
 *
 * The desktop app posts what it knows about itself and gets back a short code
 * to display plus a secret it alone holds. Nothing is bound to an account yet:
 * that happens when a signed-in browser approves the short code.
 */
import { prisma } from '@/lib/db'
import { DEVICE_CODE_TTL_MS, fail, json, preflight, randomToken, userCode } from '@/lib/gateway'
import type { DevicePlatform } from '@prisma/client'

export const runtime = 'nodejs'

const PLATFORMS: Record<string, DevicePlatform> = {
  darwin: 'MACOS',
  macos: 'MACOS',
  mac: 'MACOS',
  win32: 'WINDOWS',
  windows: 'WINDOWS',
  linux: 'LINUX'
}

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail('Expected a JSON body.')
  }

  const deviceName = String(body.deviceName ?? '').trim().slice(0, 80) || 'AutoSermon'
  const installId = String(body.installId ?? body.deviceId ?? '').trim().slice(0, 100)
  if (!installId) return fail('installId is required so the device can be recognised again.')

  const platform = PLATFORMS[String(body.platform ?? '').toLowerCase()] ?? null
  const appVersion = String(body.appVersion ?? '').trim().slice(0, 32) || null

  // Housekeeping on the way past: expired grants are never claimable, and
  // leaving them accumulating would keep short codes in circulation.
  await prisma.deviceCode.deleteMany({ where: { expiresAt: { lt: new Date() } } })

  const deviceCode = randomToken()
  const code = userCode()
  const expiresAt = new Date(Date.now() + DEVICE_CODE_TTL_MS)

  await prisma.deviceCode.create({
    data: { deviceCode, userCode: code, deviceName, installId, platform, appVersion, expiresAt }
  })

  const base = process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin

  return json({
    ok: true,
    deviceCode,
    userCode: code,
    // Prefilled so the operator confirms rather than transcribes; the code is
    // shown on the page either way in case they opened it on another machine.
    verificationUrl: `${base}/activate?code=${encodeURIComponent(code)}`,
    expiresIn: Math.floor(DEVICE_CODE_TTL_MS / 1000),
    interval: 3
  })
}
