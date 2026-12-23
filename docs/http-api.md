# AutoSermon HTTP API

AutoSermon can expose a small control API on your local network so other
systems — a stage-manager tablet, a lighting desk, Companion, a Raspberry Pi
button box — can drive the output without touching the operator's keyboard.

**The API is off by default.** Turn it on in **Settings → Network → HTTP API**.
Enabling it generates a bearer token if one does not already exist.

The server binds to your LAN only. It is not reachable from the internet unless
you deliberately forward a port, which you should not do.

---

## Base URL

```
http://<your-lan-ip>:9876/api/v1
```

The exact URL is shown in **Settings → Network**. The port is configurable.

## Authentication

Every `/api/v1` request needs the bearer token from **Settings → Network**:

```bash
curl -H "Authorization: Bearer $AUTOSERMON_TOKEN" \
     http://10.0.0.154:9876/api/v1/status
```

Requests without a valid token get `401`. Requests are rate limited per client
IP; exceeding it returns `429`.

Errors are JSON:

```json
{ "ok": false, "error": "that presentation is no longer in the library" }
```

| Status | Meaning |
| --- | --- |
| `400` | Malformed request — a missing or invalid field |
| `401` | Missing or wrong bearer token |
| `404` | Unknown endpoint, or the referenced item no longer exists |
| `409` | The action does not apply right now (e.g. stepping past the last slide) |
| `429` | Rate limited |
| `503` | The app is still starting, or the relevant service is not ready |

---

## Unauthenticated endpoints

These exist so a device can find and health-check the machine.

### `GET /healthz`

```bash
curl http://10.0.0.154:9876/healthz
```

```json
{ "ok": true, "app": "AutoSermon", "version": "2.0.16" }
```

Also used by **Settings → Network → Available computers** to discover other
AutoSermon instances on the subnet.

### Browser pages

| Path | What it is |
| --- | --- |
| `/` | Landing page linking to the others |
| `/display` | The audience output, for a smart TV or a second machine |
| `/remote` | Phone-friendly remote: timer transport and slide advance |
| `/media` | Upload images and video into the media library (if enabled) |

`/display` and `/remote` hold a websocket to `/ws` and update live.

---

## Status

### `GET /status`

Everything a control surface needs in one call.

```bash
curl -H "Authorization: Bearer $TOKEN" http://10.0.0.154:9876/api/v1/status
```

```json
{
  "ok": true,
  "app": { "name": "AutoSermon", "version": "2.0.16" },
  "output": {
    "live": true,
    "blackout": false,
    "content": { "type": "scripture", "ref": "John 3:16", "translation": "KJV" }
  },
  "timer": { "running": true, "remaining": 412, "mode": "countdown" }
}
```

---

## Library

### `GET /library`

Playlists and presentations, ids and names only. Slide content is not exposed.

```bash
curl -H "Authorization: Bearer $TOKEN" http://10.0.0.154:9876/api/v1/library
```

```json
{
  "ok": true,
  "playlists": [{ "id": "pl_…", "name": "Sample Service", "itemIds": ["it_…"] }],
  "items": [{ "id": "it_…", "name": "Amazing Grace", "kind": "song", "slides": 6 }]
}
```

---

## Output

### `POST /output/slide`

Send a specific slide live. `slideIndex` counts from 0, in the song's order
when it has an arrangement.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"itemId":"it_abc","slideIndex":0}' \
     http://10.0.0.154:9876/api/v1/output/slide
```

### `POST /output/scripture`

Look up a reference and put it on screen. `translation` defaults to the current one.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"ref":"Romans 8:28","translation":"KJV"}' \
     http://10.0.0.154:9876/api/v1/output/scripture
```

Accepts anything the reference parser understands, including ranges
(`Romans 8:1-4`) and spoken forms (`Romans chapter eight verse twenty eight`).

### `POST /output/message`

Put arbitrary text on screen — useful for "Please silence your phones".

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"text":"Welcome!"}' \
     http://10.0.0.154:9876/api/v1/output/message
```

### `POST /output/clear`

Clear the output: both the slide and the media beneath it.

### `POST /output/media`

The output has two layers, the way ProPresenter does: media underneath, the
slide on top. A background sent here stays up while slides come and go.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"media":{"type":"image","assetId":"<media id>","fit":"cover"}}' \
     http://10.0.0.154:9876/api/v1/output/media
```

`type` is one of `image`, `video`, `solid`, `gradient` or `none`. Use
`assetId` for something in the media library, or `value` for a CSS colour or
gradient. `GET /library` lists the media ids.

### `POST /output/clear-media`

Take the background down and leave the slide up.

### `POST /output/clear-slide`

Take the slide down and leave the background up.

### `POST /output/blackout`

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"on":true}' \
     http://10.0.0.154:9876/api/v1/output/blackout
```

Blackout keeps the current content loaded and paints the screen black, so
clearing it puts the same slide straight back up.

### `POST /output/next` · `POST /output/previous`

Step the slide on screen to the next or previous one of its item, in the
song's order when it has an arrangement. At either end of an item they roll
into the next or previous item of the playlist open in the app: onto its first
slide going forward, its last going back. During a reading they step verse by
verse instead, into the next or previous chapter at either end of one.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" http://10.0.0.154:9876/api/v1/output/next
```

