import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

/** The replays under tests/asr that drive app modules, kept out of the unit run (vitest.config.ts). */
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@': resolve('src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/asr/**/*.test.ts'],
    globals: false,
    testTimeout: 30 * 60_000
  }
})
