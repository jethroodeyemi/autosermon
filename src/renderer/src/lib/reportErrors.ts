/**
 * Passes on the errors a window does not catch itself, for the error report
 * (services/error-report.ts in main, which scrubs and counts them and sends
 * nothing unless the operator turned error reports on).
 *
 * At most ten a minute from one window: an error in a render loop would
 * otherwise send one per frame.
 */
const PER_MINUTE = 10

export function reportErrors(where: 'operator' | 'output' | 'stream'): void {
  let minute = 0
  let sent = 0
  const pass = (message: string, stack?: string): void => {
    const now = Math.floor(Date.now() / 60_000)
    if (now !== minute) {
      minute = now
      sent = 0
    }
    if (++sent > PER_MINUTE) return
    void window.autosermon['app:reportError']({ where, message, stack }).catch(() => undefined)
  }
  window.addEventListener('error', (event) => {
    const err = event.error
    if (err instanceof Error) pass(`${err.name}: ${err.message}`, err.stack)
    else if (event.message) pass(String(event.message))
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    if (reason instanceof Error) pass(`unhandled rejection: ${reason.name}: ${reason.message}`, reason.stack)
    else pass(`unhandled rejection: ${String(reason).slice(0, 300)}`)
  })
}
