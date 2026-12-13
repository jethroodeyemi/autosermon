import React, { Suspense, useRef } from 'react'

/**
 * A screen or editor whose code is fetched when it is first wanted, or sooner.
 *
 * The screens and editors an operator may never open this session used to be
 * parsed with everything else before the first frame. Split out, they load in
 * the quiet after start-up (`preloadLazy`), so by the time one is opened its
 * code is already here: once loaded it renders exactly as an ordinary
 * component would, in the same frame, with no fallback ever shown. Opened
 * before that, it waits for its code with nothing on screen — a few
 * milliseconds from the local disk.
 */
export interface LazyComponent extends React.FC {
  preload: () => Promise<unknown>
}

const all: Array<() => Promise<unknown>> = []

/** For the app's own screens and editors, which take no props. */
export function lazyWithPreload(load: () => Promise<{ default: React.FC }>): LazyComponent {
  let loaded: React.FC | null = null
  let pending: Promise<{ default: React.FC }> | null = null
  const preload = (): Promise<{ default: React.FC }> =>
    (pending ??= load().then((mod) => {
      loaded = mod.default
      return mod
    }))
  const Lazy = React.lazy(preload)
  const Component = (): React.JSX.Element => {
    /*
     * The same element for as long as it is mounted. Opened before its code
     * was in, it stays on the lazy path, which renders the screen itself once
     * loaded; switching to `Loaded` as the code arrived made the next
     * re-render from above a different element, and React built the screen
     * again, dropping what was on it: on 12 Dec a MIDI mapping being taught
     * was lost when a pedal plugged in re-rendered the app, and an editor's
     * unsaved changes could go the same way.
     */
    const Loaded = useRef(loaded).current
    if (Loaded) return <Loaded />
    return (
      <Suspense fallback={null}>
        <Lazy />
      </Suspense>
    )
  }
  all.push(preload)
  return Object.assign(Component, { preload })
}

/**
 * Loads every split-out screen and editor, one after another, once the app is
 * idle: after the first frame, never competing with it.
 */
export function preloadLazy(): void {
  const idle =
    typeof window.requestIdleCallback === 'function'
      ? (fn: () => void): void => void window.requestIdleCallback(fn, { timeout: 4000 })
      : (fn: () => void): void => void window.setTimeout(fn, 1500)
  idle(() => {
    void all.reduce<Promise<unknown>>((chain, load) => chain.then(load).catch(() => undefined), Promise.resolve())
  })
}
