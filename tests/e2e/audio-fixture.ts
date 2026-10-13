/**
 * A WAV file of silence, `seconds` long: an audio file Chromium plays, for
 * the Audio tab and the assistant's audio actions, without a fixture on disk.
 */
export const silentWav = (seconds: number, rate = 8000): Buffer => {
  const samples = Math.round(seconds * rate)
  const data = samples * 2
  const b = Buffer.alloc(44 + data)
  b.write('RIFF', 0, 'ascii')
  b.writeUInt32LE(36 + data, 4)
  b.write('WAVE', 8, 'ascii')
  b.write('fmt ', 12, 'ascii')
  b.writeUInt32LE(16, 16) // PCM header size
  b.writeUInt16LE(1, 20) // PCM
  b.writeUInt16LE(1, 22) // mono
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28) // bytes a second
  b.writeUInt16LE(2, 32) // bytes a frame
  b.writeUInt16LE(16, 34) // bits a sample
  b.write('data', 36, 'ascii')
  b.writeUInt32LE(data, 40)
  return b
}
