/**
 * A new HTTP API token: 32 bytes from the system's secure random source, as
 * hex, so it goes in a header or an address as it is.
 *
 * It authorises control of the screens over the network, so it is not made
 * from ids: theirs are a clock, a counter and Math.random, the same generator
 * that makes the ids every phone on the network can see.
 */
export const newApiToken = (): string => {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
