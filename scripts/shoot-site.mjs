/**
 * The screenshots the marketing site shows.
 *
 * They are captured from the real application, seeded with the kind of content
 * a service actually has, and written into web/public/shots. The features page
 * used to draw a labelled grey box instead, on the reasoning that a stock
 * image would be dishonest — but a real screenshot of the real product is
 * neither a stock image nor a placeholder.
 *
 *   npm run build && node scripts/shoot-site.mjs
 *
 * AUTOSERMON_E2E_OUT names another build folder than out/, as in the e2e suite.
 */
import { _electron as electron } from 'playwright'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = process.cwd()
/*
 * SHOTS_OUT, SHOTS_SIZE (e.g. 1920x1080) and SHOTS_FULL=1 make the Microsoft
 * Store's set: its screenshots are whole windows, 1366x768 or larger.
 * SHOTS_SCALE=2 doubles the pixels, and SHOTS_APP_STORE=1 shows the Mac App
 * Store's copy, for its set: SHOTS_SIZE=1440x900 at 2 is the 2880x1800 it takes.
 * SHOTS_TEXT names a JSON file (scripts/shots-text.json) for another language, with AUTOSERMON_LANGUAGE:
 * {"es": {"bible": "RV1909", "lines": [four lines of the sermon],
 *   "overflow": …, "pulpit": …, "band": …, "room": …}}.
 */
const OUT = process.env.SHOTS_OUT ? resolve(process.env.SHOTS_OUT) : resolve(ROOT, 'web/public/shots')
const [W, H] = (process.env.SHOTS_SIZE ?? '1600x1000').split('x').map(Number)
const FULL = process.env.SHOTS_FULL === '1'
const SCALE = Number(process.env.SHOTS_SCALE ?? 1)
const APP_STORE = process.env.SHOTS_APP_STORE === '1'
const TEXT = process.env.SHOTS_TEXT ? JSON.parse(readFileSync(process.env.SHOTS_TEXT, 'utf8'))[process.env.AUTOSERMON_LANGUAGE] : null
const BIBLE = TEXT?.bible ?? 'KJV'
mkdirSync(OUT, { recursive: true })

const userData = mkdtempSync(join(tmpdir(), 'autosermon-site-shots-'))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

// Electron says which copy it is in process.mas. A required file sets it for
// the main process; the windows' preload is told in the built file, put back at the end.
const BUILD = join(ROOT, process.env.AUTOSERMON_E2E_OUT ?? 'out')
const asAppStore = join(userData, 'as-app-store.cjs')
const preload = join(BUILD, 'preload/index.js')
const preloadSource = readFileSync(preload, 'utf8')
if (APP_STORE) {
  if (!preloadSource.includes('process.mas === true')) throw new Error('the preload no longer reads process.mas')
  writeFileSync(asAppStore, "Object.defineProperty(process, 'mas', { value: true })\n")
  writeFileSync(preload, preloadSource.replace('process.mas === true', 'true'))
  process.on('exit', () => writeFileSync(preload, preloadSource))
}

const app = await electron.launch({
  args: [...(APP_STORE ? ['-r', asAppStore] : []), join(BUILD, 'main/index.js'), '--disable-gpu', '--no-sandbox', `--user-data-dir=${userData}`],
  env: {
    ...env,
    NODE_ENV: 'test',
    AUTOSERMON_E2E: '1',
    AUTOSERMON_USER_DATA: userData,
    AUTOSERMON_SKIP_ONBOARDING: '1'
  },
  timeout: 60_000
})

const page = await app.firstWindow()
await page.waitForLoadState('domcontentloaded')
await page.waitForSelector('header', { timeout: 30_000 })
// 16:10 at 2x: big enough to read, and the proportion the site lays out for.
await page.setViewportSize({ width: W, height: H })
// Playwright holds a page at one pixel to one, so more of them are asked for underneath it.
const cdp = SCALE > 1 ? await page.context().newCDPSession(page) : null
await cdp?.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false })

