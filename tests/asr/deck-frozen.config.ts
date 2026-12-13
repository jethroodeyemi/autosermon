import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

/*
 * deck-pass.test.ts against a copy of the app's source taken at one moment
 * (.cache/campaign/deck/frozen), so that a change to deck.ts is measured
 * against the same director, detector and parser as the run it is compared
 * with while other work goes on in src/. deck-all.mjs --frozen copies the
 * working deck.ts into it before each run.
 */
const FROZEN = resolve('.cache/campaign/deck/frozen')

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(FROZEN, 'src/shared'),
      '@': resolve(FROZEN, 'src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['.cache/campaign/deck/frozen/tests/asr/deck-pass.test.ts'],
    exclude: [],
    globals: false,
    testTimeout: 30 * 60_000
  }
})
