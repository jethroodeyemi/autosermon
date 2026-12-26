/** Temporary: how long each page takes to open the first time and after. */
import { test } from '@playwright/test'
import { goTo, launch } from './helpers'
for (let run = 0; run < Number(process.env.RUNS ?? 4); run += 1)
  test(`pages, run ${run}`, async () => {
    test.setTimeout(120_000)
    const h = await launch()
    try {
      const rows: string[] = []
      for (let round = 0; round < 3; round += 1) {
        const each: number[] = []
        for (const screen of ['bible', 'timer', 'live', 'service'] as const) {
          const t0 = Date.now()
          await goTo(h.page, screen)
          each.push(Date.now() - t0 - 150)
        }
        rows.push(`${each.reduce((a, b) => a + b, 0)} (${each.join(' ')})`)
      }
      console.log(`PAGES ${process.env.AUTOSERMON_E2E_OUT ?? 'out'} ${process.platform} run ${run}: ${rows.join(' | ')}`)
    } finally {
      await h.close()
    }
  })
