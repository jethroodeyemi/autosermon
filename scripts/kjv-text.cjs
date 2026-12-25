/**
 * The text of the King James Version the installers carry, by its hash.
 *
 * It is git-ignored (5 MB) and downloaded for each build, so a build is held to
 * it twice: when it is fetched (build-bible.mjs) and in what was packed
 * (after-pack.cjs). On 25 Dec 2026 GitHub refused half the books, and the build
 * went on with another edition, with the psalms' titles and Hebrew letters in
 * their verses. Had it refused only a few, the installer would have gone out
 * without them.
 */
const { createHash } = require('node:crypto')

/** The commit of github.com/aruljohn/Bible-kjv the text is from. */
const KJV_COMMIT = 'a9aa4e55afbb3e095f57e4b14cd1f22c5ee8d7c9'
/** Its 31,102 verses, as `textHash` reads them. */
const KJV_SHA256 = 'cb92b755e98e29b2de2fbb7e70637e53c5464d2625be3e9aac030d72b12bad50'

/** The hash of a BibleDocument's verses: their places and words, and nothing else about the file. */
const textHash = (verses) =>
  createHash('sha256')
    .update((Array.isArray(verses) ? verses : []).map((r) => `${r.b}:${r.c}:${r.v} ${r.t}`).join('\n'))
    .digest('hex')

module.exports = { KJV_COMMIT, KJV_SHA256, textHash }
