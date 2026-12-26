/** Test branch only: every text on the screen that did not come from the translations. */
const seen = new Set<string>()
const told = (where: string, text: string): void => {
  const t = text.trim()
  if (!t || t.includes('\u200b') || !/[A-Za-z]{2}/.test(t) || seen.has(t)) return
  seen.add(t)
  console.debug('UNMARKED:' + JSON.stringify([where, t.slice(0, 200)]))
}
const ATTRS = ['title', 'aria-label', 'placeholder', 'alt', 'data-tip', 'aria-description', 'aria-roledescription']
const look = (root: Node): void => {
  if (root.nodeType === Node.TEXT_NODE) {
    const p = root.parentElement
    if (p && !/^(SCRIPT|STYLE|TEXTAREA)$/.test(p.tagName)) told(p.tagName + '.' + String(p.className).slice(0, 40), (root as Text).data)
    return
  }
  if (!(root instanceof Element)) return
  if (/^(SCRIPT|STYLE)$/.test(root.tagName)) return
  for (const a of ATTRS) { const v = root.getAttribute(a); if (v) told(root.tagName + '@' + a, v) }
  for (const c of root.childNodes) look(c)
}
new MutationObserver((all) => {
  for (const m of all) {
    if (m.type === 'attributes') look(m.target)
    else if (m.type === 'characterData') look(m.target)
    else m.addedNodes.forEach(look)
  }
}).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
