/**
 * The app's icons, drawn from the logo's own SVG (build/brand).
 *
 *   npx electron scripts/brand-icons.cjs [dark|light]
 *
 * Writes build/icon.png (1024 px, the tile edge to edge: Windows and Linux),
 * build/icon-mac.png (1024 px with macOS's margin: the tile is 824 px, as
 * Apple's grid has it, so it sits the same size as its neighbours in the
 * Dock), and build/icon.ico (16 to 256 px, each size drawn from the vector,
 * not scaled down from the largest). Electron draws them, so nothing extra is
 * installed: a hidden window paints the SVG onto a canvas at each size.
 *
 * And the website's: web/public/favicon.svg (the icon's own SVG) and
 * web/src/app/apple-icon.png (180 px, what a phone keeps on its home screen).
 */
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const ROOT = join(__dirname, '..')
const variant = process.argv.find((a) => a === 'light' || a === 'dark') ?? 'dark'
const svg = readFileSync(join(ROOT, 'build', 'brand', `app-icon-${variant}.svg`), 'utf8')
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const MAC_TILE = 824

/** PNGs in an ICO container: a directory of entries, then the images. Windows reads PNG-compressed entries at every size. */
const ico = (pngs) => {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  for (const { size, data } of pngs) {
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size >= 256 ? 0 : size, 0)
    entry.writeUInt8(size >= 256 ? 0 : size, 1)
    entry.writeUInt8(0, 2)
    entry.writeUInt8(0, 3)
    entry.writeUInt16LE(1, 4)
    entry.writeUInt16LE(32, 6)
    entry.writeUInt32LE(data.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += data.length
    entries.push(entry)
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<html><body></body></html>')
  /** The SVG drawn on a canvas `canvas` px square, `tile` px of it the icon, centred; as PNG bytes. */
  const draw = async (canvas, tile = canvas) => {
    const dataUrl = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image()
      img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))}
      await img.decode()
      const c = document.createElement('canvas')
      c.width = c.height = ${canvas}
      const g = c.getContext('2d')
      g.imageSmoothingQuality = 'high'
      const at = (${canvas} - ${tile}) / 2
      g.drawImage(img, at, at, ${tile}, ${tile})
      return c.toDataURL('image/png')
    })()`)
    return Buffer.from(dataUrl.split(',')[1], 'base64')
  }
  writeFileSync(join(ROOT, 'build', 'icon.png'), await draw(1024))
  writeFileSync(join(ROOT, 'build', 'icon-mac.png'), await draw(1024, MAC_TILE))
  const pngs = []
  for (const size of ICO_SIZES) pngs.push({ size, data: await draw(size) })
  writeFileSync(join(ROOT, 'build', 'icon.ico'), ico(pngs))
  writeFileSync(join(ROOT, 'web', 'public', 'favicon.svg'), svg)
  writeFileSync(join(ROOT, 'web', 'src', 'app', 'apple-icon.png'), await draw(180))
  console.log(`icons from app-icon-${variant}.svg: build/icon.png, build/icon-mac.png, build/icon.ico (${ICO_SIZES.join(', ')} px), web favicon.svg and apple-icon.png`)
  app.quit()
})
