/**
 * The Mac App Store's copy is built with the speech engine inside
 * (scripts/mas-bundle.mjs), which reads the version and digests out of the
 * app's own list: the two must not drift apart unseen.
 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { enginePackages } from '../../scripts/mas-bundle.mjs'

it('carries the engine the app names', () => {
  const packages = enginePackages(readFileSync('src/main/services/transcription/nvidia/install.ts', 'utf8'))
  expect(packages.map((p: { name: string }) => p.name)).toEqual(['sherpa-onnx-node', 'sherpa-onnx-darwin-arm64'])
  for (const p of packages) {
    expect(p.url).toMatch(/^https:\/\/registry\.npmjs\.org\/.+-\d+\.\d+\.\d+\.tgz$/)
    expect(p.integrity).toMatch(/^sha512-/)
  }
})

it('stops when the list is not where it reads it', () => {
  expect(() => enginePackages('')).toThrow(/no longer lists/)
})
