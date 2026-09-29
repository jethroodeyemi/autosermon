/**
 * Signs a Mac build ad hoc, so it has a whole signature when no certificate
 * does.
 *
 * Without an Apple Developer ID, electron-builder 25 skips signing (it looks
 * "-" up in the keychain as a certificate name and finds nothing), and packing
 * has already broken the seal on Electron's own signature: renamed, a new
 * Info.plist, the app's files added. Downloaded, such a bundle is "damaged
 * and can't be opened", with no way past it but the Terminal. Signed ad hoc
 * it is whole, and macOS offers Open Anyway in Privacy & Security instead.
 *
 * Run from scripts/after-pack.cjs, before electron-builder's own signing: with
 * a Developer ID in the keychain that signs over this with the certificate,
 * the hardened runtime and the entitlements, and nothing here is left.
 */
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

const adhocSign = (context) => {
  if (process.platform !== 'darwin') {
    console.log('  • mac-adhoc-sign: not on a Mac, so the app is left unsigned')
    return
  }
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  console.log(`  • mac-adhoc-sign: ${app} is signed ad hoc`)
}

module.exports = { adhocSign }
