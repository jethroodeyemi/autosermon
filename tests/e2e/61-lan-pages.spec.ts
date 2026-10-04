/**
 * The four pages a phone or a TV on the church wifi actually opens.
 *
 * They were redesigned to match the web mock, and a redesign is only safe if
 * every control still does what it did. So this drives them in a real browser:
 * the index links where it says it links, the remote moves the live output,
 * the uploader puts a file in the library, and the PIN gate still gates.
 *
 * It also holds the two rules the pages exist under: no request may leave the
 * building, and nothing may be loaded from a CDN — a lot of church buildings
 * have wifi with no route to the internet at all.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { MediaAsset, ProgramState, ServerStatus } from '../../src/shared/types'

let h: Harness
let browser: Browser
let base: string
const PORT = 19_863

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

/** The remote's PIN for this spec. The remote stays locked without one. */
const REMOTE_PIN = '2468'

/** Opens a page and records every request it makes, so leaks are visible. */
async function open(path: string): Promise<{ page: Page; external: string[] }> {
  const page = await browser.newPage()
  const external: string[] = []
  page.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith(base) && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url)
  })
  await page.goto(base + path)
  await page.waitForTimeout(500)
  return { page, external }
}

/** Opens the remote the way a phone does: the PIN first, then the controls. */
async function openRemote(): Promise<{ page: Page; external: string[] }> {
  const opened = await open('/remote')
  await opened.page.fill('input[name="pin"]', REMOTE_PIN)
  await opened.page.locator('button[type="submit"]').click()
  await expect(opened.page.locator('#live'), 'the remote PIN did not open the remote').toBeVisible({ timeout: 10_000 })
  return opened
}

/**
 * A profile signed in on Standard, so the start page links the web display
 * (Free is refused it). The account.json the main process keeps after a
 * gateway sync, so no gateway or token is involved (see spec 32).
 */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-61-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec61@church.test',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

test.beforeAll(async () => {
  h = await launch({ userData: standardProfile() })
  await invoke(h.page, 'settings:patch', {
    network: { port: PORT, remoteMedia: { enabled: true, pin: '' }, remote: { pin: REMOTE_PIN } },
    account: { deviceName: 'Booth Mac' },
    display: { web: { enabled: true } }
  })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)
  base = `http://127.0.0.1:${PORT}`
  browser = await chromium.launch()
  await invoke(h.page, 'program:setLive', true)
})

test.afterAll(async () => {
  await browser?.close()
  await invoke(h?.page, 'server:stop').catch(() => undefined)
  await h?.close()
})

test('serves the library’s media to the browser display', async () => {
  // A 1×1 PNG. On Linux the profile lives under ~/.config, and the server once refused every file for that dot.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-asset-')), 'welcome slide.png')
  writeFileSync(file, png)
  const [asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(asset, 'the picture was not imported').toBeTruthy()

  const res = await fetch(`${base}/asset/${encodeURIComponent(asset.id)}`)
  expect(res.status).toBe(200)
  expect(Buffer.from(await res.arrayBuffer()).equals(png), 'the bytes served are not the file').toBe(true)
  expect((await fetch(`${base}/asset/no-such-asset`)).status).toBe(404)
  await invoke(h.page, 'media:delete', asset.id).catch(() => undefined)
})

test('the index names this machine and links to all three pages', async () => {
  const { page, external } = await open('/')
  expect(external, 'a LAN page must not fetch anything from outside the building').toEqual([])

  await expect(page.locator('body')).toContainText('Booth Mac')

  const links = await page.locator('a.card').evaluateAll((els) =>
    els.map((el) => ({ href: el.getAttribute('href'), text: (el as HTMLElement).innerText }))
  )
  // The messages page between the remote and the uploader is spec 97's.
  expect(links.map((l) => l.href).filter((href) => href !== '/messages')).toEqual(['/display', '/remote', '/media'])
  const text = (href: string): string => links.find((l) => l.href === href)?.text ?? ''
  expect(text('/display')).toContain('Audience display')
  expect(text('/remote')).toContain('Remote control')
  expect(text('/media')).toContain('Upload media')

  // The address a volunteer is meant to type into another device.
  await expect(page.locator('.pill').first()).toContainText(`:${PORT}`)

  // And the links have to work, not merely be spelled right.
  await page.locator('a.card[href="/remote"]').click()
  await page.waitForURL('**/remote')
  await page.close()
})

test('with remote media off the index says so instead of offering a dead link', async () => {
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: false } } })
  const { page } = await open('/')
  expect(await page.locator('a.card[href="/media"]').count(), 'the upload link must not be clickable').toBe(0)
  await expect(page.locator('.card.off')).toContainText('Turn on Upload page')
  await page.close()
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: true } } })
})

