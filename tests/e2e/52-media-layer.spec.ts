/**
 * Two layers, the way ProPresenter has them: media below, slide above.
 *
 * A background sent to the output stays up while slides come and go on top of
 * it, and either layer can be taken down without disturbing the other. Media
 * that belongs to a slide is NOT this layer — it travels with the slide, which
 * is the distinction the whole feature turns on.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Background, MediaAsset, ProgramState, ServiceItem } from '../../src/shared/types'

let h: Harness
let asset: MediaAsset

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

test.beforeAll(async () => {
  h = await launch()
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-layer-'))
  const file = join(dir, '52-backdrop.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('52')]))
  ;[asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  expect(asset, 'the fixture media did not import').toBeTruthy()
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

const backdrop = (): Background => ({
  type: 'image',
  value: '',
  assetId: asset.id,
  fit: 'cover'
})

test('the media layer and the slide layer are independent', async () => {
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:showMedia', backdrop())

  let st = await program()
  expect(st.media?.assetId, 'the media layer did not take the background').toBe(asset.id)
  expect(st.content, 'sending media must not put anything on the slide layer').toBeNull()

  await invoke(h.page, 'program:show', {
    type: 'message',
    text: '52 over the top'
  })
  st = await program()
  expect(st.content, 'the slide layer did not take the message').not.toBeNull()
  expect(st.media?.assetId, 'putting a slide up took the background down with it').toBe(asset.id)
})

test('clearing the slide leaves the media, and clearing the media leaves the slide', async () => {
  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', { type: 'message', text: '52 layered' })

  await invoke(h.page, 'program:clearSlide')
  let st = await program()
  expect(st.content, 'Clear slide left the slide up').toBeNull()
  expect(st.media?.assetId, 'Clear slide took the background down too').toBe(asset.id)

  await invoke(h.page, 'program:show', { type: 'message', text: '52 layered again' })
  await invoke(h.page, 'program:clearMedia')
  st = await program()
  expect(st.media, 'Clear media left the background up').toBeNull()
  expect(st.content, 'Clear media took the slide down too').not.toBeNull()
})

test('Clear still means both, because everything that calls it means both', async () => {
  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', { type: 'message', text: '52 both' })

  await invoke(h.page, 'program:clear')
  const st = await program()
  expect(st.content, 'Clear left a slide behind').toBeNull()
  expect(st.media, 'Clear left the media layer up — Shift+X and the LAN API both mean everything').toBeNull()
})

test('a malformed media payload is refused rather than painted', async () => {
  await invoke(h.page, 'program:clear')
  let message = ''
  await invoke(h.page, 'program:showMedia', { type: 'not-a-kind', value: 1 }).catch((err: Error) => {
    message = err.message
  })
  expect(message, 'rubbish reached the media layer without complaint').toBeTruthy()
  expect((await program()).media, 'a refused payload must leave the layer as it was').toBeNull()

  // null is the one non-object it must accept: that is how it is cleared.
  await invoke(h.page, 'program:showMedia', null)
  expect((await program()).media).toBeNull()
})

test('the operator preview paints the media layer under the slide', async () => {
  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', { type: 'message', text: '52 painted' })
  await h.page.waitForTimeout(500)

  const seen = await h.page.evaluate(() => {
    const media = document.querySelector('[data-program-media]')
    const content = document.querySelector('[data-program-content]')
    if (!media || !content) return { hasMedia: !!media, order: -1 }
    // Paint order is DOM order here: nothing sets a z-index.
    const order = media.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : 0
    return { hasMedia: true, order }
  })
  expect(seen.hasMedia, 'the preview is not painting the media layer at all').toBe(true)
  expect(seen.order, 'the slide layer must paint after the media layer, not before it').toBe(1)
})

test('a blackout cuts the media layer too', async () => {
  await invoke(h.page, 'program:showMedia', backdrop())
  await h.page.waitForTimeout(300)
  await expect(h.page.locator('[data-program-media]').first()).toBeVisible()

  await invoke(h.page, 'program:blackout', true)
  await h.page.waitForTimeout(400)
  // Hidden rather than taken down, so lifting the blackout does not load it again.
  await expect(
    h.page.locator('[data-program-media]:visible'),
    'a blackout that leaves a full-screen background up is the worst failure an output can have'
  ).toHaveCount(0)
  expect(await h.page.locator('[data-program-media]').count(), 'the media layer was taken down, not hidden').toBeGreaterThan(0)

  await invoke(h.page, 'program:blackout', false)
  await h.page.waitForTimeout(300)
  await expect(h.page.locator('[data-program-media]').first()).toBeVisible()
  await invoke(h.page, 'program:clear')
})

test('a theme can say "no fill", which is what makes the layer visible behind scripture', async () => {
  const layouts = await storeState<Array<{ id: string; target: string; background: Background }>>(
    h.page,
    'layouts'
  )
  const scripture = layouts.find((l) => l.target === 'scripture')
  expect(scripture, 'there is no scripture theme to test with').toBeTruthy()

  // Every other fill type paints edge to edge, so without 'none' the media
  // layer can never be seen behind a verse.
  expect(
    ['none', 'solid', 'gradient', 'image', 'video'],
    'the background kinds a theme may use'
  ).toContain(scripture!.background.type)

  const saved = await invoke<{ id: string }>(h.page, 'library:saveLayout', {
    ...scripture,
    id: '52-none-layout',
    name: '52 No fill',
    background: { type: 'none', value: '' }
  })
  expect(saved.id).toBe('52-none-layout')

  await invoke(h.page, 'settings:patch', { display: { scriptureLayoutId: '52-none-layout' } })
  await invoke(h.page, 'program:showMedia', backdrop())
  await invoke(h.page, 'program:show', {
    type: 'scripture',
    ref: 'John 3:16',
    translation: 'KJV',
    verses: [{ ref: 'John 3:16', book: 'John', chapter: 3, verse: 16, text: '52 For God so loved' }]
  })
  await h.page.waitForTimeout(500)

  const opaque = await h.page.evaluate(() => {
    const content = document.querySelector('[data-program-content]')
    if (!content) return 'no-content'
    const fill = Array.from(content.querySelectorAll('div')).find((d) => {
      const r = d.getBoundingClientRect()
      const parent = content.getBoundingClientRect()
      return r.width >= parent.width - 2 && r.height >= parent.height - 2
    })
    if (!fill) return 'none'
    const bg = getComputedStyle(fill).backgroundColor
    return bg
  })
  expect(
    opaque,
    'a "no fill" theme still painted an opaque background over the media layer'
  ).not.toMatch(/rgb\(0,\s*0,\s*0\)/)

  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'settings:patch', { display: { scriptureLayoutId: null } })
  await invoke(h.page, 'library:deleteLayout', '52-none-layout').catch(() => undefined)
})

test('clicking a media tile sends it to the media layer, and clicking again is harmless', async () => {
  await invoke(h.page, 'program:clear')
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)

  const tile = h.page.locator('[data-media-dock] button[data-asset-id]').first()
  await expect(tile).toBeVisible({ timeout: 6000 })

  await tile.click()
  await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(asset.id)
  expect((await program()).content, 'sending media to the output must not touch the slide layer').toBeNull()

  /*
   * Clicking again must NOT take it off. Chromium fires click, click, dblclick
   * for a double click, so a toggle here would make double-clicking a tile
   * send the background and immediately retract it.
   */
  await tile.click()
  await h.page.waitForTimeout(400)
  expect((await program()).media?.assetId, 'a second click retracted the media layer').toBe(asset.id)

  // Taking it down is explicit: the tile's own menu. It once sent the media straight back up.
  await tile.click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: /^Clear media layer/ }).click()
  await expect.poll(async () => (await program()).media, { timeout: 6000 }).toBeNull()
  expect((await program()).content, 'taking the media down must not touch the slide layer').toBeNull()
})

