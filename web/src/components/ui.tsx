/**
 * The small UI kit the site and workspace share.
 *
 * Deliberately tiny: the design is flat surfaces, one-pixel borders and a
 * single inverted accent, so most "components" are a class away from a plain
 * element. Anything more elaborate belongs in the page that needs it.
 */
import Link from 'next/link'
import type { ComponentProps, ReactNode } from 'react'
import s from './ui.module.css'

type Variant = 'primary' | 'default' | 'ghost'
type Size = 'sm' | 'md' | 'lg'

const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ')

const btnClass = (variant: Variant = 'default', size: Size = 'md', className?: string): string =>
  cx(s.btn, s[`btn_${variant}`], s[`btn_${size}`], className)

export function Button({
  variant,
  size,
  className,
  ...rest
}: ComponentProps<'button'> & { variant?: Variant; size?: Size }): React.JSX.Element {
  return <button type="button" className={btnClass(variant, size, className)} {...rest} />
}

export function ButtonLink({
  variant,
  size,
  className,
  ...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }): React.JSX.Element {
  return <Link className={btnClass(variant, size, className)} {...rest} />
}

export function Card({
  title,
  desc,
  actions,
  children,
  className
}: {
  title?: ReactNode
  desc?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cx(s.card, className)}>
      {(title || actions) && (
        <header className={s.cardHead}>
          <div className={s.cardTitleWrap}>
            {title && <h2 className={s.cardTitle}>{title}</h2>}
            {desc && <p className={s.cardDesc}>{desc}</p>}
          </div>
          {actions && <div className={s.cardActions}>{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

/** A label/value line inside a Card. */
export function Row({
  label,
  desc,
  children
}: {
  label: ReactNode
  desc?: ReactNode
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className={s.row}>
      <div className={s.rowMain}>
        <span className={s.rowLabel}>{label}</span>
        {desc && <span className={s.rowDesc}>{desc}</span>}
      </div>
      {children && <div className={s.rowRight}>{children}</div>}
    </div>
  )
}

export function Badge({
  children,
  tone = 'default'
}: {
  children: ReactNode
  tone?: 'default' | 'success' | 'warning' | 'inverted'
}): React.JSX.Element {
  return <span className={cx(s.badge, s[`badge_${tone}`])}>{children}</span>
}

export function Dot({ tone = 'default', pulse }: { tone?: string; pulse?: boolean }): React.JSX.Element {
  const color =
    tone === 'success'
      ? 'var(--success)'
      : tone === 'danger'
        ? 'var(--danger)'
        : tone === 'warning'
          ? 'var(--warning)'
          : 'var(--fg)'
  return <span className={cx(s.dot, pulse && s.dotPulse)} style={{ background: color }} aria-hidden />
}

/** A used/allowance bar. Both the workspace and the account page use this. */
export function Meter({
  used,
  total,
  label,
  hint
}: {
  used: number
  total: number
  label: ReactNode
  hint?: ReactNode
}): React.JSX.Element {
  const pct = total > 0 && Number.isFinite(total) ? Math.min(100, Math.round((used / total) * 100)) : 0
  return (
    <div className={s.meter}>
      <div className={s.meterHead}>
        <span>{label}</span>
        <span className={cx('mono', s.meterNum)}>{pct}% used</span>
      </div>
      <div className={s.meterTrack}>
        <div className={s.meterFill} style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} />
      </div>
      {hint && <span className={s.meterHint}>{hint}</span>}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className={s.empty}>{children}</div>
}

export { cx }
