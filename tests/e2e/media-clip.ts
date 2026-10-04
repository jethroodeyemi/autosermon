import type { Page } from '@playwright/test'

/** A short WebM recorded in the page: red, with a white block moving across it. */
export async function recordClip(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    canvas.style.cssText = 'position:fixed;left:-1000px;top:0'
    document.body.appendChild(canvas)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#e5484d'
    ctx.fillRect(0, 0, 160, 90)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8' })
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve()
    })
    recorder.start(100)
    const start = performance.now()
    await new Promise<void>((resolve) => {
      const frame = (): void => {
        const t = performance.now() - start
        ctx.fillStyle = '#e5484d'
        ctx.fillRect(0, 0, 160, 90)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect((t / 10) % 140, 30, 20, 30)
        if (t < 1500) requestAnimationFrame(frame)
        else resolve()
      }
      frame()
    })
    recorder.stop()
    await stopped
    canvas.remove()
    const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  return Buffer.from(base64, 'base64')
}