test('the tile on the media layer is marked: held with the output off, live with it on', async () => {
  /*
   * The slide grid marks both, solid and dashed. The dock marked only a live
   * tile, so with the output off nothing showed which background was up.
   */
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:setLive', false)
  await goTo(h.page, 'service')
  const tile = h.page.locator(`[data-media-dock] button[data-asset-id="${asset.id}"]`)
  await expect(tile).toBeVisible({ timeout: 6000 })

  await tile.click()
  await expect(tile).toHaveAttribute('data-media-held', 'true')
  await expect(tile).not.toHaveAttribute('data-media-live', 'true')

  await invoke(h.page, 'program:setLive', true)
  await expect(tile).toHaveAttribute('data-media-live', 'true')
  await expect(tile).not.toHaveAttribute('data-media-held', 'true')

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:clearMedia')
  await expect(tile).not.toHaveAttribute('data-media-held', 'true')
})

test('dragging a media tile to the deck still makes a slide, not a media layer', async () => {
  await invoke(h.page, 'program:clear')
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length > 0)!
  await h.page.evaluate((id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setActiveItem: (i: string) => void } }
    }).__STORE__
    store.getState().setActiveItem(id)
  }, target.id)
  await h.page.waitForTimeout(400)

  const before = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  /*
   * Onto the open item's first card: the sample playlist holds it, so the deck
   * shows the rest of the running order around it, and a drop goes to the item
   * it lands on (171-continuous-playlist.spec.ts).
   */
  await h.page
    .locator('[data-media-dock] button[data-asset-id]')
    .first()
    .dragTo(h.page.locator('[data-tour="slides"] [data-slide-index="0"]').first())

  await expect
    .poll(
      async () =>
        (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!.slides.length,
      { timeout: 8000 }
    )
    .toBe(before.slides.length + 1)

  expect(
    (await program()).media,
    'a drag to the deck is a slide, not a media layer — media inside a slide counts as the slide'
  ).toBeNull()
})

