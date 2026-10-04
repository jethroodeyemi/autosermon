/**
 * App services that run without a screen of their own: Recovery's retention,
 * and the rest of what the desk does on its own account.
 */
import { expect, test } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'

test.describe.configure({ mode: 'serial' })

const DAY = 24 * 60 * 60 * 1000

test('Recovery drops what is older than its days, at start and when the days are shortened', async () => {
  let h: Harness | null = await launch()
  try {
    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const [oldest, old, recent] = snap.items.slice(0, 3)
    for (const item of [oldest, old, recent]) await invoke(h.page, 'library:deleteItem', item.id)
    const trashFile = join(h.userData, 'library', 'trash.json')
    await expect.poll(() => existsSync(trashFile) && readFileSync(trashFile, 'utf8').includes(recent.id)).toBe(true)
    const dir = h.userData
    await h.app.close()

    // Age them on disk: 100 days, 10 days and 1 day ago.
    const file = JSON.parse(readFileSync(trashFile, 'utf8')) as { records: { id: string; deletedAt: number }[] }
    const ageOf = new Map([
      [oldest.id, 100],
      [old.id, 10],
      [recent.id, 1]
    ])
    for (const entry of file.records) entry.deletedAt = Date.now() - (ageOf.get(entry.id) ?? 0) * DAY
    writeFileSync(trashFile, JSON.stringify(file))

    h = await launch({ userData: dir })
    const deleted = async (): Promise<string[]> =>
      (await invoke<LibrarySnapshot>(h!.page, 'library:snapshot')).deleted.map((entry) => entry.id)

    // 60 days is the default: the 100-day-old entry went when the library loaded.
    expect(await deleted()).toEqual(expect.arrayContaining([old.id, recent.id]))
    expect(await deleted()).not.toContain(oldest.id)

    // Shorter days take hold at once, without a restart.
    await invoke(h.page, 'settings:patch', { recovery: { retentionDays: 5 } })
    await expect
      .poll(deleted, { message: 'an entry past the new days stayed in Recovery' })
      .toEqual([recent.id])

    // And it is gone from disk, not only from the list.
    await expect
      .poll(() => (JSON.parse(readFileSync(trashFile, 'utf8')) as { records: { id: string }[] }).records.map((r) => r.id))
      .toEqual([recent.id])
  } finally {
    await h?.close()
  }
})
