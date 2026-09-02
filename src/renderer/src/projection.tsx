/**
 * Audience output window.
 *
 * A deliberately minimal renderer: it subscribes to main-process state and
 * paints the program through the same ProgramView the operator previews, so
 * there is exactly one definition of what the congregation sees.
 */
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { DisplayLayout, ProgramState, TimerState } from '@shared/types'
import { ProgramView } from './components/slide/ProgramView'
import { defaultLayouts } from '@shared/defaults'
import './theme/global.css'

const Projection: React.FC = () => {
  const [program, setProgram] = useState<ProgramState | null>(null)
  const [timer, setTimer] = useState<TimerState | null>(null)
  const [layouts, setLayouts] = useState<DisplayLayout[]>(defaultLayouts())
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })

  useEffect(() => {
    const onResize = (): void => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    void (async () => {
      const [p, t, snap] = await Promise.all([
        window.autosermon['program:state'](),
        window.autosermon['timer:state'](),
        window.autosermon['library:snapshot']()
      ])
      setProgram(p)
      setTimer(t)
      if (snap.layouts.length) setLayouts(snap.layouts)
    })()

    return window.autosermon.on((e) => {
      if (e.type === 'program:state') setProgram(e.state)
      else if (e.type === 'timer:state') setTimer(e.state)
      else if (e.type === 'library:changed') {
        void window.autosermon['library:snapshot']().then((s) => {
          if (s.layouts.length) setLayouts(s.layouts)
        })
      }
    })
  }, [])

  if (!program) return <div style={{ width: '100%', height: '100%', background: '#000' }} />

  // Letterbox the 16:9 canvas inside whatever the projector actually is.
  const width = Math.min(size.w, size.h * (16 / 9))

  return (
    <div style={{ width: '100vw', height: '100vh', background: '#000', display: 'grid', placeItems: 'center' }}>
      <ProgramView
        state={program}
        width={width}
        layouts={layouts}
        timerSeconds={timer?.remaining ?? 0}
        timerActive={timer?.running ?? false}
        resolveAsset={(id) => `asset://media/${id}`}
      />
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<Projection />)