```json
{ "ok": true, "itemId": "it_…", "slideIndex": 3 }
```

`slideIndex` counts as in `POST /output/slide`, in the song's order.
After a verse step the reply carries `ref` (`"John 3:17"`) instead of
`itemId` and `slideIndex`. Returns `409` when there is nothing to step to:
the first or last slide of the playlist (or of an item that is not in it), the
first or last verse of the book, or something on screen that is neither a
slide nor a verse. It also returns `409` when the app does not roll into the
next item within 5 seconds; try again.

---

## Macros

### `GET /macros`

Every macro, with the collections it is in.

```bash
curl -H "Authorization: Bearer $TOKEN" http://10.0.0.154:9876/api/v1/macros
```

```json
{
  "ok": true,
  "macros": [
    { "id": "m_…", "name": "Walk in", "color": "#b91c1c", "actions": 3, "startup": false, "collections": ["Default collection"] }
  ]
}
```

`actions` is how many actions the macro has.

### `POST /macros/trigger`

Runs a macro, as a click on it in the Macros tab does. Name it by `id`, or by
`name` (any case).

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "Walk in"}' http://10.0.0.154:9876/api/v1/macros/trigger
```

```json
{ "ok": true, "id": "m_…", "actions": 3 }
```

`actions` is how many actions ran, with those of any macro it runs. Returns
`400` with neither `id` nor `name`, and `404` when there is no such macro.
The phone remote's PIN does not reach these: they need the token.

---

## Timers

### `GET /timer`

The timer the current session is on, or the first one there is. `label` is the
session running on it. `timerId` is `null` when there are no timers.

```json
{
  "ok": true,
  "timer": {
    "timerId": "session-timer", "mode": "countto", "running": true,
    "remaining": 412, "duration": 600, "label": "Sermon",
    "currentSessionId": "se_…", "currentSessionName": "Sermon"
  }
}
```

### `POST /timer/start`

Optionally set a duration in the same call:

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"seconds":300}' \
     http://10.0.0.154:9876/api/v1/timer/start
```

### `POST /timer/pause` · `POST /timer/reset`

### `POST /timer/session`

Start a session of the loaded schedule on the schedule's timer, firing its slide
trigger if it has one.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"sessionId":"se_abc"}' \
     http://10.0.0.154:9876/api/v1/timer/session
```

### `GET /timers`

Every timer. `seconds` is what it shows: time left, below zero past its end,
or, for `elapsed`, time gone. `mode` is `countdown`, `countto` (to a time of
day) or `elapsed`. `session`, on a timer a session is running on, has when it
is meant to end (`end`, in milliseconds) and its planned `length` in seconds.

```json
{
  "ok": true,
  "timers": [
    {
      "id": "session-timer", "name": "Session timer", "mode": "countdown", "running": true, "seconds": 412,
      "session": { "id": "se_…", "name": "Sermon", "end": 1798221600000, "length": 2400 }
    },
    { "id": "tm_…", "name": "New Year", "mode": "countto", "running": true, "seconds": 3600 }
  ]
}
```

### `POST /timers/start` · `POST /timers/pause` · `POST /timers/reset`

One timer, by `id` or by `name` (in any case). The answer says how it stands.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
     -d '{"name":"New Year"}' \
     http://10.0.0.154:9876/api/v1/timers/start
```

---

## Bible

### `GET /bible/search`

```bash
curl -H "Authorization: Bearer $TOKEN" \
     "http://10.0.0.154:9876/api/v1/bible/search?q=in+the+beginning&translation=KJV"
```

```json
{
  "ok": true,
  "results": [
    { "ref": "Genesis 1:1", "text": "In the beginning God created…", "score": 96, "matchedBy": "text" }
  ]
}
```

### `GET /bible/verses`

```bash
curl -H "Authorization: Bearer $TOKEN" \
     "http://10.0.0.154:9876/api/v1/bible/verses?ref=John+3:16-17&translation=KJV"
```

---

## Transcript

### `GET /transcript`

Recent lines from the running transcription session. Returns an empty array when
nothing is being transcribed.

```bash
curl -H "Authorization: Bearer $TOKEN" http://10.0.0.154:9876/api/v1/transcript
```

```json
{
  "ok": true,
  "lines": [{ "t": 128, "text": "Turn with me to Romans chapter eight.", "final": true }]
}
```

---

## WebSocket

```
ws://<your-lan-ip>:9876/ws
```

Subscribe to a channel and receive every change:

```json
{ "type": "subscribe", "channel": "program" }
```

| Channel | Payload |
| --- | --- |
| `program` | The full `ProgramState` whenever the output changes |
| `timer` | The `TimerState`, once per second while running |
| `timers` | Every timer as `GET /timers` lists them, once per second while one runs |
| `transcript` | Each transcript line as it is finalised |

The server sends a ping every 30 seconds and drops sockets that stop answering.
The `/display` and `/remote` pages reconnect automatically with backoff.

---

## Security notes

- The API is disabled by default and requires a bearer token when enabled.
- Nothing here exposes settings, API keys, file paths, or transcript history
  beyond the running session.
- Media is served only from inside the media library; paths are resolved and
  checked before any file is opened.
- Uploads are capped at 500 MB and can be gated behind a PIN.
- Treat the token like a password. Regenerate it in **Settings → Network** if a
  device is lost.
