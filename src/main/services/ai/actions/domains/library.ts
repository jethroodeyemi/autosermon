/**
 * The library: items, folders, playlists (running orders), Recovery, and the
 * text import templates — what the Library tab, the item menus and Settings ›
 * Text import templates do.
 */
import { tr, trn, trx } from '../../../../../shared/i18n'
import { CANVAS, makeId, textSlide } from '@shared/defaults'
import { itemSize, resizeItem, resizeSlide, sameSize, sizeText, withSize } from '@shared/sizes'
import { themeNewSlides } from '@shared/theming'
import { nextPosition, placesAfterDrop } from '@shared/playlist-tree'
import { entryAt } from '@shared/running-order'
import type { Playlist, ServiceItem, TextTemplate } from '@shared/types'
import { buildSize, buildSlide } from '../build'
import { andList, clone, defaultTheme, fieldChanges, gist, link, openItem, paragraphs, q, remember, saveItem } from '../helpers'
import * as R from '../resolve'
import { anyObject, id, int, list, nullable, object, oneOf, opt, pageSize, str, objectOrText } from '../schema'
import { ActionError, type ActionEnv, type ActionSpec } from '../types'

/** A text import template's rules: what changing them changes about every import through it. */
const TEMPLATE_RULES = ['processing', 'simpleSplit', 'everyN', 'regex', 'javascript', 'aiPrompt', 'layouts']

/**
 * How a template splits, from what a call says. A number of lines is only
 * ever read under the everyN split, so a call that gives everyN (2) with no
 * split, or with "line" — every line its own slide — means every N lines: as
 * written, the template it made split on every line and ignored the number.
 */
const splitFor = (a: Record<string, unknown>, fallback: TextTemplate['simpleSplit']): TextTemplate['simpleSplit'] => {
  const n = typeof a.everyN === 'number' ? a.everyN : null
  const asked = a.simpleSplit as TextTemplate['simpleSplit'] | undefined
  if (n !== null && n > 1 && (asked === undefined || asked === 'line')) return 'everyN'
  return asked ?? fallback
}

const ids = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).map((v) => String(v ?? '').trim()).filter(Boolean)

const savePlaylist = async (env: ActionEnv, next: Playlist, before: Playlist | null): Promise<Playlist> => {
  remember(env, 'playlist', next.id, before)
  return env.ctx.invoke('library:savePlaylist', { ...next, updatedAt: Date.now() })
}

/** A playlist entry by name: the item's, or the heading's. */
const entryName = (env: ActionEnv, pl: Playlist, entry: string): string =>
  env.ctx.services.library?.getItem(entry)?.name ?? (pl.separators ?? []).find((s) => s.id === entry)?.name ?? entry

/** A song's order for a card: each slide by its group, else its number. */
const slideOrder = (item: ServiceItem, slideIds: string[]): string =>
  slideIds
    .map((sid) => {
      const at = item.slides.findIndex((s) => s.id === sid)
      return at < 0 ? '?' : item.slides[at].group || String(at + 1)
    })
    .join(', ')

/** A playlist folder's folders (itself first) and the playlists in them. */
const insideFolder = async (env: ActionEnv, id: string): Promise<{ folders: import('@shared/types').PlaylistFolder[]; playlists: Playlist[] }> => {
  const all = await R.playlistFolders(env)
  const ids = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const f of all) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) grew = !!ids.add(f.id)
  }
  return {
    folders: all.filter((f) => ids.has(f.id)),
    playlists: (await R.playlists(env)).filter((p) => p.folderId && ids.has(p.folderId))
  }
}

