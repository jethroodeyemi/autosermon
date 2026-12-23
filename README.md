# AutoSermon

Live scripture, slides, timers, transcription and recording for church services.
A cross-platform desktop app for macOS (Apple Silicon + Intel) and Windows.

---

## What it does

| Workspace | What it's for |
| --- | --- |
| **Service** | Playlists, presentations, the slide grid, the program output and the live transcript. The screen an operator lives on during a service. |
| **Bible** | Scripture search, the chapter browser, and the feed of verses detected from the sermon as it's preached. |
| **Schedule** | The order of service: sessions with their times, ministers and slide triggers, on the timer you choose. |
| **Recorder** | Video and audio capture of the service. |
| **Assistant** | An AI assistant that can act across the app — build slides, find verses, set timers, edit the schedule. |
| **Settings** | 17 pages covering transcription, scripture/AI, displays, themes, templates, network, hotkeys and more. |

Two windows matter: the **operator window** and the **audience output**, which opens
full-screen on a chosen display. The same renderer draws both, so the preview an
operator sees is exactly what the congregation gets.

---

## Architecture

```
src/
  shared/          Types, IPC contract and factories — the boundary both processes agree on
    types.ts         the whole domain model (slides, layers, verses, schedules, settings…)
    ipc.ts           every IPC key with its exact signature; the preload builds from this
    defaults.ts      default settings + object factories (textSlide, defaultTextStyle…)

  main/            Electron main process
    index.ts         bootstrap; registers services in dependency order
    ipc.ts           one generic invoke channel + the event fan-out
    windows.ts       operator window, projection window, the asset:// protocol
    context.ts       the ServiceContext / ServiceModule contract every service implements
    services/
      settings/        settings.json + encrypted API keys (safeStorage)
      library/         items, playlists, themes, templates, schedules, layouts, trash
      formats/         the .as* document container (zip + manifest + payload)
      media/           imported images/video/audio
      bible/           canon data, reference parser, text + semantic search, translations
      ai/              OpenAI · Anthropic · Gemini · Groq · Ollama · Cloud, assistant tools
      transcription/   four capture modes, verse detection, AI notes, session history
      program/         what's on the output right now
      timer/           the service clock and schedule engine
      recorder/        writes the streams the renderer captures
      server/          LAN audience display, HTTP API, remote control, instance sync
      system/          permissions, disk, OS integration

  preload/         The context-isolated bridge (window.autosermon)

  renderer/        React 18 + Zustand
    src/
      App.tsx          shell: header, screen routing, overlays, hotkeys
      store/           one Zustand store, sliced by domain
      theme/           design tokens + the global stylesheet
      components/
        ui/              the control set (Button, Toggle, Segmented, Menu, Modal…)
        layout/          resizable PanelGroup with persisted sizes
        slide/           SlideView and ProgramView — the only slide renderers
      screens/         service · bible · timer · recorder · settings
      overlays/        slide editor · stage layout editor · assistant · palette · modals
    projection.tsx   the audience output window
```

### Design principles

**One renderer for slides.** `SlideView` draws thumbnails, the editor canvas, the
preview and the projector. Everything is laid out in canvas units (1920×1080) and
scaled with a transform, so text metrics are identical at every size.

**The IPC contract is the API.** `ApiSchema` in `shared/ipc.ts` declares every
capability once. The preload builds `window.autosermon` from it and the main
process registers exactly one handler per key. Adding a capability is one line.

**Services don't know about each other.** Each implements `ServiceModule` and
talks through a narrow, declared surface on `ctx.services`.

**No native modules.** Everything is pure JS, so the app packages for three
architectures with no rebuild step. Bible translations are JSON with a lazily
built inverted index; the semantic layer is a local TF-IDF + trigram vector
index. There is no SQLite, no node-gyp, no postinstall compile.

**Model calls only where determinism fails.** A spoken "Romans chapter eight
verse twenty-eight" is caught by the reference parser with zero latency. Only
paraphrases reach the embedding index, and only slide generation reaches an LLM.

---

## File formats

Every AutoSermon document is a zip container with a `manifest.json`, a
`payload.json` and a bundled `assets/` folder.

| Extension | Contains |
| --- | --- |
| `.assvc` | A whole service: playlist, every item, its themes and schedule |
| `.asitem` | One presentation |
| `.astheme` | A theme |
| `.astpl` | A text-import template |
| `.assched` | A service schedule |
| `.aslayout` | A display layout |
| `.asbible` | A Bible translation |
| `.asbak` | A full library backup |

Ids are rewritten on import, so importing the same file twice never clobbers
existing work. See [`docs/file-formats.md`](docs/file-formats.md).

---

## Development

```bash
npm install
npm run dev          # electron-vite dev server + Electron, with HMR
npm run typecheck    # both tsconfig projects
npm test             # unit tests (vitest)
npm run e2e          # end-to-end tests driving the real app (Playwright + Electron)
```

### Building

```bash
npm run build        # compile main, preload and both renderers into out/
npm run dist:win     # Windows x64 — NSIS installer + portable
npm run dist:mac     # macOS arm64 + x64 — dmg + zip
```

macOS artifacts must be built on macOS (code signing and `dmg` creation need
the platform toolchain). `.github/workflows/build.yml` builds both platforms on
tag push, using a `macos-14` runner for Apple Silicon.

---

## Configuration

API keys are stored with Electron's `safeStorage`, encrypted with the OS
keychain, and are never returned over IPC — the renderer only ever learns
whether a key is present.

AI is bring-your-own-key across OpenAI, Anthropic, Gemini, Groq and a local
Ollama, configured in **Settings → AI providers**. Nothing leaves the machine
until a provider is configured and used.

Transcription runs in one of four modes (**Settings → Transcription**):

| Mode | How it works |
| --- | --- |
| **Browser** | The Web Speech API. Default; no setup, no key. |
| **Cloud** | Streams audio to Deepgram, OpenAI or Groq using your key. |
| **Local** | A downloaded Whisper-family model, fully offline. |
| **Remote** | Another AutoSermon machine on the network does the listening. |

---

## The LAN server

Enable it in **Settings → Network**. It serves:

- `/display` — the audience output in a browser, for a smart TV or a second machine
- `/remote` — a phone-friendly remote for the timer and slide advance
- `/media` — a page for the team to upload images and video into the library
- `/api/v1/*` — a token-authenticated HTTP API, documented in [`docs/http-api.md`](docs/http-api.md)

It binds to the local network only. The API is off by default and requires a
bearer token.
