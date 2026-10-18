/**
 * A Detected card's time of day, hours and minutes in the system's own way.
 *
 * One formatter for every card: `toLocaleTimeString` with options builds a
 * new one on each call, a tenth of a millisecond, and a long service has
 * hundreds of cards.
 */
const TIME = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' })

export const feedTime = (at: number): string => TIME.format(at)