const store = (fn, arg) => page.evaluate(fn, arg)
const shot = async (name, clip) => {
  await page.waitForTimeout(500)
  const path = join(OUT, `${name}.png`)
  if (cdp) writeFileSync(path, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  else await page.screenshot({ path, ...(clip && !FULL ? { clip } : {}) })
  console.log('shot', name)
}

/* A second screen is called by its monitor's name until it is given one: here, what a church would call it. */
for (const [i, o] of (await page.evaluate(() => window.autosermon['program:outputs']())).entries()) {
  if (i === 1) await page.evaluate(([id, name]) => window.autosermon['program:updateOutput'](id, { name }), [o.id, TEXT?.overflow ?? 'Overflow room'])
}

/* ------------------------------------------------- 1. detection at work */

/*
 * Seeded rather than spoken: driving real speech through the recogniser would
 * make the picture depend on a model's mood. The shapes are exactly what the
 * live pipeline produces.
 */
const verse = (book, bookIndex, chapter, verseNo, text) => ({
  ref: `${book} ${chapter}:${verseNo}`,
  bookIndex,
  book,
  chapter,
  verse: verseNo,
  text,
  translation: 'KJV'
})

const seed = {
  lines: [
    { id: 't1', t: 1_284, text: 'Turn with me this morning to the letter to the Romans.', final: true },
    { id: 't2', t: 1_293, text: 'Paul is writing to a church he has never met.', final: true },
    {
      id: 't3',
      t: 1_305,
      text: 'And we know that God works all things together for the good of those who love him.',
      final: true
    },
    { id: 't4', t: 1_317, text: 'That is not a promise that everything is good.', final: true },
    { id: 't5', t: 1_325, text: 'It is a promise that nothing is wasted.', final: false }
  ],
  rom828: verse(
    'Romans',
    45,
    8,
    28,
    'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.'
  ),
  rom11: verse(
    'Romans',
    45,
    1,
    1,
    'Paul, a servant of Jesus Christ, called to be an apostle, separated unto the gospel of God,'
  )
}
if (BIBLE !== 'KJV') {
  await page.evaluate((id) => window.autosermon['bible:install'](id), BIBLE)
  await page.evaluate((id) => window.autosermon['settings:patch']({ bible: { defaultTranslation: id } }), BIBLE)
}
if (TEXT) {
  const read = async (said) => {
    const [ref] = await page.evaluate((text) => window.autosermon['bible:parseRef'](text), said)
    return (await page.evaluate(([id, at]) => window.autosermon['bible:verses'](id, at), [BIBLE, ref]))[0]
  }
  seed.rom828 = await read('Romans 8:28')
  seed.rom11 = await read('Romans 1:1')
  const said = [TEXT.lines[0], TEXT.lines[1], seed.rom828.text, TEXT.lines[2], TEXT.lines[3]]
  seed.lines.forEach((line, n) => (line.text = said[n]))
}
await store((seed) => {
  const now = Date.now()
  window.__STORE__.setState({
    transcript: seed.lines,
    detections: [
      {
        id: 'd1',
        kind: 'paraphrase',
        ref: 'Romans 8:28',
        verses: [seed.rom828],
        confidence: 84,
        sourceText: seed.lines[2].text,
        at: now - 20_000,
        starred: false,
        read: false,
        wentLive: false
      },
      {
        id: 'd2',
        kind: 'direct',
        ref: 'Romans 1:1',
        verses: [seed.rom11],
        confidence: 100,
        sourceText: seed.lines[0].text,
        at: now - 40_000,
        starred: false,
        read: true,
        wentLive: true
      }
    ],
    transcription: { state: 'listening', mode: 'local', elapsed: 2_612, level: 0.42 }
  })
}, seed)
/*
 * Through the action, not setState. And the screen is called 'verses': the
 * nav labels it "Bible", which is the name in every other part of the product.
 */
await store(() => window.__STORE__.getState().setScreen('verses'))
// A New Testament has no Genesis to open at.
if (TEXT?.open) {
  const box = page.getByLabel(TEXT.openIn).first()
  await box.fill(TEXT.open)
  await box.press('Enter')
}
// Let the KJV index toasts finish so they are not in the picture.
await page.waitForTimeout(6_000)
await shot('detection')

/* ------------------------------------------------------ 2. slide editor */

await store(() => {
  const st = window.__STORE__.getState()
  const item = st.items.find((i) => (i.slides ?? []).length > 1) ?? st.items[0]
  if (item) st.openEditor(item.id, 0)
})
await page.waitForTimeout(1500)
// Select the text layer: an empty inspector saying "select something" is a
// worse picture of the editor than the controls an operator actually uses.
await page.locator('[class*="layerRow"], [class*="layer_"]').first().click({ timeout: 5_000 }).catch(() => {})
await page.waitForTimeout(800)
await shot('editor')
await page.keyboard.press('Escape')
await page.waitForTimeout(400)

/* -------------------------------------------------- 3. timer / recorder */

/*
 * Close the editor first. It is a full-screen overlay, so switching the screen
 * underneath it changes nothing visible — the "timer" shot was the editor.
 * Closed through the store rather than Escape, which can raise a discard
 * prompt if the click above dirtied the document.
 */
await store(() => window.__STORE__.getState().setOverlay({ editorOpen: false, editorItemId: null }))
await page.waitForTimeout(600)

await store(() => window.__STORE__.getState().setScreen('timer'))
await page.waitForTimeout(600)
await shot('timer')

/* ------------------------------------------------------- 4. AI settings */

// Outputs settings, and the theme editor, for a look at the new shape.
await store(() => window.__STORE__.getState().setSettingsPage('display'))
await page.waitForTimeout(900)
// Down to the screens themselves, which the Looks card pushes below the fold.
await page
  .getByText('Looks', { exact: true })
  .first()
  .evaluate((el) => {
    const card = el.closest('section, [class*="card"]') ?? el
    card.scrollIntoView({ block: 'start' })
    let box = card.parentElement
    while (box && box.scrollHeight <= box.clientHeight) box = box.parentElement
    if (box) box.scrollTop -= 16
  })
  .catch(() => {})
await shot('settings-outputs')
// The theme editor on the scripture theme that ships: verses are set in themes, edited like any other.
await store(() => window.__STORE__.getState().openThemeEditor('layout-scripture'))
await page.waitForTimeout(1400)
await shot('theme-editor')
await store(() => window.__STORE__.getState().closeOverlays())
await page.waitForTimeout(400)

await store(() => window.__STORE__.getState().setSettingsPage('ai'))
await page.waitForTimeout(600)
/*
 * The top of the page only.
 *
 * Below the Defaults card each provider reports "Unable to load models" —
 * true here, because this throwaway profile has no account and no keys, and
 * meaningless on a marketing page. The claim being illustrated is the provider
 * and model picker, which is what this region holds. Cropped, never edited.
 */
await shot('ai-providers', { x: 0, y: 0, width: 1600, height: 600 })

/* -------------------------------------------------------------- 5. live */

/*
 * The Live page needs cameras pointed at a service, and this computer has
 * none. Three photographs stand in, free to use under the Unsplash License:
 * each is offered to the page as a camera of that name and drawn into a
 * canvas with a slow drift, so it moves like a camera's picture. The sound is
 * noise that comes and goes as speech does. Everything else is the app as it
 * runs, with the verse on a downstream key over the pulpit camera, from the
 * Livestream screen.
 */
const CAMERAS = [
  { id: 'pulpit', name: TEXT?.pulpit ?? 'Pulpit', device: 'Pulpit camera', photo: 'mgPIJGLM0SU', file: 'photo-1720960292979-e83a74dc4586' },
  { id: 'band', name: TEXT?.band ?? 'Band', device: 'Stage camera', photo: 'SqDy0ABGHvw', file: 'photo-1750106383129-482bb3d5e1a1' },
  { id: 'room', name: TEXT?.room ?? 'Room', device: 'Wide camera', photo: 'AcknvJN-0d4', file: 'photo-1551248703-d0d827b91d7c' }
]
const MICROPHONES = ['Sound desk', 'Room microphone']
const photoDir = resolve(ROOT, '.cache/site-shots')
mkdirSync(photoDir, { recursive: true })
const feeds = []
for (const cam of CAMERAS) {
  const file = join(photoDir, `${cam.photo}.jpg`)
  if (!existsSync(file)) {
    // The image itself: the photo's download page refuses GitHub's machines.
    const res = await fetch(`https://images.unsplash.com/${cam.file}?w=1280&fm=jpg&q=85`)
    if (!res.ok) throw new Error(`photo ${cam.photo}: HTTP ${res.status}`)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  feeds.push({ device: cam.device, src: `data:image/jpeg;base64,${readFileSync(file).toString('base64')}` })
}

/* Runs in each window that opens cameras: the page, and the window the program is made in. */
const deviceShim = (cams, mics) => {
  const md = navigator.mediaDevices
  if (md.__siteShots) return
  md.__siteShots = true
  const list = cams.map((c, i) => ({ deviceId: `site-${i}`, groupId: `site-${i}`, kind: 'videoinput', label: c.device }))
  const heard = mics.map((label, i) => ({ deviceId: `site-mic-${i}`, groupId: `site-mic-${i}`, kind: 'audioinput', label }))
  const enumerate = md.enumerateDevices.bind(md)
  const open = md.getUserMedia.bind(md)
  // This computer's own camera and microphone stay out of the picture.
  md.enumerateDevices = async () => [...(await enumerate().catch(() => [])).filter((d) => d.kind === 'audiooutput'), ...list, ...heard]
  const listen = (i) => {
    const context = new AudioContext()
    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
    noise.getChannelData(0).forEach((_, n, a) => (a[n] = Math.random() * 2 - 1))
    const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true })
    const level = new GainNode(context, { gain: 0.2 })
    const out = context.createMediaStreamDestination()
    source.connect(new BiquadFilterNode(context, { type: 'bandpass', frequency: 500, Q: 0.6 })).connect(level).connect(out)
    source.start()
    setInterval(() => level.gain.setTargetAtTime((i === 0 ? 0.5 : 0.2) * (0.35 + 0.65 * Math.random()), context.currentTime, 0.05), 140)
    void context.resume()
    return out.stream
  }
  md.getUserMedia = async (c) => {
    const sound = c && typeof c.audio === 'object' ? c.audio.deviceId : undefined
    const m = heard.findIndex((d) => d.deviceId === (typeof sound === 'object' ? sound?.exact : sound))
    if (m >= 0) return listen(m)
    const want = c && typeof c.video === 'object' ? c.video.deviceId : undefined
    const i = list.findIndex((d) => d.deviceId === (typeof want === 'object' ? want?.exact : want))
    if (i < 0) return open(c)
    const img = new Image()
    img.src = cams[i].src
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1280
    canvas.height = 720
    const g = canvas.getContext('2d')
    const t0 = performance.now() - i * 2500
    const draw = () => {
      const t = (performance.now() - t0) / 1000
      const s = Math.max(1280 / img.width, 720 / img.height) * (1.06 + 0.03 * Math.sin(t / 3))
      const w = img.width * s
      const h = img.height * s
      g.drawImage(img, (1280 - w) / 2 + 12 * Math.sin(t / 2), (720 - h) / 2 + 6 * Math.cos(t / 2.5), w, h)
    }
    draw()
    setInterval(draw, 1000 / 30)
    return canvas.captureStream(30)
  }
}
const shimJs = `(${deviceShim})(${JSON.stringify(feeds)}, ${JSON.stringify(MICROPHONES)})`
const call = (key, ...args) => page.evaluate(([k, a]) => window.autosermon[k](...a), [key, args])

