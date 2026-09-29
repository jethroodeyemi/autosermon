/**
 * Whether the operating system really protects what safeStorage encrypts.
 *
 * On Linux with no keyring running (a bare window manager, WSLg), Electron
 * falls back to its "basic_text" backend: isEncryptionAvailable() still says
 * yes, and the "encryption" uses a key built into Chromium itself — anyone
 * who can read the file can read the key. That is counted as no protection,
 * so keys are stored as what they are and the operator is told so, as on any
 * other computer without a keychain.
 */
import { safeStorage } from 'electron'

export const keychainAvailable = (): boolean => {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform !== 'linux') return true
  try {
    return safeStorage.getSelectedStorageBackend() !== 'basic_text'
  } catch {
    return true
  }
}
