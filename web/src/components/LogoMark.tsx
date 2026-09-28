/**
 * The AutoSermon mark: an A drawn like a steeple, crossed by a live waveform
 * ("Signal A"). Drawn in the text colour, sized by the class it is given; the
 * desktop app's components/LogoMark.tsx and build/brand draw the same thing.
 */
export function LogoMark({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden focusable="false">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path strokeWidth={8} d="M10 56 32 9l22 47" />
        <path strokeWidth={4} d="M18 42h4l3-6 4 10 4-14 4 12 3-4h6" />
      </g>
    </svg>
  )
}