test('the remote still drives the live output', async () => {
  const { page, external } = await openRemote()
  expect(external, 'the remote must not reach outside the building').toEqual([])

  await expect(page.locator('#live'), 'the remote never connected').toContainText('Connected', {
    timeout: 10_000
  })

  await invoke(h.page, 'program:show', { type: 'message', text: '61 ON SCREEN' })
  await expect(page.locator('#now'), 'the preview did not follow the program').toContainText('61 ON SCREEN', {
    timeout: 10_000
  })

  await page.locator('#clear').click()
  await expect.poll(async () => (await program()).content, { timeout: 10_000 }).toBeNull()

  await page.locator('#black').click()
  await expect.poll(async () => (await program()).blackout, { timeout: 10_000 }).toBe(true)
  await expect(page.locator('#black'), 'an active blackout must look active').toHaveClass(/lit/)
  await expect(page.locator('#now')).toContainText('BLACKOUT')

  await page.locator('#black').click()
  await expect.poll(async () => (await program()).blackout, { timeout: 10_000 }).toBe(false)
  await page.close()
})

test('the remote timer transport is all three buttons, not just a toggle', async () => {
  const { page } = await openRemote()
  await expect(page.locator('#live')).toContainText('Connected', { timeout: 10_000 })

  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
  await page.locator('#tstart').click()
  await expect.poll(async () => (await invoke<{ running: boolean }>(h.page, 'timer:state')).running, {
    timeout: 10_000
  }).toBe(true)
  await expect(page.locator('#tn')).toContainText('running', { timeout: 10_000 })

  await page.locator('#tpause').click()
  await expect.poll(async () => (await invoke<{ running: boolean }>(h.page, 'timer:state')).running, {
    timeout: 10_000
  }).toBe(false)

  await page.locator('#treset').click()
  await expect.poll(
    async () => (await invoke<{ remaining: number }>(h.page, 'timer:state')).remaining,
    { timeout: 10_000 }
  ).toBe(300)
  await page.close()
})

test('the uploader puts a real file in the library', async () => {
  const { page, external } = await open('/media')
  expect(external, 'the uploader must not reach outside the building').toEqual([])
  await expect(page.locator('.mhead')).toContainText('Booth Mac')

  const dir = mkdtempSync(join(tmpdir(), 'autosermon-lan-'))
  const file = join(dir, '61-upload.png')
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      ),
      Buffer.from('61')
    ])
  )

  const before = (await invoke<MediaAsset[]>(h.page, 'media:list')).length
  await page.setInputFiles('#pick', file)

  await expect(page.locator('.file'), 'the queue row never appeared').toHaveCount(1, { timeout: 10_000 })
  await expect(page.locator('.file .n')).toContainText('61-upload.png')
  await expect(page.locator('.file'), 'the upload never reported success').toHaveClass(/ok/, { timeout: 15_000 })
  await expect(page.locator('#qsum'), 'the queue summary must count what was sent').toContainText('1 of 1')

  await expect
    .poll(async () => (await invoke<MediaAsset[]>(h.page, 'media:list')).length, { timeout: 10_000 })
    .toBe(before + 1)
  await page.close()
})

test('a PIN set on the desk gates the uploader', async () => {
  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: true, pin: '4821' } } })
  const { page } = await open('/media')

  // The PIN screen, not the uploader.
  await expect(page.locator('form.pinbox')).toBeVisible()
  expect(await page.locator('#drop').count(), 'the drop zone must not be reachable unpaired').toBe(0)

  await page.fill('input[name="pin"]', '0000')
  await page.locator('button[type="submit"]').click()
  await page.waitForTimeout(600)
  await expect(page.locator('.err'), 'a wrong PIN must say so').toBeVisible()

  await page.fill('input[name="pin"]', '4821')
  await page.locator('button[type="submit"]').click()
  await expect(page.locator('#drop'), 'the right PIN did not unlock the uploader').toBeVisible({ timeout: 10_000 })
  await page.close()

  await invoke(h.page, 'settings:patch', { network: { remoteMedia: { enabled: true, pin: '' } } })
})

