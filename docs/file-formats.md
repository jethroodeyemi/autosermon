# AutoSermon file formats

Everything AutoSermon exports is a single self-contained file you can email,
drop on a USB stick, or check into a repo. A service you built on the church
laptop opens on the volunteer's Mac with its media intact.

All formats share one container, so a reader that understands one understands
them all.

---

## The container

Every `.as*` file is a **zip archive** with a fixed layout:

```
manifest.json      what this document is
payload.json       the document body
assets/            media referenced by the payload (optional)
  a1b2c3d4.jpg
  e5f6a7b8.mp4
```

### `manifest.json`

```json
{
  "app": "AutoSermon",
  "format": 1,
  "kind": "service",
  "version": "2.0.16",
  "createdAt": 1788400000000,
  "author": "media@church.org",
  "assets": [
    { "id": "a1b2c3d4", "file": "a1b2c3d4.jpg", "mime": "image/jpeg", "size": 284193 }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `app` | Always `"AutoSermon"`. A file without it is rejected. |
| `format` | Container version. A reader refuses a **newer** format with a message telling you to update, rather than importing something it half-understands. |
| `kind` | Selects the `payload.json` schema — see the table below. |
| `version` | The app version that wrote the file, for diagnostics. |
| `author` | Present only when exported from a signed-in account. |
| `assets` | Media bundled under `assets/`, keyed by media-library id. |

---

## The eight kinds

| Extension | `kind` | `payload.json` contains |
| --- | --- | --- |
| `.assvc` | `service` | A whole service: the playlist, every item in it, the themes those items use, and the schedule |
| `.asitem` | `item` | One song or presentation, plus the themes it references |
| `.astheme` | `theme` | One theme |
| `.astpl` | `template` | One text-import template |
| `.assched` | `schedule` | One service schedule |
| `.aslayout` | `layout` | One scripture or AI notes layout, from before 1.0.14. Still imported, as a theme; no longer exported |
| `.asbible` | `bible` | A Bible translation: metadata, book list, and flat verse rows |
| `.asbak` | `backup` | Every collection plus settings — a full library backup |

The payload shapes are the domain types in
[`src/shared/types.ts`](../src/shared/types.ts): `ServiceDocument`,
`ItemDocument`, `Theme`, `TextTemplate`, `Schedule`, `DisplayLayout` (the
pre-1.0.14 layout), `BibleDocument`.

### `.assvc` example

```json
{
  "playlist": { "id": "pl_x", "name": "Sunday Morning", "itemIds": ["it_a", "it_b"] },
  "items": [
    { "id": "it_a", "kind": "song", "name": "Amazing Grace", "slides": [ /* … */ ] }
  ],
  "themes": [ { "id": "th_1", "name": "Gradient Colors", "background": { /* … */ } } ],
  "schedule": { "id": "sc_1", "name": "Sunday morning", "sessions": [ /* … */ ] }
}
```

### Themes, categories and screens

Since 1.0.14, verses and AI notes are set in ordinary themes; the separate
scripture and AI notes layouts are gone.

- A `Theme` names the category it is filed in with `categoryId`. When it is
  absent, or names a category that no longer exists, a built-in theme is in
  System and any other in My themes.
- An `.asbak` made with **Include media files** off has an empty `assets` list
  and no `assets/` folder. Its payload's `media` still lists every file, and
  since a media id is the first 32 hex digits of the file's SHA-256, a restore
  finds the ones the computer already has. It names any the restored library
  uses that are missing; adding the same file to Media brings it back.
- An `.asbak` backup carries `themeCategories` and no `layouts`. A backup from
  an earlier version still restores: each of its `layouts` becomes a theme with
  the same id, so the screens and looks that named it still find it.
- In a backup's settings, each screen in `display.outputs[]` and in
  `display.looks[].screens[<output id>]` names its themes by theme id. The
  fields keep their old names: `scriptureLayoutId` and `notesLayoutId`, with
  `null` taking `display.scriptureLayoutId` / `display.notesLayoutId`, the
  default themes. `scriptureBoxes` says which of the theme's text boxes take the
  verse and the reference, and `notesBoxes` the note and its label:

```json
{
  "scriptureLayoutId": "layout-scripture",
  "scriptureBoxes": { "verse": "main", "reference": "layout-scripture-reference" },
  "notesLayoutId": "layout-notes",
  "notesBoxes": { "note": "main", "label": null }
}
```

A box is named by its id: `main` for the theme's Text box, a named box's own id
otherwise. An absent field, or a box the theme no longer has, falls back to the
box named for it: Text for the verse and the note, Reference for the reference
(else it goes under the verse), Title for the label (else none). `null` shows no
reference, or no label.

In the library folder, the categories are in `theme-categories.json` beside
`themes.json`. A library from before 1.0.14 kept its layouts in
`layouts.json`: the first launch of 1.0.14 reads it once, makes the themes
(`themes.json` goes to version 5), and leaves the file for an older build.

---

## Importing

Two rules make imports safe to repeat.

**Everything is re-identified.** On import, every id in the document is replaced
with a fresh one and every cross-reference is rewritten to match —
`playlist.itemIds`, `item.themeId`, media `assetId`s on slide layers,
`session.triggerItemId`. Importing the same file twice gives you two independent
copies and never overwrites work you already had.

**Nothing is trusted.** The manifest is validated before the payload is read,
and every object in the payload is coerced field by field against the expected
shape. A corrupt zip, a truncated file, or a hand-edited payload produces a
clear error, never a crash and never a half-imported library. Documents above
~1.2 GB are refused outright.

Bundled assets are copied into your media library on import and the slides are
repointed at the new ids.

---

## Foreign formats

`doc:import` also reads formats from other tools. Nothing here ever fails the
whole import: whatever parses is imported, and anything that could not be read
comes back in the result's `error` field.

| Extension | Handled as |
| --- | --- |
| `.txt`, `.md` | Paragraph-split into slides |
| `.pro`, `.pro5`, `.pro6` | ProPresenter — text is pulled out of the RTF/XML/JSON payload, one slide per group, group names preserved |
| `.xml` | OpenSong / OpenLP song XML — title, author, and lyrics with `[V1]` / `[C]` markers mapped to song sections |
| `.json` | An AutoSermon payload, or a generic `{ title, slides: [...] }` |
| `.csv` | Schedule rows: `name,start,duration,minister` |

---

## Reading one yourself

The container is an ordinary zip, so any language can read it:

```bash
unzip -p "Sunday Morning.assvc" manifest.json | jq .kind
# "service"

unzip -p "Sunday Morning.assvc" payload.json | jq '.items[].name'
# "Amazing Grace"
# "Sermon Notes"
```

```python
import json, zipfile

with zipfile.ZipFile("Sunday Morning.assvc") as z:
    manifest = json.loads(z.read("manifest.json"))
    assert manifest["app"] == "AutoSermon"
    payload = json.loads(z.read("payload.json"))
    print([i["name"] for i in payload["items"]])
```

---

## Compatibility

`format` is bumped only for a breaking container change. Within a format
version, unknown fields are preserved on read where practical and ignored
otherwise, so an older build opening a newer document degrades rather than
failing — provided the format number has not moved.

If you are building something against these files, pin to `format: 1` and check
`kind` before reading `payload.json`.
