/**
 * Whether the pointer really moved to reach an element.
 *
 * A list that opens or redraws under a resting pointer is sent a mouse event
 * at that same place a moment later. Taken as the operator pointing at a row,
 * it put the highlight back on the row under the pointer after the arrow keys
 * had moved it (the title bar's menus, the command palette). Only a real move
 * points, as in a system menu.
 */
let last = ''

if (typeof window !== 'undefined') {
  // Heard after the element's own handlers (the window is the last stop), so they compare with the move before.
  window.addEventListener('mousemove', (e) => {
    last = `${e.clientX},${e.clientY}`
  })
}

export const pointerMoved = (e: { clientX: number; clientY: number }): boolean => `${e.clientX},${e.clientY}` !== last
