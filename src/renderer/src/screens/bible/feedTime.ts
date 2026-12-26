/**
 * A Detected card's time of day, hours and minutes in the system's own way.
 *
 * One formatter for every card: `toLocaleTimeString` with options builds a
 * new one on each call, a tenth of a millisecond, and a long service has
 * hundreds of cards.
 */
import { appLocale } from '@shared/i18n'

const TIME = new Intl.DateTimeFormat(appLocale(), { hour: '2-digit', minute: '2-digit' })

export const feedTime = (at: number): string => TIME.format(at)
