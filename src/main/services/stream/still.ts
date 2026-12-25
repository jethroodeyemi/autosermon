/**
 * A picture from the media library as an ATEM's media pool takes one: every
 * pixel of the switcher's own picture, the image whole in the middle of it and
 * what is around it clear, for the switcher to key.
 */
import { nativeImage } from 'electron'

/** Null when the file is not a picture this can read (PNG and JPEG). */
export const stillFor = (file: string, width: number, height: number): Buffer | null => {
  const image = nativeImage.createFromPath(file)
  if (image.isEmpty()) return null
  const size = image.getSize()
  const scale = Math.min(width / size.width, height / size.height)
  const w = Math.max(1, Math.round(size.width * scale))
  const h = Math.max(1, Math.round(size.height * scale))
  const pixels = (w === size.width && h === size.height ? image : image.resize({ width: w, height: h, quality: 'best' })).toBitmap()
  const out = Buffer.alloc(width * height * 4)
  const left = Math.floor((width - w) / 2)
  const top = Math.floor((height - h) / 2)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 4
      const to = ((y + top) * width + x + left) * 4
      // The system's order is blue first; the switcher's is red.
      out[to] = pixels[from + 2]
      out[to + 1] = pixels[from + 1]
      out[to + 2] = pixels[from]
      out[to + 3] = pixels[from + 3]
    }
  }
  return out
}
