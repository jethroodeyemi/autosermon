/**
 * The daily check-in: how many copies of AutoSermon are in use, signed in or not.
 *
 * Once a day an installed copy tells the site it exists: the random id it made
 * on first run (the same one a signed-in computer is listed by), the app
 * version, the operating system, and where it was installed from. The site
 * works out the country from the connection and keeps no address. Nothing from
 * the library, the services, the transcripts or the account goes with it.
 * Settings › Account turns it off, and the privacy notice says all of this.
 *
 * Only an installed copy checks in. A development run and the test harness
 * never do, so no test can count itself as a church.
 *
 * It is the quietest thing in the app: twenty seconds after launch, so it is
 * never part of starting up, then an hourly glance at whether a day has passed.
 * A failure is logged and forgotten; it is tried again the next day.
 */
import { app } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { log } from '../log'
import type { ServiceContext, ServiceModule } from '../context'
import type { Settings } from '../../shared/types'

export const CHECK_IN_EVERY_MS = 24 * 60 * 60 * 1000
const FIRST_AFTER_MS = 20_000
const LOOK_EVERY_MS = 60 * 60 * 1000
const TIMEOUT_MS = 10_000

/** Where this copy came from. */
export type InstallSource = 'store' | 'portable' | 'website'

/** What a check-in says, all of it. */
export interface CheckInPayload {
  installId: string
  version: string
  platform: NodeJS.Platform
  arch: string
  source: InstallSource
  channel: Settings['version_channel']
  signedIn: boolean
}

/** The Microsoft Store's copy, the portable .exe, or an installer from the website (dmg, setup, AppImage). */
export const installSource = (proc: { windowsStore?: boolean; env: NodeJS.ProcessEnv } = process): InstallSource => {
  if (proc.windowsStore === true) return 'store'
  if (proc.env.PORTABLE_EXECUTABLE_DIR) return 'portable'
  return 'website'
}

/**
 * Whether a day has passed since the last check-in.
 *
 * A clock set backwards (a last check-in "in the future") counts as due, or a
 * machine whose date was once wrong would never check in again.
 */
export const checkInDue = (last: number | null, now: number): boolean =>
  last === null || !Number.isFinite(last) || last > now || now - last >= CHECK_IN_EVERY_MS

/** Whether this run may check in at all. */
export const mayCheckIn = (settings: Settings, packaged: boolean, env: NodeJS.ProcessEnv): boolean =>
  packaged && settings.account.checkIn !== false && env.AUTOSERMON_NO_CHECKIN !== '1' && !!settings.account.deviceId

export const checkInPayload = (settings: Settings, signedIn: boolean): CheckInPayload => ({
  installId: settings.account.deviceId,
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  source: installSource(),
  channel: settings.version_channel,
  signedIn
})

let timer: ReturnType<typeof setTimeout> | null = null
let looking: ReturnType<typeof setInterval> | null = null
let inFlight = false

const stampFile = (ctx: ServiceContext): string => join(ctx.paths.root, 'checkin.json')

/** When this copy last checked in, from a file of its own: a settings write would repaint the app. */
const lastCheckIn = async (ctx: ServiceContext): Promise<number | null> => {
  try {
    const raw = JSON.parse(await readFile(stampFile(ctx), 'utf8')) as { at?: unknown }
    return typeof raw.at === 'number' ? raw.at : null
  } catch {
    return null
  }
}

const checkIn = async (ctx: ServiceContext): Promise<void> => {
  if (inFlight) return
  const settings = ctx.settings()
  if (!mayCheckIn(settings, app.isPackaged, process.env)) return
  const now = Date.now()
  if (!checkInDue(await lastCheckIn(ctx), now)) return

  const account = ctx.services.account
  const gateway = account?.gateway()
  if (!gateway) return
  inFlight = true
  try {
    const signedIn = account?.state().signedIn === true
    const res = await fetch(`${gateway}/api/v1/installs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(checkInPayload(settings, signedIn)),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!res.ok) {
      log.warn(`checkin: the site answered ${res.status}`)
      return
    }
    await writeFile(stampFile(ctx), JSON.stringify({ at: now }))
  } catch (err) {
    log.info(`checkin: not sent (${err instanceof Error ? err.message : String(err)})`)
  } finally {
    inFlight = false
  }
}

const checkinModule: ServiceModule = {
  name: 'checkin',
  register(ctx) {
    if (!app.isPackaged) return
    timer = setTimeout(() => {
      timer = null
      void checkIn(ctx)
      looking = setInterval(() => void checkIn(ctx), LOOK_EVERY_MS)
    }, FIRST_AFTER_MS)
  },
  dispose() {
    if (timer) clearTimeout(timer)
    if (looking) clearInterval(looking)
    timer = null
    looking = null
  }
}

export default checkinModule