export const libraryActions: ActionSpec[] = [
  /* ------------------------------------------------------------- items */
  {
    name: 'create_item',
    domain: 'library',
    summary: 'Make a presentation (a song’s words, sermon slides, notices…) with slides, optionally adding it to a playlist.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem', 'library:savePlaylist'],
    notes:
      'slides: a list of slide descriptions (see describe for the slide shape), or plain strings for words-only slides. ' +
      'text: words split into slides at blank lines. The item takes the default theme for new items unless themeId says otherwise (null: none). ' +
      'With no folderId, a song’s words are filed in Songs and the rest in Presentations. playlistId adds it to the end of that running order.',
    args: object({
      name: str('Name of the item.'),
      slides: opt(list(objectOrText('A slide description, or a string of words.'), 'Slides, in order.')),
      text: opt(str('Words to split into slides at blank lines.')),
      folderId: opt(nullable(id('Folder'))),
      playlistId: opt(nullable(id('Playlist to add it to'))),
      themeId: opt(nullable(id('Theme'))),
      size: pageSize('The size of its slides'),
      artist: opt(str('Song author.')),
      ccli: opt(str('CCLI song number.')),
      copyright: opt(str('Copyright line.'))
    }),
    async run(a, env) {
      const theme = a.themeId !== undefined ? (a.themeId ? await R.theme(env, a.themeId, 'slides') : null) : defaultTheme(env)
      const folderId = a.folderId ? (await R.folder(env, a.folderId)).id : null
      const playlist = a.playlistId ? await R.playlist(env, a.playlistId) : null
      const size = a.size === undefined ? CANVAS : buildSize(a.size)
      const slides = ((a.slides as unknown[] | undefined) ?? []).map((spec, i) => buildSlide(spec, env, `slides[${i}]`, size))
      if (typeof a.text === 'string') for (const words of paragraphs(a.text)) slides.push(resizeSlide(textSlide(words), size))
      const now = Date.now()
      const item: ServiceItem = {
        id: makeId(),
        // Saved, it is a song if its words are one's (shared/lyrics.ts).
        kind: 'presentation',
        name: String(a.name).trim() || tr('Untitled presentation'),
        color: '#8b9cf5',
        slides: themeNewSlides(slides, theme),
        tags: [],
        arrangement: null,
        folderId,
        themeId: theme?.id ?? null,
        createdAt: now,
        updatedAt: now,
        ...(typeof a.artist === 'string' ? { artist: a.artist } : {}),
        ...(typeof a.ccli === 'string' ? { ccli: a.ccli } : {}),
        ...(typeof a.copyright === 'string' ? { copyright: a.copyright } : {})
      }
      const saved = await saveItem(env, withSize(item, size), null)
      if (playlist) await savePlaylist(env, { ...playlist, itemIds: [...playlist.itemIds, saved.id] }, playlist)
      return {
        summary: playlist
          ? trn(saved.slides.length, 'Created {name} with {n} slide in {playlist}', 'Created {name} with {n} slides in {playlist}', { name: q(saved.name), playlist: q(playlist.name) })
          : trn(saved.slides.length, 'Created {name} with {n} slide', 'Created {name} with {n} slides', { name: q(saved.name) }),
        data: { itemId: saved.id, slides: saved.slides.length, folderId: saved.folderId ?? null, themeId: saved.themeId ?? null, ...(playlist ? { playlistId: playlist.id } : {}) },
        link: openItem(saved.id)
      }
    }
  },
  {
    name: 'update_item',
    domain: 'library',
    summary: 'Rename an item, move it to another folder, or change its credits, tags, arrangement or the size of its slides.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveItem'],
    notes:
      'arrangement: slide indices in playback order (a slide may repeat), or null for the natural order. ' +
      'Items have no type to choose: one whose words are lyrics is followed as it is sung. One that is not followed so is told by a folder named for songs, by sections (Verse 1, Chorus) or by its CCLI number.',
    args: object({
      itemId: id('Item'),
      name: opt(str('New name.')),
      folderId: opt(nullable(id('Folder to move it to'))),
      size: pageSize('The size of its slides'),
      artist: opt(str('Song author.')),
      ccli: opt(str('CCLI number.')),
      copyright: opt(str('Copyright line.')),
      tags: opt(list(str('A tag.'), 'Tags, replacing the old ones.')),
      arrangement: opt(nullable(list(int('Slide index.'), 'Slide order for playback.')))
    }),
    // A song order of its own, replaced or dropped, is the church's work going.
    async loses(a, env) {
      if (a.arrangement === undefined) return []
      const item = await R.item(env, a.itemId)
      const was = item.arrangement ?? []
      if (!was.length) return []
      if (a.arrangement === null) return [tr('Drop the song order of {name} ({order}); it plays its slides in order', { name: q(item.name), order: slideOrder(item, was) })]
      const next = (a.arrangement as number[]).map((n) => item.slides[R.slideIndex(item, n)].id)
      if (next.join('|') === was.join('|')) return []
      return [tr('Replace the song order of {name}: {before} → {after}', { name: q(item.name), before: slideOrder(item, was), after: slideOrder(item, next) })]
    },
    async run(a, env) {
      const before = await R.item(env, a.itemId)
      const size = a.size === undefined ? itemSize(before) : buildSize(a.size)
      const next = clone(resizeItem(before, size))
      const changed: string[] = sameSize(size, itemSize(before)) ? [] : ['resized']
      if (typeof a.name === 'string' && a.name.trim()) {
        next.name = a.name.trim()
        changed.push('renamed')
      }
      if (a.folderId !== undefined) {
        next.folderId = a.folderId ? (await R.folder(env, a.folderId)).id : null
        changed.push('moved')
      }
      if (typeof a.artist === 'string') next.artist = a.artist
      if (typeof a.ccli === 'string') next.ccli = a.ccli
      if (typeof a.copyright === 'string') next.copyright = a.copyright
      if (Array.isArray(a.tags)) next.tags = a.tags.map(String)
      if (a.arrangement !== undefined) {
        if (a.arrangement === null) next.arrangement = null
        else {
          const order = (a.arrangement as number[]).map((n) => R.slideIndex(next, n))
          next.arrangement = order.map((n) => next.slides[n].id)
        }
      }
      const saved = await saveItem(env, next, before)
      const folder = a.folderId ? (await R.folders(env)).find((f) => f.id === saved.folderId)?.name : null
      return {
        summary: [
          tr('Updated {name}', { name: q(saved.name) }),
          folder ? tr('now in {folder}', { folder: q(folder) }) : '',
          sameSize(size, itemSize(before)) ? '' : tr('slides now {size}', { size: sizeText(size) })
        ]
          .filter(Boolean)
          .join(', '),
        data: { itemId: saved.id, name: saved.name, folderId: saved.folderId ?? null, changed },
        link: openItem(saved.id)
      }
    }
  },
  {
    name: 'duplicate_item',
    domain: 'library',
    summary: 'Copy an item ("… copy"), optionally into a playlist after the original.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:duplicateItem', 'library:savePlaylist'],
    args: object({ itemId: id('Item'), playlistId: opt(id('Playlist to put the copy in')) }),
    async run(a, env) {
      const source = await R.item(env, a.itemId)
      const copy = await env.ctx.invoke('library:duplicateItem', source.id)
      remember(env, 'item', copy.id, null)
      if (a.playlistId) {
        const pl = await R.playlist(env, a.playlistId)
        // After the copy the operator is on, for an item the running order holds twice.
        const open = env.open?.playlistId === pl.id && env.open.itemId === source.id ? env.open.at : null
        const at = entryAt(pl, source.id, open)
        const itemIds = pl.itemIds.slice()
        itemIds.splice(at < 0 ? itemIds.length : at + 1, 0, copy.id)
        await savePlaylist(env, { ...pl, itemIds }, pl)
      }
      return { summary: tr('Copied {name} as {name2}', { name: q(source.name), name2: q(copy.name) }), data: { itemId: copy.id, name: copy.name }, link: openItem(copy.id) }
    }
  },
  {
    name: 'delete_item',
    domain: 'library',
    summary: 'Delete an item (it goes to Recovery and leaves every playlist).',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteItem'],
    args: object({ itemId: id('Item') }),
    async describeCall(a, env) {
      const item = await R.item(env, a.itemId)
      return trn(
        item.slides.length,
        'Delete {name} ({n} slide); it can be restored from Recovery',
        'Delete {name} ({n} slides); it can be restored from Recovery',
        { name: q(item.name) }
      )
    },
    async run(a, env) {
      const item = await R.item(env, a.itemId)
      await env.ctx.invoke('library:deleteItem', item.id)
      remember(env, 'item', item.id, item, true)
      return { summary: tr('Deleted {name} (in Recovery)', { name: q(item.name) }), data: { itemId: item.id }, link: link(tr('Recovery'), { kind: 'settings', page: 'recovery' }) }
    }
  },
  {
    name: 'restore_deleted',
    domain: 'library',
    summary: 'Bring an item, playlist or schedule back from Recovery.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:restoreItem'],
    notes: 'ids are listed by read scope "recovery".',
    args: object({ id: str('The Recovery entry id.') }),
    async run(a, env) {
      const deleted = (await env.ctx.invoke('library:parts', ['trash'], null)).deleted ?? []
      const entry = R.pick(deleted.map((d) => ({ ...d, name: d.name })), a.id, 'Recovery entry', 'read scope "recovery" lists them.')
      await env.ctx.invoke('library:restoreItem', entry.id)
      return { summary: tr('Restored {name} from Recovery', { name: q(entry.name) }), data: { id: entry.id, kind: entry.kind } }
    }
  },
  {
    name: 'purge_deleted',
    domain: 'library',
    summary: 'Remove one Recovery entry for good, or empty Recovery.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:purgeDeleted'],
    args: object({ id: opt(str('The Recovery entry id; leave out to empty Recovery.')) }),
    async describeCall(a, env) {
      const deleted = (await env.ctx.invoke('library:parts', ['trash'], null)).deleted ?? []
      if (!a.id) return trn(deleted.length, 'Empty Recovery for good ({n} entry); this cannot be undone', 'Empty Recovery for good ({n} entries); this cannot be undone')
      const entry = deleted.find((d) => d.id === a.id)
      return tr('Remove {name} from Recovery for good; this cannot be undone', { name: q(entry?.name ?? String(a.id)) })
    },
    async run(a, env) {
      const deleted = (await env.ctx.invoke('library:parts', ['trash'], null)).deleted ?? []
      if (a.id) {
        const entry = R.pick(deleted, a.id, 'Recovery entry')
        await env.ctx.invoke('library:purgeDeleted', entry.id)
        return { summary: tr('Removed {name} for good', { name: q(entry.name) }) }
      }
      await env.ctx.invoke('library:purgeDeleted')
      return { summary: trn(deleted.length, 'Emptied Recovery ({n} entry)', 'Emptied Recovery ({n} entries)') }
    }
  },

  /* ------------------------------------------------------------ folders */
  {
    name: 'create_folder',
    domain: 'library',
    summary: 'Make a library folder, optionally inside another.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveFolder'],
    args: object({ name: str('Folder name.'), parentId: opt(nullable(id('Parent folder'))) }),
    async run(a, env) {
      const parentId = a.parentId ? (await R.folder(env, a.parentId)).id : null
      const saved = await env.ctx.invoke('library:saveFolder', { id: makeId(), name: String(a.name).trim() || 'New folder', parentId })
      remember(env, 'folder', saved.id, null)
      return { summary: tr('Made folder {name}', { name: q(saved.name) }), data: { folderId: saved.id }, link: link(trx('verb', 'Open'), { kind: 'folder', id: saved.id }) }
    }
  },
  {
    name: 'update_folder',
    domain: 'library',
    summary: 'Rename a folder or move it under another.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveFolder'],
    args: object({ folderId: id('Folder'), name: opt(str('New name.')), parentId: opt(nullable(id('New parent folder'))) }),
    async run(a, env) {
      const before = await R.folder(env, a.folderId)
      const next = { ...before }
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (a.parentId !== undefined) next.parentId = a.parentId ? (await R.folder(env, a.parentId)).id : null
      remember(env, 'folder', before.id, before)
      const saved = await env.ctx.invoke('library:saveFolder', next)
      return { summary: tr('Updated folder {name}', { name: q(saved.name) }), data: { folderId: saved.id }, link: link(trx('verb', 'Open'), { kind: 'folder', id: saved.id }) }
    }
  },
  {
    name: 'duplicate_folder',
    domain: 'library',
    summary: 'Copy a library folder ("… copy") with copies of the folders and items in it.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:duplicateFolder'],
    store: ['duplicateFolder'],
    args: object({ folderId: id('Folder') }),
    async run(a, env) {
      const source = await R.folder(env, a.folderId)
      const { folders, items } = await env.ctx.invoke('library:duplicateFolder', source.id)
      // Undone newest first: the items, then the folders from the inside out.
      for (const folder of folders) remember(env, 'folder', folder.id, null)
      for (const one of items) remember(env, 'item', one, null)
      const [copy] = folders
      return {
        summary: trn(items.length, 'Copied folder {name} as {copy}, with {n} item', 'Copied folder {name} as {copy}, with {n} items', { name: q(source.name), copy: q(copy!.name) }),
        data: { folderId: copy!.id },
        link: link(trx('verb', 'Open'), { kind: 'folder', id: copy!.id })
      }
    }
  },
  {
    name: 'delete_folder',
    domain: 'library',
    summary: 'Delete a folder with everything in it: its items and folders go to Recovery as one entry, where they can be restored.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteFolder'],
    args: object({ folderId: id('Folder') }),
    async describeCall(a, env) {
      const folder = await R.folder(env, a.folderId)
      const all = await R.folders(env)
      const inside = new Set([folder.id])
      for (let grew = true; grew; ) {
        grew = false
        for (const f of all) if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) grew = !!inside.add(f.id)
      }
      const held = (await R.allItems(env)).filter((i) => i.folderId && inside.has(i.folderId)).length
      return held
        ? trn(held, 'Delete the folder {name} and its {n} item', 'Delete the folder {name} and its {n} items', { name: q(folder.name) })
        : tr('Delete the folder {name}', { name: q(folder.name) })
    },
    async run(a, env) {
      const folder = await R.folder(env, a.folderId)
      remember(env, 'folder', folder.id, folder, true)
      await env.ctx.invoke('library:deleteFolder', folder.id)
      return { summary: tr('Deleted folder {name}', { name: q(folder.name) }) }
    }
  },

  /* --------------------------------------------------- playlist folders */
  {
    name: 'create_playlist_folder',
    domain: 'library',
    summary: 'Make a playlist folder, to group playlists (a year of Sundays, the youth services).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylistFolder'],
    store: ['savePlaylistFolder'],
    args: object({ name: str('Folder name.'), parentId: opt(id('Playlist folder to make it in; the top of the list when left out')) }),
    async run(a, env) {
      const parent = a.parentId ? await R.playlistFolder(env, a.parentId) : null
      const position = nextPosition(await R.playlists(env), await R.playlistFolders(env), parent?.id ?? null)
      const saved = await env.ctx.invoke('library:savePlaylistFolder', {
        id: makeId(),
        name: String(a.name).trim() || 'New folder',
        parentId: parent?.id ?? null,
        ...(position !== undefined ? { position } : {})
      })
      remember(env, 'playlistFolder', saved.id, null)
      return { summary: tr('Made playlist folder {name}', { name: q(saved.name) }), data: { playlistFolderId: saved.id } }
    }
  },
  {
    name: 'rename_playlist_folder',
    domain: 'library',
    summary: 'Rename a playlist folder.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylistFolder'],
    args: object({ folderId: id('Playlist folder'), name: str('New name.') }),
    async run(a, env) {
      const folder = await R.playlistFolder(env, a.folderId)
      remember(env, 'playlistFolder', folder.id, folder)
      const saved = await env.ctx.invoke('library:savePlaylistFolder', { ...folder, name: String(a.name).trim() || folder.name })
      return { summary: tr('Renamed {name} to {name2}', { name: q(folder.name), name2: q(saved.name) }) }
    }
  },
  {
    name: 'duplicate_playlist_folder',
    domain: 'library',
    summary: 'Copy a playlist folder ("… copy") with copies of the folders and playlists in it; the items in them are not copied.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:duplicatePlaylistFolder'],
    store: ['duplicatePlaylistFolder'],
    args: object({ folderId: id('Playlist folder') }),
    async run(a, env) {
      const source = await R.playlistFolder(env, a.folderId)
      const { folders, playlists } = await env.ctx.invoke('library:duplicatePlaylistFolder', source.id)
      for (const folder of folders) remember(env, 'playlistFolder', folder.id, null)
      for (const one of playlists) remember(env, 'playlist', one, null)
      const [copy] = folders
      return {
        summary: trn(playlists.length, 'Copied the playlist folder {name} as {copy}, with {n} playlist', 'Copied the playlist folder {name} as {copy}, with {n} playlists', { name: q(source.name), copy: q(copy!.name) }),
        data: { folderId: copy!.id }
      }
    }
  },
  {
    name: 'delete_playlist_folder',
    domain: 'library',
    summary: 'Delete a playlist folder with the folders in it; its playlists go to Recovery, each restorable.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deletePlaylistFolder'],
    store: ['deletePlaylistFolder'],
    args: object({ folderId: id('Playlist folder') }),
    async describeCall(a, env) {
      const folder = await R.playlistFolder(env, a.folderId)
      const inside = await insideFolder(env, folder.id)
      return inside.playlists.length
        ? trn(
            inside.playlists.length,
            'Delete the playlist folder {name} and its {n} playlist',
            'Delete the playlist folder {name} and its {n} playlists',
            { name: q(folder.name) }
          )
        : tr('Delete the playlist folder {name}', { name: q(folder.name) })
    },
    async run(a, env) {
      const folder = await R.playlistFolder(env, a.folderId)
      const inside = await insideFolder(env, folder.id)
      // Undone last first: the folders are made again before their playlists come back.
      for (const pl of inside.playlists) remember(env, 'playlist', pl.id, pl, true)
      for (const f of [...inside.folders].reverse()) remember(env, 'playlistFolder', f.id, f)
      await env.ctx.invoke('library:deletePlaylistFolder', folder.id)
      return { summary: tr('Deleted playlist folder {name}', { name: q(folder.name) }), data: { playlists: inside.playlists.length } }
    }
  },
  {
    name: 'move_playlist',
    domain: 'library',
    summary: 'Move a playlist or playlist folder: into a folder or to the top of the list, and before another one there, as dragging it does.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:arrangePlaylists'],
    store: ['arrangePlaylists'],
    notes: 'id: a playlist or a playlist folder. folderId null (or left out with no before): the top of the list. before: a playlist or folder already in that list; left out, it goes at the end.',
    args: object({
      id: id('Playlist or playlist folder'),
      folderId: opt(nullable(id('Playlist folder it goes in; null for the top of the list'))),
      before: opt(id('Playlist or folder it goes before, in that list'))
    }),
    async run(a, env) {
      const playlists = await R.playlists(env)
      const folders = await R.playlistFolders(env)
      // By id, or by a name no other playlist or folder has.
      const nodes = [
        ...playlists.map((p) => ({ kind: 'playlist' as const, id: p.id, name: p.name })),
        ...folders.map((f) => ({ kind: 'folder' as const, id: f.id, name: f.name }))
      ]
      const how = 'read scopes "playlists" and "playlistFolders" list them.'
      const node = R.pick(nodes, a.id, 'playlist or playlist folder', how)
      const before = a.before ? R.pick(nodes, a.before, 'playlist or playlist folder', how) : null
      const into = a.folderId ? await R.playlistFolder(env, a.folderId) : null
      const places = before
        ? placesAfterDrop(playlists, folders, node, before, 'before')
        : placesAfterDrop(playlists, folders, node, into ? { kind: 'folder', id: into.id } : null, 'into')
      if (!places) throw new ActionError(node.kind === 'folder' ? 'A folder cannot go inside itself.' : 'It is already there.')
      // before decides the list; a folderId that names another one is refused, not ignored.
      const parentId = places[0]?.parentId ?? null
      if (before && a.folderId !== undefined && parentId !== (into?.id ?? null)) {
        const actual = folders.find((f) => f.id === parentId)
        throw new ActionError(
          `${q(before.name)} is ${actual ? `in ${q(actual.name)}` : 'at the top of the list'}, not ${into ? `in ${q(into.name)}` : 'at the top of the list'}. Give a before in that list, or leave out folderId.`
        )
      }
      for (const place of places) {
        if (place.kind === 'playlist') {
          const was = playlists.find((p) => p.id === place.id)
          if (was) remember(env, 'playlist', was.id, was)
        } else {
          const was = folders.find((f) => f.id === place.id)
          if (was) remember(env, 'playlistFolder', was.id, was)
        }
      }
      await env.ctx.invoke('library:arrangePlaylists', places)
      // Said from where it went, which before decides when there is one.
      const dest = folders.find((f) => f.id === parentId)
      const name = q(node.name)
      const summary = before
        ? dest
          ? tr('Moved {name} before {other} in {folder}', { name, other: q(before.name), folder: q(dest.name) })
          : tr('Moved {name} before {other}', { name, other: q(before.name) })
        : dest
          ? tr('Moved {name} to {collection}', { name, collection: q(dest.name) })
          : tr('Moved {name} to the top of the list', { name })
      // The list it went into, in its new order.
      return { summary, data: { order: places.map((place) => place.id) } }
    }
  },

  /* ---------------------------------------------------------- playlists */
  {
    name: 'create_playlist',
    domain: 'library',
    summary: 'Make a playlist (a service running order), optionally filled with items in order.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({
      name: str('Playlist name.'),
      itemIds: opt(list(id('Item'), 'Items in service order.')),
      date: opt(str('Service date, YYYY-MM-DD.')),
      notes: opt(str('Notes.')),
      folderId: opt(id('Playlist folder to make it in; the top of the list when left out'))
    }),
    async run(a, env) {
      const items: ServiceItem[] = []
      for (const ref of ids(a.itemIds ?? [])) items.push(await R.item(env, ref))
      const folder = a.folderId ? await R.playlistFolder(env, a.folderId) : null
      const position = nextPosition(await R.playlists(env), await R.playlistFolders(env), folder?.id ?? null)
      const now = Date.now()
      const saved = await env.ctx.invoke('library:savePlaylist', {
        id: makeId(),
        name: String(a.name).trim() || 'New service',
        itemIds: items.map((i) => i.id),
        ...(folder ? { folderId: folder.id } : {}),
        ...(position !== undefined ? { position } : {}),
        ...(typeof a.date === 'string' && a.date ? { date: a.date } : {}),
        ...(typeof a.notes === 'string' ? { notes: a.notes } : {}),
        createdAt: now,
        updatedAt: now
      })
      remember(env, 'playlist', saved.id, null)
      return {
        summary: trn(items.length, 'Made playlist {name} with {n} item', 'Made playlist {name} with {n} items', { name: q(saved.name) }),
        data: { playlistId: saved.id, itemIds: saved.itemIds },
        link: link(trx('verb', 'Open'), { kind: 'playlist', id: saved.id })
      }
    }
  },
  {
    name: 'update_playlist',
    domain: 'library',
    summary: 'Rename a playlist or change its date or notes.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({ playlistId: id('Playlist'), name: opt(str('New name.')), date: opt(str('YYYY-MM-DD.')), notes: opt(str('Notes.')) }),
    async loses(a, env) {
      if (typeof a.notes !== 'string') return []
      const pl = await R.playlist(env, a.playlistId)
      return pl.notes?.trim() && pl.notes !== a.notes ? [tr('Replace the notes of {name} (“{notes}”)', { name: q(pl.name), notes: gist(pl.notes) })] : []
    },
    async run(a, env) {
      const before = await R.playlist(env, a.playlistId)
      const next = clone(before)
      if (typeof a.name === 'string' && a.name.trim()) next.name = a.name.trim()
      if (typeof a.date === 'string') next.date = a.date
      if (typeof a.notes === 'string') next.notes = a.notes
      const saved = await savePlaylist(env, next, before)
      return { summary: tr('Updated playlist {name}', { name: q(saved.name) }), data: { playlistId: saved.id }, link: link(trx('verb', 'Open'), { kind: 'playlist', id: saved.id }) }
    }
  },
  {
    name: 'add_to_playlist',
    domain: 'library',
    summary: 'Add items to a playlist, at the end or at a position.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({
      playlistId: id('Playlist'),
      itemIds: list(id('Item'), 'Items to add, in order.'),
      at: opt(int('0-based position in the running order; the end when left out.', { minimum: 0 }))
    }),
    async run(a, env) {
      const before = await R.playlist(env, a.playlistId)
      const items: ServiceItem[] = []
      for (const ref of ids(a.itemIds)) items.push(await R.item(env, ref))
      const itemIds = before.itemIds.slice()
      const at = typeof a.at === 'number' ? Math.min(a.at, itemIds.length) : itemIds.length
      itemIds.splice(at, 0, ...items.map((i) => i.id))
      const saved = await savePlaylist(env, { ...before, itemIds }, before)
      return {
        summary: tr('Added {name} to {playlist}', { name: items.map((i) => q(i.name)).join(', '), playlist: q(saved.name) }),
        data: { playlistId: saved.id, itemIds: saved.itemIds },
        link: link(trx('verb', 'Open'), { kind: 'playlist', id: saved.id })
      }
    }
  },
  {
    name: 'remove_from_playlist',
    domain: 'library',
    summary: 'Take items or headings out of a playlist (they stay in the library).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({ playlistId: id('Playlist'), itemIds: list(str('Item or heading id.'), 'What to take out.') }),
    async loses(a, env) {
      const pl = await R.playlist(env, a.playlistId)
      const gone = ids(a.itemIds).filter((g) => pl.itemIds.includes(g))
      // One it does not hold is refused when it runs; there is nothing to put to the operator.
      if (!gone.length || gone.length !== ids(a.itemIds).length) return []
      return [
        tr('Take {names} out of the running order {playlist} (they stay in the library)', {
          names: andList(gone.map((g) => q(entryName(env, pl, g)))),
          playlist: q(pl.name)
        })
      ]
    },
    async run(a, env) {
      const before = await R.playlist(env, a.playlistId)
      const gone = new Set(ids(a.itemIds))
      const missing = [...gone].filter((g) => !before.itemIds.includes(g))
      if (missing.length) throw new ActionError(`${q(before.name)} does not hold ${missing.join(', ')}. read scope "playlist" shows what it holds.`)
      const saved = await savePlaylist(env, { ...before, itemIds: before.itemIds.filter((i) => !gone.has(i)) }, before)
      return { summary: tr('Took {size} out of {name}', { size: gone.size, name: q(saved.name) }), data: { playlistId: saved.id, itemIds: saved.itemIds } }
    }
  },
  {
    name: 'reorder_playlist',
    domain: 'library',
    summary: 'Put a playlist in a new order (every entry, headings included).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({ playlistId: id('Playlist'), order: list(str('Item or heading id.'), 'Every entry, in the new order.') }),
    async loses(a, env) {
      const pl = await R.playlist(env, a.playlistId)
      const order = ids(a.order)
      const same = order.length === pl.itemIds.length && [...order].sort().join('|') === [...pl.itemIds].sort().join('|')
      // An order that is not the playlist's own entries is refused when it runs.
      if (!same || order.join('|') === pl.itemIds.join('|')) return []
      const names = (list: string[]): string => list.map((e) => entryName(env, pl, e)).join(', ')
      return [tr('Put the running order {name} in a new order: {before} → {after}', { name: q(pl.name), before: names(pl.itemIds), after: names(order) })]
    },
    async run(a, env) {
      const before = await R.playlist(env, a.playlistId)
      const order = ids(a.order)
      const same = order.length === before.itemIds.length && [...order].sort().join('|') === [...before.itemIds].sort().join('|')
      if (!same) throw new ActionError(`order must list every entry of ${q(before.name)} exactly once: ${before.itemIds.join(', ')}.`)
      const saved = await savePlaylist(env, { ...before, itemIds: order }, before)
      return { summary: tr('Reordered {name}', { name: q(saved.name) }), data: { playlistId: saved.id, itemIds: saved.itemIds } }
    }
  },
  {
    name: 'add_playlist_heading',
    domain: 'library',
    summary: 'Put a section heading into a playlist ("Worship", "Sermon").',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({ playlistId: id('Playlist'), name: str('Heading.'), at: opt(int('0-based position; the end when left out.', { minimum: 0 })) }),
    async run(a, env) {
      const before = await R.playlist(env, a.playlistId)
      const heading = { id: makeId(), name: String(a.name).trim() || tr('Section') }
      const itemIds = before.itemIds.slice()
      itemIds.splice(typeof a.at === 'number' ? Math.min(a.at, itemIds.length) : itemIds.length, 0, heading.id)
      const saved = await savePlaylist(env, { ...before, itemIds, separators: [...(before.separators ?? []), heading] }, before)
      return { summary: tr('Added the heading {name} to {name2}', { name: q(heading.name), name2: q(saved.name) }), data: { playlistId: saved.id, headingId: heading.id } }
    }
  },
  {
    name: 'rename_playlist_heading',
    domain: 'library',
    summary: 'Rename a heading in a playlist.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:savePlaylist'],
    args: object({ playlistId: id('Playlist'), headingId: str('Heading id.'), name: str('New heading.') }),
    async run(a, env) {
      const before = await R.playlist(env, a.playlistId)
      const sep = (before.separators ?? []).find((s) => s.id === a.headingId)
      if (!sep) throw new ActionError(`${q(before.name)} has no heading ${String(a.headingId)}.`)
      const separators = (before.separators ?? []).map((s) => (s.id === sep.id ? { ...s, name: String(a.name).trim() || s.name } : s))
      await savePlaylist(env, { ...before, separators }, before)
      return { summary: tr('Renamed the heading to {name}', { name: q(String(a.name)) }) }
    }
  },
  {
    name: 'delete_playlist',
    domain: 'library',
    summary: 'Delete a playlist (to Recovery); its items stay in the library.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deletePlaylist'],
    args: object({ playlistId: id('Playlist') }),
    async describeCall(a, env) {
      const pl = await R.playlist(env, a.playlistId)
      return tr('Delete the playlist {name} ({count} entries); its items stay, and it can be restored from Recovery', { name: q(pl.name), count: pl.itemIds.length })
    },
    async run(a, env) {
      const pl = await R.playlist(env, a.playlistId)
      await env.ctx.invoke('library:deletePlaylist', pl.id)
      remember(env, 'playlist', pl.id, pl, true)
      return { summary: tr('Deleted playlist {name} (in Recovery)', { name: q(pl.name) }) }
    }
  },

  /* ---------------------------------------------------------- templates */
  {
    name: 'create_template',
    domain: 'library',
    summary: 'Make a text import template (how Import text splits words into slides).',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTemplate'],
    notes:
      'processing: simple (split by simpleSplit: line, paragraph, sentence, everyN lines), regex (a pattern whose matches are slides), ' +
      'javascript (a function body given the text, returning a list of strings), ai (aiPrompt tells the model how to make slides). ' +
      'layouts: how many text boxes a slide may have, 1–6. scripture: {autoLoad, translation, verseNumbers}.',
    args: object({
      name: str('Template name.'),
      processing: opt(oneOf(['simple', 'regex', 'javascript', 'ai'], 'How the text is split.')),
      simpleSplit: opt(oneOf(['line', 'paragraph', 'sentence', 'everyN'], 'For simple processing.')),
      everyN: opt(int('Lines per slide with everyN.', { minimum: 1, maximum: 40 })),
      regex: opt(str('Pattern, for regex processing.')),
      javascript: opt(str('Function body, for javascript processing.')),
      aiPrompt: opt(str('Instructions, for ai processing.')),
      color: opt(str('Badge colour.')),
      initials: opt(str('Two-letter badge.')),
      layouts: opt(list(int('Text boxes per slide, 1-6.'), 'Layouts it may use.')),
      scripture: opt(anyObject('{autoLoad, translation, verseNumbers: superscript|inline|hidden}.'))
    }),
    async run(a, env) {
      const now = Date.now()
      const name = String(a.name).trim() || 'New template'
      const saved = await env.ctx.invoke('library:saveTemplate', {
        id: makeId(),
        name,
        initials: typeof a.initials === 'string' && a.initials ? a.initials : name.slice(0, 2),
        color: typeof a.color === 'string' ? a.color : '#4f46e5',
        processing: (a.processing as TextTemplate['processing']) ?? 'simple',
        simpleSplit: splitFor(a, 'paragraph'),
        everyN: typeof a.everyN === 'number' ? a.everyN : 2,
        regex: typeof a.regex === 'string' ? a.regex : '',
        javascript: typeof a.javascript === 'string' ? a.javascript : '',
        aiPrompt: typeof a.aiPrompt === 'string' ? a.aiPrompt : '',
        aiProvider: '',
        aiModel: '',
        layouts: Array.isArray(a.layouts) ? (a.layouts as number[]) : [1],
        scripture: { autoLoad: false, translation: env.ctx.settings().bible.defaultTranslation, verseNumbers: 'superscript', ...((a.scripture as object) ?? {}) },
        createdAt: now,
        updatedAt: now
      } as TextTemplate)
      remember(env, 'template', saved.id, null)
      return { summary: tr('Made the template {name}', { name: q(saved.name) }), data: { templateId: saved.id }, link: link(trx('verb', 'Open'), { kind: 'settings', page: 'templates' }) }
    }
  },
  {
    name: 'update_template',
    domain: 'library',
    summary: 'Change a text import template.',
    risk: 'change',
    runs: 'main',
    ipc: ['library:saveTemplate'],
    args: object({
      templateId: id('Template'),
      name: opt(str('New name.')),
      processing: opt(oneOf(['simple', 'regex', 'javascript', 'ai'], 'How the text is split.')),
      simpleSplit: opt(oneOf(['line', 'paragraph', 'sentence', 'everyN'], 'For simple processing.')),
      everyN: opt(int('Lines per slide.', { minimum: 1, maximum: 40 })),
      regex: opt(str('Pattern.')),
      javascript: opt(str('Function body.')),
      aiPrompt: opt(str('Instructions.')),
      color: opt(str('Badge colour.')),
      initials: opt(str('Badge.')),
      layouts: opt(list(int('Text boxes per slide.'), 'Layouts.')),
      scripture: opt(anyObject('{autoLoad, translation, verseNumbers}.'))
    }),
    // How it splits words is the template; its name and badge are not.
    async loses(a, env) {
      const before = await R.template(env, a.templateId)
      const was = before as unknown as Record<string, unknown>
      const next: Record<string, unknown> = { ...was }
      for (const key of TEMPLATE_RULES) if (a[key] !== undefined) next[key] = a[key]
      if (a.everyN !== undefined || a.simpleSplit !== undefined) next.simpleSplit = splitFor(a, before.simpleSplit)
      if (a.scripture) next.scripture = { ...before.scripture, ...(a.scripture as object) }
      const changes = fieldChanges(was, next, [...TEMPLATE_RULES, 'scripture'])
      return changes.length ? [tr('Change how the template {name} splits words: {changes}', { name: q(before.name), changes: changes.join(', ') })] : []
    },
    async run(a, env) {
      const before = await R.template(env, a.templateId)
      const next = clone(before) as unknown as Record<string, unknown>
      for (const key of ['name', 'processing', 'simpleSplit', 'everyN', 'regex', 'javascript', 'aiPrompt', 'color', 'initials', 'layouts']) {
        if (a[key] !== undefined) next[key] = a[key]
      }
      if (a.everyN !== undefined || a.simpleSplit !== undefined) next.simpleSplit = splitFor(a, before.simpleSplit)
      if (a.scripture) next.scripture = { ...before.scripture, ...(a.scripture as object) }
      remember(env, 'template', before.id, before)
      const saved = await env.ctx.invoke('library:saveTemplate', next as unknown as TextTemplate)
      return { summary: tr('Updated the template {name}', { name: q(saved.name) }), data: { templateId: saved.id } }
    }
  },
  {
    name: 'delete_template',
    domain: 'library',
    summary: 'Delete a text import template.',
    risk: 'destructive',
    runs: 'main',
    ipc: ['library:deleteTemplate'],
    args: object({ templateId: id('Template') }),
    async describeCall(a, env) {
      return tr('Delete the text import template {name}', { name: q((await R.template(env, a.templateId)).name) })
    },
    async run(a, env) {
      const tpl = await R.template(env, a.templateId)
      remember(env, 'template', tpl.id, tpl)
      await env.ctx.invoke('library:deleteTemplate', tpl.id)
      return { summary: tr('Deleted the template {name}', { name: q(tpl.name) }) }
    }
  },
  {
    name: 'proofread',
    domain: 'library',
    summary: 'Correct spelling, grammar and punctuation in some text, keeping the voice and any quoted scripture.',
    risk: 'read',
    runs: 'main',
    ipc: ['ai:proofread'],
    args: object({ text: str('The text.') }),
    async run(a, env) {
      const text = String(a.text ?? '')
      if (!text.trim()) throw new ActionError('text is required.')
      const result = await env.deps.proofread(text)
      return { summary: trn(result.changes.length, 'Proofread {length} characters ({n} change)', 'Proofread {length} characters ({n} changes)', { length: text.length }), data: { text: result.text, changes: result.changes } }
    }
  },
  {
    name: 'recap_slides',
    domain: 'library',
    summary: 'Make a sermon recap item from a transcript’s points and verses (the live one unless one is named).',
    risk: 'change',
    runs: 'main',
    ipc: ['ai:recapSlides', 'library:saveItem'],
    args: object({ sessionId: opt(str('Transcript id from read scope "transcripts".')), name: opt(str('Name of the item.')), playlistId: opt(id('Playlist to add it to')) }),
    async run(a, env) {
      const slides = await env.ctx.invoke('ai:recapSlides', typeof a.sessionId === 'string' ? a.sessionId : undefined)
      if (!slides.length) throw new ActionError('Nothing to recap: the transcript has no points or verses yet.')
      const now = Date.now()
      const item: ServiceItem = {
        id: makeId(),
        kind: 'presentation',
        name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : tr('Sermon recap'),
        color: '#8b9cf5',
        slides,
        tags: [],
        arrangement: null,
        folderId: null,
        themeId: null,
        createdAt: now,
        updatedAt: now
      }
      const saved = await saveItem(env, item, null)
      if (a.playlistId) {
        const pl = await R.playlist(env, a.playlistId)
        await savePlaylist(env, { ...pl, itemIds: [...pl.itemIds, saved.id] }, pl)
      }
      return { summary: tr('Made {name} with {n} slides', { name: q(saved.name), n: slides.length }), data: { itemId: saved.id }, link: openItem(saved.id) }
    }
  },
  {
    name: 'search_library',
    domain: 'library',
    summary: 'Search items, playlists and more by words, as the command palette does: one result per item; one found by its words carries the line (match) and its slide (slideIndex).',
    risk: 'read',
    runs: 'main',
    ipc: ['library:search'],
    args: object({ query: str('Words to look for.') }),
    async run(a, env) {
      const hits = await env.ctx.invoke('library:search', String(a.query ?? ''))
      return {
        summary: tr('Searched the library for {query}: {n} found', { query: q(String(a.query)), n: hits.length }),
        data: { results: hits.slice(0, 30).map((h) => ({ id: h.id, kind: h.kind, title: h.title, sub: h.sub, ...(h.match ? { match: h.match } : {}), ...(h.slideIndex !== undefined ? { slideIndex: h.slideIndex } : {}) })) }
      }
    }
  }
]
