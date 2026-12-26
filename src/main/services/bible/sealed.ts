/**
 * Licensed translations at rest: encrypted with Electron's safeStorage, which
 * uses the operating system's own protection (DPAPI on Windows, the Keychain
 * on macOS, the Secret Service keyring on Linux). The key belongs to this
 * user on this computer, so a copied file is unreadable anywhere else — which
 * is what keeps a bought translation on the church's own computers.
 *
 * Where the OS offers no such protection (Linux with no keyring, where
 * Electron falls back to a key built into Chromium), a licensed translation is
 * refused rather than stored readable: `canSeal` says so before the download
 * starts, and the operator is told what to set up. A memory-only copy was the
 * alternative, and it would have left the church without its Bible the first
 * time it started the app offline.
 */
import { tr } from '../../../shared/i18n'
import { safeStorage } from 'electron'
import { keychainAvailable } from '../../keychain'

/** Marks the file format, so a stray or foreign file is never handed to the OS to decrypt. */
const MAGIC = Buffer.from('ASLIC1\n', 'utf8')

/** File extension of a sealed translation, beside the `.json` of an open one. */
export const SEALED_EXT = '.aslic'

export const sealUnavailable = (): string =>
  tr('Licensed translations need the system keyring; set one up and try again.')

export const canSeal = (): boolean => {
  try {
    return keychainAvailable()
  } catch {
    return false
  }
}

export const seal = (text: string): Buffer => {
  if (!canSeal()) throw new Error(sealUnavailable())
  return Buffer.concat([MAGIC, safeStorage.encryptString(text)])
}

/** The text back, or throws when the file is not ours or belongs to another computer. */
export const unseal = (bytes: Buffer): string => {
  if (bytes.length <= MAGIC.length || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error(tr('not a sealed translation'))
  }
  if (!canSeal()) throw new Error(sealUnavailable())
  return safeStorage.decryptString(bytes.subarray(MAGIC.length))
}
