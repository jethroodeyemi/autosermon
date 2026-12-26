import './i18n'
import './lib/keyboard'
import './unmarked'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { useStore } from './store'
import { preloadSlideFonts } from './lib/fonts'
import { reportErrors } from './lib/reportErrors'
import './theme/global.css'

// Slide thumbnails and the previews come up in their own fonts from the first frame.
preloadSlideFonts()
reportErrors('operator')

// The store is exposed deliberately: the E2E suite drives the real app through
// it, and it makes the renderer inspectable from devtools during a live service
// when something needs diagnosing on the spot.
;(window as unknown as { __STORE__: typeof useStore }).__STORE__ = useStore

createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
