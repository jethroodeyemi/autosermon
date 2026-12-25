"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const index = require("../index.js");
const path = require("node:path");
const node_fs = require("node:fs");
const node_worker_threads = require("node:worker_threads");
require("electron");
require("node:fs/promises");
require("node:url");
require("node:crypto");
require("node:stream");
require("node:stream/promises");
require("node:util");
require("node:zlib");
require("fflate");
require("uqr");
require("node:os");
require("node:child_process");
require("node:events");
require("node:buffer");
require("node:timers/promises");
require("node:http");
require("node:https");
require("node:net");
require("ws");
require("atem-connection/dist/enums");
require("atem-connection/dist/commands/CameraControlCommand");
require("express");
const SINGING_BACKFILL = 10;
class SingingSwitch {
  constructor(startWindow = 10, startCount = 8, stopWindow = 20, stopCount = 6) {
    this.startWindow = startWindow;
    this.startCount = startCount;
    this.stopWindow = stopWindow;
    this.stopCount = stopCount;
  }
  recent = [];
  on = false;
  /** One verdict; says so when the singing starts or stops. */
  observe(voiced) {
    this.recent.push(voiced);
    if (this.recent.length > Math.max(this.startWindow, this.stopWindow)) this.recent.shift();
    const sung = (w) => this.recent.slice(-w).filter(Boolean).length;
    if (!this.on && sung(this.startWindow) >= this.startCount) {
      this.on = true;
      return "start";
    }
    if (this.on && this.recent.length >= this.stopWindow && sung(this.stopWindow) <= this.stopCount) {
      this.on = false;
      return "stop";
    }
    return null;
  }
  get singing() {
    return this.on;
  }
}
const GATE_SLICE_SECONDS = 1;
const LOAD_TIMEOUT_MS = 6e4;
const FINISH_TIMEOUT_MS = 8e3;
const ABANDON_TIMEOUT_MS = 2e4;
const SETTLE_LOG = process.env.AUTOSERMON_SETTLE_LOG ?? "";
const BACKLOG = { everySeconds: 5, behindMs: 3e3, caughtUpMs: 1e3 };
class TwoPassLines {
  /** quiet: seconds heard after the newest word, when the text ends on the sentence still being spoken. */
  constructor(emit) {
    this.emit = emit;
  }
  pending = [];
  partial = null;
  shown = "";
  onPartial(seq, text, from, quiet) {
    this.partial = { seq, text, from, quiet };
    this.flush();
  }
  onClosed(seq, text, from) {
    if (!this.pending.some((p) => p.seq === seq)) this.pending.push({ seq, text, from });
    if (this.partial?.seq === seq) this.partial = null;
    this.flush();
  }
  onSettled(seq, text) {
    const line = this.pending.find((p) => p.seq === seq);
    if (!line) return;
    line.settled = text.trim() || line.text;
    while (this.pending.length && this.pending[0].settled !== void 0) {
      const done = this.pending.shift();
      if (!done.settled) continue;
      this.emit(done.settled, true, done.from);
      this.shown = "";
    }
    this.flush();
  }
  /** Nothing is waiting to be read again. */
  get idle() {
    return this.pending.length === 0;
  }
  flush() {
    const text = [...this.pending.map((p) => p.text), this.partial?.text ?? ""].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (!text || text === this.shown) return;
    this.shown = text;
    this.emit(text, false, this.pending[0]?.from ?? this.partial?.from ?? 0, this.partial?.text ? this.partial.quiet : void 0);
  }
}
class BacklogWatch {
  constructor(opts) {
    this.opts = opts;
  }
  sent = /* @__PURE__ */ new Map();
  next = 1;
  since = 0;
  behind = false;
  /** Seconds of audio posted at `now`; the id of a mark to post after them, when one is due. */
  audio(seconds, now) {
    this.since += seconds;
    if (this.since < this.opts.everySeconds) return null;
    this.since = 0;
    const id = this.next;
    this.next += 1;
    this.sent.set(id, now);
    return id;
  }
  /** A mark answered at `now`: how late it was, and whether that is the stream falling behind or catching up. */
  answered(id, now) {
    const at = this.sent.get(id);
    if (at === void 0) return null;
    this.sent.delete(id);
    const lagMs = now - at;
    if (!this.behind && lagMs >= this.opts.behindMs) {
      this.behind = true;
      return { lagMs, change: "behind" };
    }
    if (this.behind && lagMs <= this.opts.caughtUpMs) {
      this.behind = false;
      return { lagMs, change: "caught up" };
    }
    return { lagMs, change: null };
  }
}
const behindMessage = (modelId) => modelId !== "nvidia-nemotron-parakeet-160" ? index.tr("Transcription is falling behind on this computer. Close programs you are not using.") : index.tr("Transcription is falling behind on this computer. Choose {name} in Settings → Transcription.", {
  name: index.nvidiaModel(index.NVIDIA_DEFAULT)?.name ?? "NVIDIA Nemotron + Parakeet"
});
const toFloat32 = (pcm) => {
  const out = new Float32Array(Math.floor(pcm.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = pcm.readInt16LE(i * 2) / 32768;
  return out;
};
const workerFile = () => {
  const candidates = [__dirname, path.dirname(__dirname)].map(
    (dir) => path.join(dir, "nvidia-worker.js").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)
  );
  return candidates.find((file) => node_fs.existsSync(file)) ?? candidates[0];
};
class NvidiaDriver {
  constructor(host, modelId) {
    this.host = host;
    this.modelId = modelId;
    this.lines = new TwoPassLines((text, final, from, quiet) => this.host.emitLine(text, final, from, this.heardAt, true, quiet));
  }
  mode = "local";
  wantsAudio = true;
  worker = null;
  /** Shared with the worker: set once a stop lets the audio still queued there go unread. */
  skip = null;
  /** The voice thread (startVoice), and its own skip flag. */
  voice = null;
  voiceSkip = null;
  running = false;
  lines;
  heardAt = 0;
  gated = 0;
  gateTail = Buffer.alloc(0);
  finished = null;
  /** Whether the room is singing, from the gate's verdicts; a sung sentence is settled differently. */
  singing = new SingingSwitch();
  /** How far behind the room the stream is; said to the operator once a run, and to the log each time. */
  backlog = new BacklogWatch(BACKLOG);
  warnedBehind = false;
  async start() {
    const def = index.nvidiaModel(this.modelId);
    if (!def) throw new index.DriverStartError(index.tr('Unknown speech model "{modelId}".', { modelId: this.modelId }), true);
    const ctx = this.host.ctx;
    if (!await index.engineInstalled(ctx)) {
      throw new index.DriverStartError(index.tr("The speech engine is not installed. Install a model in Settings → Transcription."), true);
    }
    if (!await index.modelInstalled(ctx, def)) {
      throw new index.DriverStartError(index.tr("{name} is not installed. Install it in Settings → Transcription.", { name: def.name }), true);
    }
    const file = workerFile();
    if (!node_fs.existsSync(file)) throw new index.DriverStartError(index.tr("The speech engine is missing a file. Reinstall AutoSermon."), true);
    const language = (ctx.settings().transcription.language?.trim().split("-")[0] || "en").toLowerCase();
    const skip = new Int32Array(new SharedArrayBuffer(4));
    const config = {
      skip,
      addonDir: index.addonDir(ctx),
      stream: { dir: index.componentDir(ctx, def.stream) },
      ...def.settles.includes(language) ? { settle: { dir: index.componentDir(ctx, def.settle) } } : {},
      ...def.languages.length > 1 ? { language } : {},
      /*
       * The model's own threads for the stream: two for the 560 ms stream.
       * Four ran it at 0.27 of real time on 2.5 cores; two at 0.30 on 1.1,
       * with the same words — and the processor is shared with the projector
       * and everything else the booth has open. The 160 ms stream does about
       * three times the work, and on two it only just keeps up (see install.ts).
       *
       * Four for the settling pass, which works in bursts, a sentence at a
       * time, and whose speed is the settled text's delay: a sung line read
       * with its second of context took 449 ms on two threads and 325 on
       * four, and a spoken one 356 against 264 (s14's worship, this laptop).
       */
      threads: def.threads,
      settleThreads: 4,
      trailing: 0.8,
      maxLine: 20,
      /*
       * No context for speech. Four seconds of it read words better (10.5%
       * against 11.6% on the sermons) but cost two of the fourteen
       * references: a book name said just before the line began was trimmed
       * away with the context — Job 1:10 came back as "chapter one".
       */
      context: 0,
      /*
       * A second of it for singing. A sung line is short — about three
       * seconds between the stream's endpoints — and read cold it loses a
       * full band: over ten windows of s14's worship set, Parakeet heard 44%
       * of the caption words and nothing at all in two; with a second before
       * each, 64% and none empty. Separating the voices from the band gave
       * the same gain after a two-second wait. On the app's own sung lines, the
       * lines carrying two or more words of the song sheet went from 85 to 92.
       */
      singingContext: 1,
      pad: 0.3,
      // The song follower places the room by when each word was sung, and while it sings by the newest words read again.
      wordTimes: true,
      glimpse: { every: 1, window: 4 }
    };
    this.lines = new TwoPassLines((text, final, from, quiet) => this.host.emitLine(text, final, from, this.heardAt, true, quiet));
    this.gated = 0;
    this.gateTail = Buffer.alloc(0);
    this.singing = new SingingSwitch();
    this.backlog = new BacklogWatch(BACKLOG);
    this.warnedBehind = false;
    const worker = new node_worker_threads.Worker(file, { workerData: config });
    this.worker = worker;
    this.skip = skip;
    index.trackEngine(worker, skip);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(index.tr("the models took too long to load"))), LOAD_TIMEOUT_MS);
        const onMessage = (m) => {
          if (m.type === "ready") {
            clearTimeout(timer);
            worker.off("message", onMessage);
            index.log.info(`nvidia: ${def.name} loaded in ${m.loadMs} ms`);
            resolve();
          } else if (m.type === "error" && m.fatal) {
            clearTimeout(timer);
            reject(new Error(m.message));
          }
        };
        worker.on("message", onMessage);
        worker.once("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
    } catch (err) {
      void worker.terminate();
      this.worker = null;
      index.log.warn("nvidia: the engine could not start", err);
      throw new index.DriverStartError(index.tr("The speech engine could not start."), true);
    }
    worker.on("message", (m) => this.onWorker(m));
    worker.on("error", (err) => {
      index.log.warn("nvidia: the engine stopped", err);
      if (this.running) this.host.setState("error", index.tr("The speech engine stopped."));
    });
    if (this.host.onVoice) {
      const tagging = Boolean(this.host.onTags) && await index.taggerInstalled(ctx);
      if (await index.speakerInstalled(ctx)) this.startVoice(index.speakerModelFile(ctx), tagging ? index.taggerFiles(ctx) : null);
      else void index.ensureSpeakerModel(ctx);
      if (this.host.onTags && !tagging) void index.ensureTaggerModel(ctx);
    }
    this.running = true;
    this.host.setState("listening");
  }
  /**
   * The voice thread: a speaker embedding of every two seconds, for the
   * session model's "a new voice took the microphone". Never holds the words
   * up — it has a thread of its own — and if it cannot start or stops, the
   * service goes on without it.
   */
  startVoice(model, tagger) {
    const skip = new Int32Array(new SharedArrayBuffer(4));
    const config = {
      addonDir: index.addonDir(this.host.ctx),
      voice: { model, threads: 1 },
      ...tagger && { tags: { ...tagger, names: index.TAG_LABELS, threads: 1 } },
      skip
    };
    let voice;
    try {
      voice = new node_worker_threads.Worker(workerFile(), { workerData: config });
    } catch (err) {
      index.log.warn("nvidia: the voice thread could not start", err);
      return;
    }
    this.voice = voice;
    this.voiceSkip = skip;
    index.trackEngine(voice, skip);
    let warned = false;
    const drop = (why) => {
      index.log.warn("nvidia: the voice thread stopped", why);
      if (this.voice === voice) {
        this.voice = null;
        this.voiceSkip = null;
      }
      void voice.terminate();
    };
    voice.on("message", (m) => {
      if (m.type === "voice") this.host.onVoice?.(m.from, m.e);
      else if (m.type === "tags") this.host.onTags?.(m.from, m.p);
      else if (m.type === "ready") index.log.info(`nvidia: voice thread ready in ${m.loadMs} ms${tagger ? ", with the tagger" : ""}`);
      else if (m.type === "error" && m.fatal) drop(m.message);
      else if (m.type === "error" && !warned) {
        warned = true;
        index.log.warn(`nvidia: ${m.message}`);
      }
    });
    voice.on("error", drop);
  }
  /** Lets the voice thread go: what it has queued goes by unread, and it ends once it says so (it is never mid-read when it answers). */
  async stopVoice(quitting) {
    const voice = this.voice;
    const skip = this.voiceSkip;
    this.voice = null;
    this.voiceSkip = null;
    if (!voice) return;
    if (skip) Atomics.store(skip, 0, 1);
    if (quitting) return;
    const answered = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), FINISH_TIMEOUT_MS);
      const onMessage = (m) => {
        if (m.type !== "finished") return;
        clearTimeout(timer);
        voice.off("message", onMessage);
        resolve(true);
      };
      voice.on("message", onMessage);
      voice.postMessage({ type: "finish" });
    });
    if (answered) await voice.terminate();
    else {
      voice.unref();
      voice.on("message", (m) => {
        if (m.type === "finished") void voice.terminate();
      });
    }
  }
  async stop(opts = {}) {
    const worker = this.worker;
    const skip = this.skip;
    this.running = false;
    const voiceStopped = this.stopVoice(Boolean(opts.quitting));
    if (worker && opts.quitting) {
      if (skip) Atomics.store(skip, 0, 1);
    } else if (worker) {
      const finished = (ms, send) => new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), ms);
        this.finished = () => {
          clearTimeout(timer);
          resolve(true);
        };
        worker.postMessage({ type: send });
      });
      let done = await finished(FINISH_TIMEOUT_MS, "finish");
      if (!done) {
        index.log.info("nvidia: behind at stop; the audio not yet read is let go");
        if (skip) Atomics.store(skip, 0, 1);
        done = await finished(ABANDON_TIMEOUT_MS, "abandon");
      }
      this.finished = null;
      if (done) {
        await worker.terminate();
      } else {
        index.log.warn("nvidia: the engine was still reading at stop; it will be ended when it finishes");
        worker.unref();
        const late = (m) => {
          if (m.type !== "finished") return;
          worker.off("message", late);
          void worker.terminate();
        };
        worker.on("message", late);
      }
    }
    await voiceStopped;
    this.worker = null;
    this.skip = null;
    this.gateTail = Buffer.alloc(0);
    this.host.setState("idle");
  }
  pushAudio(pcm, final) {
    if (!this.running || !this.worker || !pcm.length) return;
    this.heardAt = Date.now();
    const samples = toFloat32(pcm);
    if (this.voice) {
      const copy = samples.slice();
      this.voice.postMessage({ type: "audio", samples: copy }, [copy.buffer]);
    }
    const seconds = samples.length / index.TARGET_RATE;
    this.worker.postMessage({ type: "audio", samples }, [samples.buffer]);
    const mark = this.backlog.audio(seconds, Date.now());
    if (mark !== null) this.worker.postMessage({ type: "mark", id: mark });
    this.gate(pcm);
  }
  /** A mark back from the stream: see BacklogWatch. */
  onMark(id) {
    const got = this.backlog.answered(id, Date.now());
    if (!got?.change) return;
    if (got.change === "caught up") {
      index.log.info(`nvidia: the stream is back in step (${got.lagMs} ms)`);
      return;
    }
    index.log.warn(`nvidia: the stream is ${(got.lagMs / 1e3).toFixed(1)} s behind the room on ${this.modelId}`);
    if (this.warnedBehind || !this.running) return;
    this.warnedBehind = true;
    this.host.ctx.toast("warn", behindMessage(this.modelId));
  }
  pushText() {
  }
  onWorker(m) {
    switch (m.type) {
      case "partial":
        this.lines.onPartial(m.seq, m.text, m.from, m.quiet);
        break;
      case "closed":
        this.lines.onClosed(m.seq, m.text, m.from);
        break;
      case "glimpse":
        this.host.onWords?.(m.words, false);
        break;
      case "settled":
        this.lines.onSettled(m.seq, m.text);
        if (m.words?.length) this.host.onWords?.(m.words, true);
        if (SETTLE_LOG) {
          try {
            node_fs.appendFileSync(SETTLE_LOG, `${JSON.stringify({ k: "settled", seq: m.seq, from: m.from, to: m.to, ms: m.ms, sung: m.sung, wall: Date.now() })}
`);
          } catch {
          }
        }
        break;
      case "finished":
        this.finished?.();
        break;
      case "mark":
        this.onMark(m.id);
        break;
      case "error":
        index.log.warn(`nvidia: ${m.message}`);
        break;
    }
  }
  /**
   * The same one-second verdicts the whisper driver reports, because the
   * service director reads them to tell singing from speech.
   */
  gate(pcm) {
    const sliceBytes = index.TARGET_RATE * 2 * GATE_SLICE_SECONDS;
    this.gateTail = this.gateTail.length ? Buffer.concat([this.gateTail, pcm]) : pcm;
    while (this.gateTail.length >= sliceBytes) {
      const slice = this.gateTail.subarray(0, sliceBytes);
      this.gateTail = this.gateTail.subarray(sliceBytes);
      const verdict = index.examineWindow(slice);
      this.host.onSound?.(index.soundReport(verdict, slice, this.gated));
      const change = this.singing.observe(verdict.reason === "voiced");
      const at = this.gated + GATE_SLICE_SECONDS;
      if (change === "start") this.worker?.postMessage({ type: "sung", from: Math.max(0, at - SINGING_BACKFILL) });
      else if (change === "stop") this.worker?.postMessage({ type: "spoken", from: at });
      this.gated += GATE_SLICE_SECONDS;
    }
  }
}
exports.BacklogWatch = BacklogWatch;
exports.NvidiaDriver = NvidiaDriver;
exports.TwoPassLines = TwoPassLines;
exports.behindMessage = behindMessage;
