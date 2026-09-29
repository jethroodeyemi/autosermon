/**
 * Puts a launcher in front of the Linux program, so it starts where Chromium's
 * sandbox cannot.
 *
 * Chromium sandboxes its renderers inside a user namespace or, where it cannot
 * make one, with the setuid helper beside it (chrome-sandbox). Ubuntu 24.04
 * stops unprivileged programs using user namespaces unless an AppArmor profile
 * allows them, and an AppImage cannot carry a setuid helper: there, Electron
 * stops at launch with "The SUID sandbox helper binary was found, but is not
 * configured correctly" and nothing opens. Every Electron AppImage has this.
 *
 * The launcher tries a user namespace the way Chromium would. Where one can be
 * made, or the helper really is setuid root, the app starts as it is, sandbox
 * and all; only where neither can work does it start with --no-sandbox. The
 * real program moves beside it as <name>-bin. Run from scripts/after-pack.cjs,
 * before the AppImage is made.
 */
const { chmodSync, existsSync, renameSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

/** The launcher, for a program called `name`. */
const launcherScript = (name) => `#!/bin/sh
# AutoSermon on Linux: keeps Chromium's sandbox wherever this computer allows one.
# See scripts/linux-launcher.cjs in AutoSermon's source.
here="$(dirname "$(readlink -f "$0")")"
program="$here/${name}-bin"
helper="$here/chrome-sandbox"
if unshare --user --map-root-user true 2>/dev/null; then
  exec "$program" "$@"
fi
if [ -u "$helper" ] && [ "$(stat -c %u "$helper")" = 0 ]; then
  exec "$program" "$@"
fi
exec "$program" --no-sandbox "$@"
`

/** Moves the program aside and writes the launcher in its place. */
const installLauncher = (context) => {
  const name = context.packager.executableName
  const program = join(context.appOutDir, name)
  if (!existsSync(program)) throw new Error(`linux-launcher: no program at ${program}`)
  renameSync(program, `${program}-bin`)
  writeFileSync(program, launcherScript(name))
  chmodSync(program, 0o755)
  console.log(`  • linux-launcher: ${name} starts through the sandbox check; the program is ${name}-bin`)
}

module.exports = { installLauncher, launcherScript }
