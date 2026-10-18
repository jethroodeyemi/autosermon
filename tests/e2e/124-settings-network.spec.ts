/**
 * Settings → Network.
 *
 * Each test drives the control the way an operator does (a click, a typed
 * value, a key) and asserts what it does underneath: the local server really
 * listening or not, the setting main holds, what the clipboard or the shell was
 * handed, which sync peers are kept. The shared helpers are in settings-kit.ts.
 *
 * Ports 20150-20154 are this spec's.
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { launch, invoke, type Harness } from './helpers'
import {
  button,
  card,
  clearClipboard,
  clipboardText,
  dialog,
  enter,
  failIpc,
  flip,
  numberRow,
  openPage,
  recordShell,
  rowOf,
  setting,
  shellCalls,
  spyIpc,
  toast
} from './settings-kit'

interface ServerState {
  running: boolean
  port: number
  url: string | null
  addresses: string[]
  remoteUrl: string | null
  mediaUrl: string | null
  apiUrl: string | null
  sync: { peers: Array<{ entry: string; connected: boolean }> }
}

const PORT = 20150
const RESTART_PORT = 20151
const AUTO_PORT = 20152
const PEER_PORT = 20153
const BUSY_PORT = 20154

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await spyIpc(h, ['server:scan'])
})

test.afterAll(async () => {
  await h?.close()
})

const state = (): Promise<ServerState> => invoke<ServerState>(h.page, 'server:status')
const patchNetwork = (p: Record<string, unknown>): Promise<unknown> => invoke(h.page, 'settings:patch', { network: p })

/** Whether something answers on the port, asked from outside the app. */
const answers = async (port: number): Promise<boolean> => {
  try {
    return (await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}

/** Every test starts with the server stopped and the network settings at known values. */
test.beforeEach(async () => {
  await invoke(h.page, 'server:stop').catch(() => undefined)
  await patchNetwork({
    port: PORT,
    autoStart: false,
    remote: { pin: '' },
    remoteMedia: { enabled: false, pin: '' },
    syncMode: 'off',
    syncPeers: [],
    api: { enabled: false, token: '' }
  })
  await clearClipboard(h)
  // Another page first, so the Network page starts afresh (it keeps a scan's result while it stays open).
  await openPage(h, 'version')
  await openPage(h, 'network')
})

/* ------------------------------------------------------------ local server */

test.describe('Network → Local server', () => {
  test('Local IP address → Copy puts the address on the clipboard', async () => {
    const [ip] = (await state()).addresses
    test.skip(!ip, 'this computer has no network address')
    await expect(rowOf(card(h.page, 'Local server'), 'Local IP address')).toContainText(ip)

    await button(rowOf(card(h.page, 'Local server'), 'Local IP address'), 'Copy').click()

    await expect.poll(() => clipboardText(h)).toBe(ip)
    await expect(toast(h.page, 'IP address copied.')).toBeVisible()
  })

  test('Start server and Stop server really start and stop the server, and the row says which', async () => {
    const row = rowOf(card(h.page, 'Local server'), 'Server status')
    await expect(row).toContainText('Stopped')
    expect(await answers(PORT)).toBe(false)

    await button(row, 'Start server').click()
    await expect(row).toContainText('Running')
    await expect(toast(h.page, 'Local server started.')).toBeVisible()
    expect((await state()).running).toBe(true)
    await expect.poll(() => answers(PORT)).toBe(true)

    await button(row, 'Stop server').click()
    await expect(row).toContainText('Stopped')
    await expect(toast(h.page, 'Local server stopped.')).toBeVisible()
    expect((await state()).running).toBe(false)
    await expect.poll(() => answers(PORT)).toBe(false)
  })

  test('Start server on a port another program holds says why under the status, and never that it started', async () => {
    const holder = createServer((_, res) => res.end('another program'))
    await new Promise<void>((resolve) => holder.listen(BUSY_PORT, '0.0.0.0', resolve))
    try {
      await patchNetwork({ port: BUSY_PORT })
      const row = rowOf(card(h.page, 'Local server'), 'Server status')

      await button(row, 'Start server').click()

      await expect(row).toContainText('Could not start')
      await expect(row).toContainText(`Port ${BUSY_PORT} is already in use`)
      await expect(toast(h.page, `Port ${BUSY_PORT} is already in use`)).toBeVisible()
      await expect(toast(h.page, 'Local server started.')).toHaveCount(0)
      expect((await state()).running).toBe(false)
    } finally {
      await new Promise<void>((resolve) => holder.close(() => resolve()))
    }

    // Once the port is free, Start server works and the reason goes.
    const row = rowOf(card(h.page, 'Local server'), 'Server status')
    await button(row, 'Start server').click()
    await expect(row).toContainText('Running')
    await expect(row).not.toContainText('already in use')
  })

  test('Server port: a new port waits for Restart server, which moves the running server to it', async () => {
    const local = card(h.page, 'Local server')
    await button(rowOf(local, 'Server status'), 'Start server').click()
    await expect.poll(() => answers(PORT)).toBe(true)

    await enter(numberRow(h.page, 'Server port', 1024, 65535), String(RESTART_PORT))

    await expect.poll(() => setting<number>(h, 'network.port')).toBe(RESTART_PORT)
    await expect(local).toContainText(`Still on port ${PORT} until the server restarts`)
    expect(await answers(PORT), 'still the old port until the restart').toBe(true)
    expect(await answers(RESTART_PORT)).toBe(false)

    await button(local, 'Restart server').click()

    await expect(toast(h.page, 'Local server restarted.')).toBeVisible()
    await expect(local).not.toContainText('until the server restarts')
    expect((await state()).port).toBe(RESTART_PORT)
    await expect.poll(() => answers(RESTART_PORT)).toBe(true)
    expect(await answers(PORT)).toBe(false)
  })

  test('Server port: with the server stopped there is no restart note, and a typed port is held to 1024-65535', async () => {
    const field = numberRow(h.page, 'Server port', 1024, 65535)

    await enter(field, '31000')
    await expect.poll(() => setting<number>(h, 'network.port')).toBe(31_000)
    await expect(button(h.page, 'Restart server')).toHaveCount(0)

    await enter(field, '80')
    await expect.poll(() => setting<number>(h, 'network.port')).toBe(1024)
    await enter(field, '99999')
    await expect.poll(() => setting<number>(h, 'network.port')).toBe(65_535)
  })

  test('Start with AutoSermon: the server is up at the next launch when on, and not when off', async () => {
    const first = await launch()
    const onDisk = (at: Harness): boolean | undefined => {
      const file = join(at.userData, 'settings.json')
      return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { network?: { autoStart?: boolean } }).network?.autoStart : undefined
    }
    let second: Harness | undefined
    let third: Harness | undefined
    try {
      await invoke(first.page, 'settings:patch', { network: { port: AUTO_PORT, autoStart: false } })
      await openPage(first, 'network')
      expect((await invoke<ServerState>(first.page, 'server:status')).running).toBe(false)
      await flip(first.page, 'Start with AutoSermon')
      await expect.poll(() => setting<boolean>(first, 'network.autoStart')).toBe(true)
      await expect.poll(() => onDisk(first)).toBe(true)
      await first.app.close()

      second = await launch({ userData: first.userData })
      await expect.poll(async () => (await invoke<ServerState>(second!.page, 'server:status')).running, { timeout: 20_000 }).toBe(true)
      expect((await invoke<ServerState>(second.page, 'server:status')).port).toBe(AUTO_PORT)
      await expect.poll(() => answers(AUTO_PORT)).toBe(true)

      await openPage(second, 'network')
      await flip(second.page, 'Start with AutoSermon')
      await expect.poll(() => setting<boolean>(second!, 'network.autoStart')).toBe(false)
      await expect.poll(() => onDisk(second!)).toBe(false)
      await second.app.close()

      third = await launch({ userData: first.userData })
      await third.page.waitForTimeout(1500)
      expect((await invoke<ServerState>(third.page, 'server:status')).running).toBe(false)
      expect(await answers(AUTO_PORT)).toBe(false)
    } finally {
      await (third ?? second ?? first).close().catch(() => undefined)
    }
  })
})

/* ---------------------------------------------------------- remote control */

test.describe('Network → Remote control', () => {
  test('PIN: with none set the page says it is locked, and a PIN too short to use is refused', async () => {
    const remote = card(h.page, 'Remote control')
    const pin = remote.locator('input[title="PIN"]')
    await expect(remote).toContainText('Locked until a PIN is set')

    // Refused where it was typed, and the field says why rather than showing a PIN that is not kept.
    await enter(pin, '12')
    await expect(rowOf(remote, 'PIN')).toContainText('Use 4 to 8 digits')
    await expect(pin).toHaveAttribute('aria-invalid', 'true')
    expect(await setting(h, 'network.remote.pin')).toBe('')
    await expect(remote).toContainText('Locked until a PIN is set')
    // Letters alone are no PIN either: they do not clear one that is set.
    await enter(pin, 'abcd')
    await expect(rowOf(remote, 'PIN')).toContainText('Use 4 to 8 digits')
    expect(await setting(h, 'network.remote.pin')).toBe('')
    // Put right, the message goes.
    await pin.fill('1234')
    await expect(rowOf(remote, 'PIN')).not.toContainText('Use 4 to 8 digits')
    await pin.press('Enter')
    await expect.poll(() => setting<string>(h, 'network.remote.pin')).toBe('1234')
    await enter(pin, '')
    await expect.poll(() => setting<string>(h, 'network.remote.pin')).toBe('')
  })

  test('PIN: only digits are kept, up to 8, and clearing it locks the remote again', async () => {
    const remote = card(h.page, 'Remote control')
    const pin = remote.locator('input[title="PIN"]')

    await enter(pin, '12ab34cd5678901')
    await expect.poll(() => setting<string>(h, 'network.remote.pin')).toBe('12345678')
    await expect(remote).not.toContainText('Locked until a PIN is set')
    await expect(remote).toContainText('Start the local server to reach this page')

    await enter(pin, '')
    await expect.poll(() => setting<string>(h, 'network.remote.pin')).toBe('')
    await expect(remote).toContainText('Locked until a PIN is set')
  })

  test('Remote page and Messages page → Copy put each address on the clipboard', async () => {
    await invoke(h.page, 'server:start')
    const remote = card(h.page, 'Remote control')
    await enter(remote.locator('input[title="PIN"]'), '4321')
    await expect.poll(() => setting<string>(h, 'network.remote.pin')).toBe('4321')
    const { remoteUrl } = await state()
    expect(remoteUrl).toMatch(/\/remote$/)

    await expect(rowOf(remote, 'Remote page')).toContainText(remoteUrl as string)
    await button(rowOf(remote, 'Remote page'), 'Copy').click()
    await expect.poll(() => clipboardText(h)).toBe(remoteUrl)
    await expect(toast(h.page, 'URL copied.').last()).toBeVisible()

    await clearClipboard(h)
    const messages = (remoteUrl as string).replace(/\/remote$/, '/messages')
    await expect(rowOf(remote, 'Messages page')).toContainText(messages)
    await button(rowOf(remote, 'Messages page'), 'Copy').click()
    await expect.poll(() => clipboardText(h)).toBe(messages)
  })
})

/* ------------------------------------------------------------ remote media */

test.describe('Network → Remote media', () => {
  test('Upload page switch turns the page on and off, and its PIN field follows it', async () => {
    const media = card(h.page, 'Remote media')
    await expect(media.locator('input[title="PIN"]')).toBeDisabled()

    await flip(h.page, 'Upload page')
    await expect.poll(() => setting<boolean>(h, 'network.remoteMedia.enabled')).toBe(true)
    await expect(media.locator('input[title="PIN"]')).toBeEnabled()
    await expect(media).toContainText('Start the local server to reach this page')

    await flip(h.page, 'Upload page')
    await expect.poll(() => setting<boolean>(h, 'network.remoteMedia.enabled')).toBe(false)
    await expect(media.locator('input[title="PIN"]')).toBeDisabled()
  })

  test('PIN keeps digits only, up to 8, and may be cleared', async () => {
    await patchNetwork({ remoteMedia: { enabled: true } })
    const pin = card(h.page, 'Remote media').locator('input[title="PIN"]')

    await enter(pin, 'ab12cd345678999')
    await expect.poll(() => setting<string>(h, 'network.remoteMedia.pin')).toBe('12345678')

    await enter(pin, '')
    await expect.poll(() => setting<string>(h, 'network.remoteMedia.pin')).toBe('')
  })

  test('Upload page → Copy puts the upload address on the clipboard', async () => {
    await invoke(h.page, 'server:start')
    await patchNetwork({ remoteMedia: { enabled: true } })
    await expect.poll(async () => (await state()).mediaUrl).toMatch(/\/media$/)
    const { mediaUrl } = await state()
    const media = card(h.page, 'Remote media')
    const shown = media.locator('xpath=.//span[normalize-space(text())="Upload page"][not(ancestor::button)]/ancestor::div[1]').filter({ hasText: mediaUrl as string })

    await button(shown, 'Copy').click()

    await expect.poll(() => clipboardText(h)).toBe(mediaUrl)
    await expect(toast(h.page, 'URL copied.').last()).toBeVisible()
  })
})

/* ------------------------------------------------------------------- scan */

test.describe('Network → Available computers', () => {
  let other: Server

  test.beforeAll(async () => {
    // Another AutoSermon, as far as the scan can tell: it answers the way the real one does.
    other = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(req.url?.startsWith('/healthz') ? JSON.stringify({ app: 'AutoSermon', name: 'Crèche desk' }) : '{}')
    })
    await new Promise<void>((resolve) => other.listen(PEER_PORT, '127.0.0.1', resolve))
    expect((other.address() as AddressInfo).port).toBe(PEER_PORT)
  })

  /** Stops answering, dropping the connections the scan left open. */
  const closeOther = (): Promise<void> =>
    new Promise<void>((resolve) => {
      other.close(() => resolve())
      other.closeAllConnections()
    })

  test.afterAll(async () => {
    await closeOther()
  })

  test('Scan lists the computers it finds, and Scan again looks again', async () => {
    await patchNetwork({ syncPeers: [`127.0.0.1:${PEER_PORT}`] })
    const media = card(h.page, 'Remote media')
    const row = rowOf(media, 'Available computers')

    await button(row, 'Scan').click()

    await expect(row).toContainText('found', { timeout: 60_000 })
    await expect(media.getByText(`http://127.0.0.1:${PEER_PORT}`, { exact: true })).toBeVisible()
    await expect(media).toContainText('Crèche desk')
    await expect(button(row, 'Scan again')).toBeVisible()

    await closeOther()
    await button(row, 'Scan again').click()
    await expect(media.getByText(`http://127.0.0.1:${PEER_PORT}`, { exact: true })).toHaveCount(0, { timeout: 60_000 })
    await new Promise<void>((resolve) => other.listen(PEER_PORT, '127.0.0.1', resolve))
  })

  test('a found computer: Copy puts its address on the clipboard and Open opens it in the browser', async () => {
    await patchNetwork({ syncPeers: [`127.0.0.1:${PEER_PORT}`] })
    await recordShell(h)
    const media = card(h.page, 'Remote media')
    await button(rowOf(media, 'Available computers'), 'Scan').click()
    const url = `http://127.0.0.1:${PEER_PORT}`
    const found = media.getByText(url, { exact: true }).locator('xpath=ancestor::div[1]')
    await expect(found).toBeVisible({ timeout: 60_000 })

    await button(found, 'Copy').click()
    await expect.poll(() => clipboardText(h)).toBe(url)

    await button(found, 'Open').click()
    await expect.poll(async () => (await shellCalls(h)).external).toEqual([`${url}/`])
  })

  test('a found computer: Add peer adds it to the sync peers, and is greyed while it is one', async () => {
    await patchNetwork({ syncPeers: [`127.0.0.1:${PEER_PORT}`] })
    const media = card(h.page, 'Remote media')
    await button(rowOf(media, 'Available computers'), /^Scan/).click()
    const url = `http://127.0.0.1:${PEER_PORT}`
    const found = media.getByText(url, { exact: true }).locator('xpath=ancestor::div[1]')
    await expect(found).toBeVisible({ timeout: 60_000 })
    await expect(button(found, 'Add peer')).toBeDisabled()
    await expect(button(found, 'Add peer')).toHaveAttribute('title', 'Already in the list')

    await patchNetwork({ syncPeers: [] })
    await expect(button(found, 'Add peer')).toBeEnabled()
    await button(found, 'Add peer').click()
    await expect.poll(() => setting<string[]>(h, 'network.syncPeers')).toEqual([url])
    await expect(button(found, 'Add peer')).toBeDisabled()
    await expect(card(h.page, 'Network sync')).toContainText(url)
  })

  test('a scan that fails says so and shows no computers', async () => {
    const media = card(h.page, 'Remote media')
    await failIpc(h, 'server:scan')

    await button(rowOf(media, 'Available computers'), 'Scan').click()

    await expect(toast(h.page, /Scan failed\./)).toBeVisible()
    await expect(rowOf(media, 'Available computers')).toContainText('No servers found')
  })
})

