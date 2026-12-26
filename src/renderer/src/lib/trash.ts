/** What this computer calls the place deleted files go: main/services/trash.ts puts them there. */
import { tr } from '@shared/i18n'
import { keyPlatform } from './chord'

export const RECYCLE_BIN = keyPlatform === 'win32'

export const moveToTrash = () => RECYCLE_BIN ? tr('Move to Recycle Bin') : tr('Move to Trash')
