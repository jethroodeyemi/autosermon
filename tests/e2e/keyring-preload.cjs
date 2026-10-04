/*
 * Loaded before the app, after Playwright's own Electron loader, when
 * AUTOSERMON_E2E_KEYRING=1 (the Linux CI job, which starts a keyring).
 *
 * Playwright's loader adds Chromium's --password-store=basic, so under the
 * harness Linux never uses the keyring a real desktop has, and every licensed
 * translation is refused. Removing the switch puts Chromium's own choice back:
 * the keyring of the desktop it finds, exactly as on a church's computer.
 */
require('electron').app.commandLine.removeSwitch('password-store')
