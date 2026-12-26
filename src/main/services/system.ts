/**
 * OS integration: media permissions, disk space and MIDI.
 *
 * MIDI note: Electron's main process has no Web MIDI implementation and we ship
 * no native modules, so the renderer owns MIDI directly through
 * `navigator.requestMIDIAccess()`. These two handlers stay honest about that
 * rather than pretending to enumerate ports from here.
 */
import { tr } from '../../shared/i18n'
import { statfs } from 'node:fs/promises'
import { dirname } from 'node:path'
import { net, shell, systemPreferences } from 'electron'
import type { ServiceContext, ServiceModule } from '../context'
import type { DeviceInfo, PermissionState } from '../../shared/ipc'


/** Where the OS privacy panel for a given capability lives. */
const PRIVACY_URLS: Record<'darwin' | 'win32', Record<'microphone' | 'camera', string>> = {
  darwin: {
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera'
  },
  win32: {
    microphone: 'ms-settings:privacy-microphone',
    camera: 'ms-settings:privacy-webcam'
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

const mediaStatus = (kind: 'microphone' | 'camera'): PermissionState['microphone'] => {
  // Linux gives no program its own say over the microphone or camera: whoever can open the device may.
  if (process.platform === 'linux') return 'granted'
  if (process.platform !== 'darwin' && process.platform !== 'win32') return 'unknown'
  try {
    switch (systemPreferences.getMediaAccessStatus(kind)) {
      case 'granted':
        return 'granted'
      case 'denied':
        return 'denied'
      case 'restricted':
        return 'restricted'
      default:
        // 'not-determined' — nothing has been asked for yet.
        return 'unknown'
    }
  } catch {
    return 'unknown'
  }
}

/**
 * Whether the computer has a network connection to use.
 *
 * Nothing on any platform we ship stops a desktop app from using the network,
 * so there is no permission to read; what an operator wants to know is whether
 * Web display, AI providers and updates have a connection. Granted means there
 * is one, denied means there is not.
 */
const networkStatus = (): PermissionState['network'] => {
  try {
    return net.isOnline() ? 'granted' : 'denied'
  } catch {
    return 'unknown'
  }
}

const permissions = (): PermissionState => ({
  microphone: mediaStatus('microphone'),
  camera: mediaStatus('camera'),
  network: networkStatus()
})

/**
 * Free and total space on the disk holding `path`. A folder not made yet is
 * measured by the nearest one above it that is, the disk it will be made on;
 * nothing is created to read it.
 */
const diskSpace = async (path: string): Promise<{ free: number; total: number }> => {
  for (let probe = path; ; ) {
    try {
      const stats = await statfs(probe)
      return {
        free: Number(stats.bavail) * Number(stats.bsize),
        total: Number(stats.blocks) * Number(stats.bsize)
      }
    } catch {
      // Not there yet, or statfs is not implemented on this filesystem: the
      // folder above; at the top, "unknown" rather than a failed call.
      const above = dirname(probe)
      if (above === probe) return { free: 0, total: 0 }
      probe = above
    }
  }
}

const mod: ServiceModule = {
  name: 'system',

  register(context: ServiceContext): void {
    context.handle('system:permissions', async () => permissions())

    context.handle('system:requestPermission', async (what) => {
      if (process.platform === 'darwin') {
        try {
          const granted = await systemPreferences.askForMediaAccess(what)
          if (!granted) {
            context.toast(
              'warn',
              what === 'microphone'
                ? tr('Microphone access was denied. Turn it on in System Settings → Privacy & Security.')
                : tr('Camera access was denied. Turn it on in System Settings → Privacy & Security.')
            )
          }
        } catch (err) {
          const reason = errorText(err)
          context.toast(
            'error',
            what === 'microphone'
              ? tr('Could not request microphone access: {reason}', { reason })
              : tr('Could not request camera access: {reason}', { reason })
          )
        }
        return permissions()
      }

      const platform = process.platform === 'win32' ? 'win32' : null
      if (platform) {
        try {
          await shell.openExternal(PRIVACY_URLS[platform][what])
          context.toast(
            'info',
            what === 'microphone'
              ? tr('Allow AutoSermon to use the microphone in the Windows privacy settings.')
              : tr('Allow AutoSermon to use the camera in the Windows privacy settings.')
          )
        } catch (err) {
          context.toast('error', tr('Could not open the privacy settings: {reason}', { reason: errorText(err) }))
        }
      } else if (process.platform !== 'linux') {
        context.toast(
          'info',
          what === 'microphone'
            ? tr('Grant microphone access to AutoSermon in your system settings.')
            : tr('Grant camera access to AutoSermon in your system settings.')
        )
      }
      return permissions()
    })

    // The disk the recordings go to, as the Live page reads it: the folder chosen in Settings → Live, else the app's own.
    context.handle('system:disk', async () =>
      diskSpace(context.settings().recorder.outputFolder.trim() || context.paths.recordings)
    )

    // The renderer enumerates MIDI ports with the Web MIDI API; main has none.

  }
}

export default mod
