/** What this computer calls the place deleted files go: main/services/trash.ts puts them there. */
import { keyPlatform } from './chord'

export const TRASH = keyPlatform === 'win32' ? 'Recycle Bin' : 'Trash'