test('the HTTP API can drive both layers, and reports the media one', async () => {
  /*
   * The service gained showMedia/clearMedia/clearSlide with the layer, but
   * for a while nothing outside a sync peer could reach them — a church
   * automating its service could put a slide up and never a background.
   */
  /*
   * A port of this spec's own. The LAN server binds one port, and another
   * spec running beside this one on the default would simply lose the race —
   * a collision in the harness, not a fault in the app.
   */
  await invoke(h.page, 'settings:patch', {
    network: { port: 19_852, api: { enabled: true, token: '52-api-token' } }
  })
  const status = await invoke<{ running: boolean; port: number }>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)
  const base = `http://127.0.0.1:${status.port}/api/v1`
  const auth = { 'content-type': 'application/json', Authorization: 'Bearer 52-api-token' }

  const post = async (path: string, payload?: unknown): Promise<number> => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify(payload ?? {})
    })
    return res.status
  }

  await invoke(h.page, 'program:clear')
  expect(await post('/output/media', { media: backdrop() }), 'POST /output/media was not routed').toBe(200)
  await expect.poll(async () => (await program()).media?.assetId ?? null, { timeout: 6000 }).toBe(asset.id)

  const reported = (await (await fetch(`${base}/status`, { headers: auth })).json()) as {
    output?: { media?: { assetId?: string | null } | null; content?: unknown }
  }
  expect(
    reported.output?.media?.assetId,
    '/status said nothing about a full-screen background that is live'
  ).toBe(asset.id)

  expect(await post('/output/message', { text: '52 api' }), 'POST /output/message failed').toBe(200)
  expect(await post('/output/clear-slide'), 'POST /output/clear-slide was not routed').toBe(200)
  let st = await program()
  expect(st.content, 'clear-slide left the slide up').toBeNull()
  expect(st.media?.assetId, 'clear-slide took the background with it').toBe(asset.id)

  expect(await post('/output/clear-media'), 'POST /output/clear-media was not routed').toBe(200)
  st = await program()
  expect(st.media, 'clear-media left the background up').toBeNull()

  // Rubbish is refused rather than painted.
  expect(await post('/output/media', { media: { type: 'nope' } })).toBe(400)

  await invoke(h.page, 'server:stop')
  await invoke(h.page, 'settings:patch', { network: { api: { enabled: false, token: '' } } })
})

test('the slides a fresh install ships with let the media layer show through', async () => {
  /*
   * These are what a church looks at on its first Sunday. A seeded slide that
   * painted its own gradient would hide whatever background the operator had
   * just sent from the dock — so the first thing they tried would appear not
   * to work.
   *
   * A profile of its own, because the rest of this file adds slides to the
   * very items being inspected.
   */
  const fresh = await launch()
  try {
    const items = await storeState<ServiceItem[]>(fresh.page, 'items')
    expect(items.length, 'the sample library is not there to check').toBeGreaterThan(0)

    const opaque = items
      .flatMap((i) => i.slides.map((sl) => ({ item: i.name, kind: sl.kind, bg: sl.background })))
      // The countdown is deliberately its own look: a timer is shown on its
      // own, not over a background.
      .filter((s) => s.kind !== 'timer')
      .filter((s) => s.bg && s.bg.type !== 'none' && s.bg.value !== 'transparent')

    expect(
      opaque.map((s) => `${s.item}: ${s.bg?.type} ${s.bg?.value}`),
      'a seeded slide paints its own fill and would cover the media layer'
    ).toEqual([])
  } finally {
    await fresh.close()
  }
})
