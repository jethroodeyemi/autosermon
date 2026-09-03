/**
 * Audience output window.
 *
 * A deliberately minimal renderer: it subscribes to main-process state and
 * paints the program through the same ProgramView the operator previews, so
 * there is exactly one definition of what the congregation sees.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { DisplayLayout, ProgramState, TimerState } from '@shared/types'
import { ProgramView } from './components/slide/ProgramView'
import { useAssetResolver } from './lib/assets'
import { defaultLayouts } from '@shared/defaults'
import './theme/global.css'

const Projection: React.FC = () => {
  const [program, setProgram] = useState<ProgramState | null>(null)
  const [timer, setTimer] = useState<TimerState | null>(null)
  const [layouts, setLayouts] = useState<DisplayLayout[]>(defaultLayouts())
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })

  /** Turns the audience output off, which closes this window. */
  const exitOutput = useCallback(async (): Promise<void> => {
    try {
      await window.autosermon['program:setLive'](false)
    } catch {
      // Nothing useful to say on a screen the congregation may be watching.
    }
  }, [])
  const resolveAsset = useAssetResolver()
  const [showExit, setShowExit] = useState(false)
  const hideAt = useRef<number>(0)

  useEffect(() => {
    const onResize = (): void => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  /*
   * Escape hatch.
   *
   * The output window is frameless, full screen and always on top, so if it
   * lands on the operator's own screen it covers everything with no way back.
   * Any pointer or key activity in this window reveals a close control, which
   * fades again once the input stops.
   *
   * It is deliberately driven by input rather than shown on a timer: a
   * projector has no mouse, so the congregation never sees this, while an
   * operator who is stuck finds it the moment they move the mouse.
   */
  useEffect(() => {
    let timer = 0
    const wake = (): void => {
      hideAt.current = Date.now() + 2600
      setShowExit(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (Date.now() >= hideAt.current) setShowExit(false)
      }, 2700)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void exitOutput()
      else wake()
    }
    window.addEventListener('mousemove', wake)
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('mousemove', wake)
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const exitButton = (
    <button
      type="button"
      onClick={() => void exitOutput()}
      title="Turn the audience output off (Esc)"
      aria-label="Turn the audience output off"
      style={{
        position: 'fixed',
        top: 16,
        right: 16,
        zIndex: 10,
        width: 40,
        height: 40,
        display: 'grid',
        placeItems: 'center',
        borderRadius: 8,
        border: '1px solid rgba(255,255,255,.28)',
        background: 'rgba(0,0,0,.66)',
        backdropFilter: 'blur(6px)',
        color: '#fff',
        fontSize: 20,
        lineHeight: 1,
        cursor: 'pointer',
        // Fades rather than disappearing, so a slow mouse does not lose it.
        opacity: showExit ? 1 : 0,
        pointerEvents: showExit ? 'auto' : 'none',
        transition: 'opacity .18s ease'
      }}
    >
      ✕
    </button>
  )

  if (!program) {
    return (
      <div style={{ width: '100%', height: '100%', background: '#000' }}>{exitButton}</div>
    )
  }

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
        resolveAsset={resolveAsset}
      />
      {exitButton}
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<Projection />)
