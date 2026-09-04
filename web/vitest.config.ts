import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    /*
     * One file at a time.
     *
     * Every spec here drives the same running dev server and the same
     * Postgres. Run in parallel they starve each other: unrelated gateway
     * tests began timing out at exactly 5s the moment the broader site and
     * API sweeps were added, which reads as a product failure and is not one.
     */
    fileParallelism: false,
    testTimeout: 20_000
  },
  resolve: { alias: { '@': resolve(__dirname, 'src') } }
})
