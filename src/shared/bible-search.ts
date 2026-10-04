/**
 * Two rules about Bible search that the window and the main process share.
 */

/** Translations that can be starred: the quick buttons beside the version picker. */
export const MAX_STARRED = 5

/**
 * How a quick search (the command palette, the LAN API, the assistant) searches,
 * from Settings → Bible & AI → Search → Mode.
 *
 * Offline is "match words and references": no search by meaning, so nothing is
 * asked of an AI provider. Online is "also match by meaning", which `auto` does
 * when the words found too little. These searches used to send `auto` whatever
 * the setting said, and spent AI credits on a church that had chosen Offline.
 * The Chat tab on the Bible screen sends `ai` for Online, which always adds the
 * meaning matches.
 */
export const quickSearchMode = (searchMode: 'online' | 'offline' | undefined): 'text' | 'auto' =>
  searchMode === 'online' ? 'auto' : 'text'
