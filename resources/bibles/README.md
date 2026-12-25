# Bundled Bible translations

Everything in this folder is copied into the packaged app (`extraResources` in
`electron-builder.yml`, unpacked from the asar) and read straight off disk at
runtime. On first launch the Bible service copies `KJV.json` into
`<userData>/bibles/` so a church with no internet has real scripture the moment
the app opens.

## What a file looks like

One JSON file per translation, named `<ID>.json`, holding a `BibleDocument`
(see `src/shared/types.ts`):

```jsonc
{
  "translation": {
    "id": "KJV",
    "name": "King James Version",
    "language": "en",
    "installed": true,
    "source": "builtin",
    "copyright": "Public domain."
  },
  "books":  [{ "index": 1, "name": "Genesis", "abbr": "Gen", "testament": "OT",
               "chapters": 50, "verseCounts": [31, 25, 24, "…"] }],
  "verses": [{ "b": 1, "c": 1, "v": 1, "t": "In the beginning God created…" }]
}
```

`verses` is a flat array in canonical order — `b` is the 1-66 book index, `c`
the chapter, `v` the verse, `t` the text. The app re-validates every row against
the canon in `src/main/services/bible/books.ts` when it loads a file, so a
chapter or verse number outside the canon is dropped rather than displayed.

A translation whose payload is incomplete carries `"partial": true` on the
translation record; the app warns the operator and asks them to install a full
translation.

## Regenerating

```sh
node scripts/build-bible.mjs                 # the KJV the app carries
node scripts/build-bible.mjs --id ASV \
  --name "American Standard Version (1901)" \
  --source https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/ASV.json
```

The script downloads, converts, checks the result against the canon (66 books,
every chapter complete) and writes the file atomically. It reads the canon out
of `books.ts`, so the vendored data can never disagree with the app. The KJV
must also be one text, known by its hash (`scripts/kjv-text.cjs`): if it is not,
nothing is written and the build stops. Run `node scripts/build-bible.mjs --help`
for the full options.

## What ships here, and why only the KJV

Only `KJV.json`, downloaded for each build and not committed: it is ~4.8 MB, and
a second translation would add the same again to every download for every church,
most of which never open it.
Everything else is a click away in **Settings › Bible › Translations**, which
downloads from the same public-domain sources at runtime and stores the result
in `<userData>/bibles/`.

## Licensing

Only public-domain texts belong in this folder. The King James Version is in the
public domain worldwide (in the United Kingdom it is Crown copyright, printed
under letters patent, and reproducing it in software distributed elsewhere is
long-settled practice). The other translations AutoSermon offers to download —
ASV, YLT, Darby, Webster, Geneva 1599, JPS 1917, BBE — are likewise public
domain.

**Do not add a copyrighted translation** (NIV, ESV, NLT, NKJV, CSB, MSG or any
other modern version) to this folder or to the built-in catalog. Those require a
licence from their publisher; a church that holds one can import its own file
through **Settings › Bible › Import**, which never leaves their machine.
