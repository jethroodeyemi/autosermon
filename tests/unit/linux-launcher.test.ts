/**
 * The Linux launcher keeps Chromium's sandbox wherever the computer allows it,
 * and gives it up only where the app would otherwise not open at all.
 *
 * Runs the real script with a stand-in program that prints what it was given,
 * and a stand-in `unshare` that succeeds or fails the way a kernel that
 * allows user namespaces, or Ubuntu 24.04's restriction, would.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { launcherScript } = require('../../scripts/linux-launcher.cjs') as { launcherScript: (name: string) => string }

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** Runs the launcher in a fresh install folder and returns the arguments the program was started with. */
const launch = (unshareWorks: boolean, ...args: string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-launcher-'))
  made.push(dir)
  const bin = join(dir, 'bin')
  execFileSync('mkdir', ['-p', bin])
  const script = (path: string, body: string): void => {
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
  }
  script(join(dir, 'autosermon'), launcherScript('autosermon').replace(/^#!\/bin\/sh\n/, ''))
  script(join(dir, 'autosermon-bin'), "printf '%s|' \"$@\"")
  writeFileSync(join(dir, 'chrome-sandbox'), '')
  script(join(bin, 'unshare'), unshareWorks ? 'exit 0' : 'echo "write failed /proc/self/uid_map" >&2; exit 1')
  return execFileSync(join(dir, 'autosermon'), args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
    .toString()
    .trim()
}

describe.skipIf(process.platform === 'win32')('the Linux launcher', () => {
  it('starts the program as it is where a user namespace can be made', () => {
    expect(launch(true, '--user-data-dir=/tmp/x')).toBe('--user-data-dir=/tmp/x|')
  })

  it('starts it without the sandbox only where neither a namespace nor the setuid helper can work', () => {
    expect(launch(false, '--user-data-dir=/tmp/x')).toBe('--no-sandbox|--user-data-dir=/tmp/x|')
  })

  it('passes arguments through untouched, spaces and all', () => {
    expect(launch(true, 'a b', 'c')).toBe('a b|c|')
  })
})