// Room for a morning's recording, whatever the disk these are taken on has left.
await app.evaluate(() => {
  process.getBuiltinModule('node:fs/promises').statfs = async () => ({ bavail: 52e6, blocks: 125e6, bsize: 4096 })
})
const outputs = await call('program:setupScreens')
const livestream = outputs.find((o) => o.name === 'Livestream')
await call('settings:patch', { stream: { switcher: 'app', inputsAdded: true, auto: { mode: 'off' } } })
await page.evaluate(shimJs)
await store(() => window.__STORE__.getState().setScreen('live'))
// The window the program is made in opens with the page; it gets the cameras before it is told about them.
const shimmed = await app.evaluate(async ({ BrowserWindow }, js) => {
  for (let i = 0; i < 150; i++) {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('stream.html'))
    if (w && !w.webContents.isLoading()) {
      await w.webContents.executeJavaScript(js)
      return true
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}, shimJs)
if (!shimmed) throw new Error('the stream window did not open')
await call('settings:patch', {
  inputs: {
    audio: MICROPHONES.map((name, i) => ({ id: `mic${i}`, name, device: name })),
    video: CAMERAS.map(({ id, name, device }) => ({ id, name, device, resolution: 'auto', frameRate: 30, audioInputId: id === 'room' ? 'mic1' : null, mirror: false }))
  }
})

const [romans] = await call('bible:parseRef', 'Romans 8:28')
const verses = await call('bible:verses', BIBLE, romans)
await call('program:show', { type: 'scripture', verses, ref: 'Romans 8:28', translation: BIBLE })
const press = (command) => call('stream:command', command)
await press({ kind: 'program', source: 'cam:pulpit' })
await press({ kind: 'preview', source: 'cam:band' })
await press({ kind: 'dsk', dsk: 0, set: { fill: `screen:${livestream.id}` } })
await press({ kind: 'dskOnAir', dsk: 0, on: true })
await press({ kind: 'superBox', box: 0, set: { source: 'slides' } })
await press({ kind: 'superBox', box: 1, set: { source: 'cam:pulpit' } })
await page.waitForTimeout(4000)
await shot('live')

await app.close()
rmSync(userData, { recursive: true, force: true })
console.log(`\nWrote site screenshots to ${OUT}`)
