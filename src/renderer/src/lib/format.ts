/** Formatting helpers shared across screens. */
import { appLocale, tr, trn } from '@shared/i18n'

export const pad = (n: number): string => String(Math.abs(Math.trunc(n))).padStart(2, '0')

/** 01:23:45 */
export const hms = (seconds: number): string => {
  const s = Math.abs(Math.trunc(seconds))
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

/** 05:09 */
export const ms = (seconds: number): string => {
  const s = Math.abs(Math.trunc(seconds))
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

/** Timer read-out: drops the hour segment under an hour, keeps the sign. */
export const timerDisplay = (seconds: number): string => {
  const neg = seconds < 0
  const s = Math.abs(Math.trunc(seconds))
  const body = s >= 3600 ? hms(s) : `${Math.floor(s / 60)}:${pad(s % 60)}`
  return neg ? `-${body}` : body
}

export const bytes = (n: number): string => {
  if (!n) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export const clockTime = (d = new Date()): string =>
  `${pad(d.getHours())}:${pad(d.getMinutes())}`

/** "10:30 – 10:32" from a start time plus a duration in seconds. */
export const timeRange = (start: string | undefined, duration: number): string => {
  if (!start) return minutes(duration)
  const [h, m] = start.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return minutes(duration)
  const end = new Date(2000, 0, 1, h, m + Math.round(duration / 60))
  return `${start} – ${pad(end.getHours())}:${pad(end.getMinutes())}`
}

export const minutes = (seconds: number): string => tr('{n} min', { n: Math.round(seconds / 60) })

export const relativeDate = (t: number): string => {
  const d = Math.floor((Date.now() - t) / 86_400_000)
  if (d <= 0) return tr('Today')
  if (d === 1) return tr('Yesterday')
  if (d < 7) return trn(d, '{n} day ago', '{n} days ago')
  return new Date(t).toLocaleDateString(appLocale())
}