/* ------------------------------------------------------------ network sync */

test.describe('Network → Network sync', () => {
  const sync = () => card(h.page, 'Network sync')

  test('Sync mode: each of Off, Master, Slave and Peer is stored, and a running mode with the server stopped says so', async () => {
    for (const [label, value] of [
      ['Master', 'master'],
      ['Slave', 'slave'],
      ['Peer', 'peer'],
      ['Off', 'off']
    ] as const) {
      await h.page.getByRole('tab', { name: label, exact: true }).click()
      await expect.poll(() => setting<string>(h, 'network.syncMode')).toBe(value)
      if (value === 'off') await expect(sync()).not.toContainText('Start the local server to sync')
      else await expect(sync()).toContainText('Start the local server to sync')
    }
  })

  test('Add peer: an address is added, shown with the state of its link, and survives as typed', async () => {
    await expect(sync()).toContainText('No peers yet')

    await button(sync(), 'Add peer').click()
    await expect(dialog(h.page).getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
    await dialog(h.page).getByRole('textbox').fill('  10.9.9.4:9000  ')
    await dialog(h.page).getByRole('button', { name: 'Add', exact: true }).click()

    await expect.poll(() => setting<string[]>(h, 'network.syncPeers')).toEqual(['10.9.9.4:9000'])
    await expect(sync()).toContainText('10.9.9.4:9000')
    await expect(sync()).toContainText('server stopped')
    await expect(sync()).not.toContainText('No peers yet')

    await h.page.getByRole('tab', { name: 'Master', exact: true }).click()
    await invoke(h.page, 'server:start')
    await expect(sync()).toContainText('waiting to be followed')
    await h.page.getByRole('tab', { name: 'Off', exact: true }).click()
    await expect(sync()).toContainText('sync off')
  })

  test('Add peer refuses what is not an address, a port out of range and an address already listed', async () => {
    await patchNetwork({ syncPeers: ['10.9.9.4'] })
    const add = async (typed: string): Promise<void> => {
      await button(sync(), 'Add peer').click()
      await dialog(h.page).getByRole('textbox').fill(typed)
      await dialog(h.page).getByRole('textbox').press('Enter')
      await expect(dialog(h.page)).toBeHidden()
    }

    await add('not an address')
    await expect(toast(h.page, 'Not a valid address')).toBeVisible()
    await expect(toast(h.page, 'Not a valid address')).toBeHidden({ timeout: 15_000 })
    await add('10.9.9.5:70000')
    await expect(toast(h.page, 'Not a valid address')).toBeVisible()
    // The same computer, spelled another way: no port means the Server port.
    await add(`http://10.9.9.4:${PORT}`)
    await expect(toast(h.page, 'Already in the list')).toBeVisible()

    expect(await setting<string[]>(h, 'network.syncPeers')).toEqual(['10.9.9.4'])
    await add('10.9.9.4:9000')
    await expect.poll(() => setting<string[]>(h, 'network.syncPeers')).toEqual(['10.9.9.4', '10.9.9.4:9000'])
  })

  test('Remove takes out only the peer it is on, even when an older profile lists one twice', async () => {
    await patchNetwork({ syncPeers: ['10.9.9.4', '10.9.9.5', '10.9.9.4'] })
    await expect(sync().locator('button[title="Remove 10.9.9.4"]')).toHaveCount(2)

    await sync().locator('button[title="Remove 10.9.9.4"]').first().click()
    await expect.poll(() => setting<string[]>(h, 'network.syncPeers')).toEqual(['10.9.9.5', '10.9.9.4'])

    await sync().locator('button[title="Remove 10.9.9.5"]').click()
    await expect.poll(() => setting<string[]>(h, 'network.syncPeers')).toEqual(['10.9.9.4'])

    await sync().locator('button[title="Remove 10.9.9.4"]').click()
    await expect.poll(() => setting<string[]>(h, 'network.syncPeers')).toEqual([])
    await expect(sync()).toContainText('No peers yet')
  })
})

/* ---------------------------------------------------------------- HTTP API */

test.describe('Network → HTTP API', () => {
  const api = () => card(h.page, 'HTTP API')

  test('Enable API turns the API on and off, and warns while there is no token', async () => {
    await flip(h.page, 'Enable API')
    await expect.poll(() => setting<boolean>(h, 'network.api.enabled')).toBe(true)
    await expect(api()).toContainText('Generate a token to authorise requests')

    await flip(h.page, 'Enable API')
    await expect.poll(() => setting<boolean>(h, 'network.api.enabled')).toBe(false)
    await expect(api()).not.toContainText('Generate a token to authorise requests')
  })

  test('Base URL → Copy puts the address the API answers on the clipboard', async () => {
    await invoke(h.page, 'server:start')
    await patchNetwork({ api: { enabled: true } })
    await expect.poll(async () => (await state()).apiUrl).toMatch(/\/api\/v1$/)
    const { apiUrl } = await state()
    await expect(rowOf(api(), 'Base URL')).toContainText(apiUrl as string)

    await button(rowOf(api(), 'Base URL'), 'Copy').click()

    await expect.poll(() => clipboardText(h)).toBe(apiUrl)
    await expect(toast(h.page, 'Base URL copied.')).toBeVisible()
  })

  test('Generate asks first; Generate makes a token the API accepts; Token → Copy copies all of it', async () => {
    await invoke(h.page, 'server:start')
    await patchNetwork({ api: { enabled: true } })
    await expect(rowOf(api(), 'Token')).toContainText('Not generated')
    await expect(button(rowOf(api(), 'Token'), 'Copy')).toBeDisabled()
    const status = (token?: string): Promise<number> =>
      fetch(`http://127.0.0.1:${PORT}/api/v1/status`, token ? { headers: { Authorization: `Bearer ${token}` } } : {}).then((r) => r.status)
    expect(await status()).toBe(401)

    await button(rowOf(api(), 'Token'), 'Generate').click()
    await expect(dialog(h.page)).toContainText('Create a token for the HTTP API?')
    await dialog(h.page).getByRole('button', { name: 'Cancel' }).click()
    expect(await setting<string>(h, 'network.api.token')).toBe('')

    await button(rowOf(api(), 'Token'), 'Generate').click()
    await dialog(h.page).getByRole('button', { name: 'Generate', exact: true }).click()

    await expect.poll(() => setting<string>(h, 'network.api.token')).not.toBe('')
    const token = await setting<string>(h, 'network.api.token')
    // 32 random bytes as hex, not two ids.
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    await expect(toast(h.page, 'API token generated.')).toBeVisible()
    await expect(rowOf(api(), 'Token')).toContainText(`${token.slice(0, 8)}…`)
    await expect(api()).not.toContainText('Generate a token to authorise requests')
    expect(await status(token)).toBe(200)

    await button(rowOf(api(), 'Token'), 'Copy').click()
    await expect.poll(() => clipboardText(h)).toBe(token)
    await expect(toast(h.page, 'Token copied.')).toBeVisible()
  })

  test('Regenerate asks first; Cancel keeps the token, Regenerate replaces it and the old one stops working', async () => {
    await invoke(h.page, 'server:start')
    await patchNetwork({ api: { enabled: true, token: 'old-token-for-the-api-test' } })
    const status = (token: string): Promise<number> =>
      fetch(`http://127.0.0.1:${PORT}/api/v1/status`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.status)
    await expect.poll(() => status('old-token-for-the-api-test')).toBe(200)

    await button(rowOf(api(), 'Token'), 'Regenerate').click()
    await expect(dialog(h.page)).toContainText('Apps using the old token will stop working.')
    await dialog(h.page).getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog(h.page)).toBeHidden()
    expect(await setting<string>(h, 'network.api.token')).toBe('old-token-for-the-api-test')

    await button(rowOf(api(), 'Token'), 'Regenerate').click()
    await dialog(h.page).getByRole('button', { name: 'Regenerate', exact: true }).click()

    await expect.poll(() => setting<string>(h, 'network.api.token')).not.toBe('old-token-for-the-api-test')
    const fresh = await setting<string>(h, 'network.api.token')
    expect(fresh.length).toBeGreaterThan(16)
    await expect.poll(() => status('old-token-for-the-api-test')).toBe(401)
    expect(await status(fresh)).toBe(200)
  })

  test('Documentation → Open opens the documentation in the browser', async () => {
    await recordShell(h)

    await button(rowOf(api(), 'Documentation'), 'Open').click()

    await expect.poll(async () => (await shellCalls(h)).external).toEqual(['https://autosermon.app/docs?p=integrations#http-api'])
  })
})