test('an unknown path gets the styled error page, not a stack trace', async () => {
  const { page } = await open('/nothing-here')
  await expect(page.locator('.code')).toContainText('404')
  await page.locator('a.pill').click()
  await page.waitForURL(base + '/')
  await page.close()
})

test('every page is dark, legible and never scrolls sideways on a phone', async () => {
  for (const path of ['/', '/remote', '/media']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.goto(base + path)
    await page.waitForTimeout(600)

    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(bg, `${path} lost its background`).toBe('rgb(5, 5, 5)')

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow, `${path} scrolls sideways on a 390px phone`).toBeLessThanOrEqual(0)
    await page.close()
  }
})

test('the remote preview shows the words on screen, whatever kind they are', async () => {
  const { page } = await openRemote()
  await expect(page.locator('#live')).toContainText('Connected', { timeout: 10_000 })

  // Scripture: the verse text, with the reference under it.
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    ref: 'John 3:16',
    translation: 'KJV',
    verses: [
      {
        ref: 'John 3:16',
        bookIndex: 42,
        book: 'John',
        chapter: 3,
        verse: 16,
        text: 'For God so loved the world',
        translation: 'KJV'
      }
    ]
  })
  await expect(page.locator('#now')).toContainText('For God so loved the world', { timeout: 10_000 })
  await expect(page.locator('#nowk'), 'the reference belongs under the verse').toContainText('JOHN 3:16')

  // A slide keeps its words in text layers, not in a `text` field.
  await invoke(h.page, 'program:show', {
    type: 'slide',
    itemId: 'x',
    slideIndex: 2,
    slide: {
      id: 's1',
      kind: 'text',
      title: 'Verse 1',
      group: 'Verse 1',
      background: { type: 'none', value: '' },
      layers: [
        {
          id: 'l1',
          kind: 'text',
          name: 'Body',
          rect: { x: 0, y: 0, w: 1, h: 1 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          text: 'Amazing grace how sweet the sound',
          style: {},
          highlights: [],
          linkedKey: null
        }
      ],
      transition: { kind: 'none', duration: 0 }
    }
  })
  await expect(page.locator('#now'), 'a slide must show its words, not its label').toContainText(
    'Amazing grace how sweet the sound',
    { timeout: 10_000 }
  )
  await expect(page.locator('#nowct'), 'the deck position belongs in the corner').toContainText('Slide 3')

  await invoke(h.page, 'program:clear')
  await expect(page.locator('#now')).toContainText('Nothing on screen', { timeout: 10_000 })
  await page.close()
})

test('the remote asks for its PIN first, and nothing drives the screens without it', async () => {
  /*
   * The remote clears and blacks out every screen. It used to open for anyone
   * on the church wi-fi who typed the address, and the page itself carried
   * the key the API accepted.
   */
  const { page, external } = await open('/remote')
  expect(external).toEqual([])
  await expect(page.locator('form.pinbox')).toBeVisible()
  expect(await page.content(), 'the PIN page must not carry the remote key').not.toContain('x-autosermon-remote')
  await expect(page.locator('.lbl'), 'a PIN can be up to eight digits').not.toContainText('4-digit')

  await page.fill('input[name="pin"]', '0000')
  await page.locator('button[type="submit"]').click()
  await expect(page.locator('.err'), 'a wrong PIN must say so').toBeVisible({ timeout: 10_000 })
  expect(await page.locator('#live').count(), 'a wrong PIN must not open the remote').toBe(0)
  await page.close()

  const guessed = await fetch(`${base}/api/v1/output/blackout`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-autosermon-remote': 'a-guess' },
    body: '{"on":true}'
  })
  expect(guessed.status).toBe(401)
  expect((await program()).blackout, 'a guessed key blacked out the screens').toBe(false)
})

test('with no remote PIN set the remote stays locked and says how to open it', async () => {
  await invoke(h.page, 'settings:patch', { network: { remote: { pin: '' } } })
  try {
    const { page } = await open('/remote')
    await expect(page.locator('body')).toContainText('Set a remote PIN in Settings → Network on Booth Mac.')
    expect(await page.locator('form.pinbox').count(), 'nothing to unlock with').toBe(0)
    await page.close()

    const index = await open('/')
    await expect(index.page.locator('.card.off').filter({ hasText: 'Remote control' })).toContainText(
      'Set a remote PIN'
    )
    await index.page.close()
  } finally {
    await invoke(h.page, 'settings:patch', { network: { remote: { pin: REMOTE_PIN } } })
  }
})
