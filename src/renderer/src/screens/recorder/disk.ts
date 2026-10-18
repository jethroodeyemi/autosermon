/**
 * Which reading of the recordings disk the Recorder screen shows.
 *
 * The store hears the free space every second while a take runs and not at
 * all otherwise, so when idle it still holds the reading from the app's start
 * or from the last take: the old disk after the folder moved to another, and
 * the old free space after the disk filled. While a take runs that reading is
 * the freshest; the rest of the time the screen's own is, asked of the
 * recorder for the folder as it is set now.
 */
import type { RecorderStatus } from '@shared/types'

export interface DiskSpace {
  free: number
  total: number
}

export const diskShown = (status: RecorderStatus, asked: DiskSpace | null): DiskSpace | null => {
  const running = status.video.state !== 'idle' || status.audio.state !== 'idle'
  const told = status.diskTotal > 0 ? { free: status.diskFree, total: status.diskTotal } : null
  if (running && told) return told
  return asked ?? told
}
