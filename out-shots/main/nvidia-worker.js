"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const node_worker_threads = require("node:worker_threads");
const path = require("node:path");
const RATE = 16e3;
const KEEP_SECONDS = 90;
const GLIMPSE_DUTY = 0.6;
const GLIMPSE_SLOWEST = 4;
const SILENT_READ_MIN_SECONDS = 1;
const port = node_worker_threads.parentPort;
const cfg = node_worker_threads.workerData;
const post = (m) => port?.postMessage(m);
const transducer = (dir) => ({
  encoder: path.join(dir, "encoder.int8.onnx"),
  decoder: path.join(dir, "decoder.int8.onnx"),
  joiner: path.join(dir, "joiner.int8.onnx")
});
const wordsFrom = (result, keepFrom) => {
  const words = timedWords(result, keepFrom);
  if (!words) return (result.text ?? "").trim();
  return words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim();
};
const timedWords = (result, keepFrom) => {
  const tokens = result.tokens ?? [];
  const times = result.timestamps ?? [];
  if (!tokens.length || tokens.length !== times.length) return null;
  const words = [];
  tokens.forEach((token, i) => {
    const word = words[words.length - 1];
    if (token.startsWith(" ") || !word) {
      words.push({ text: token.trim(), first: times[i], last: times[i] });
    } else {
      word.text += token;
      word.last = times[i];
    }
  });
  return words.filter((w) => w.last >= keepFrom && w.text);
};
const withoutRepeat = (before, text) => {
  const key = (w) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']/gu, "");
  const last = key(before.trim().split(/\s+/).pop() ?? "");
  const words = text.trim().split(/\s+/);
  if (last && words.length > 1 && key(words[0]) === last) return words.slice(1).join(" ");
  return text.trim();
};
const streamed = (result) => {
  const text = String(result.text ?? "");
  const tokens = /\p{Script=Hangul}/u.test(text) ? (result.tokens ?? []).join("") : "";
  return (tokens.trim() ? tokens : text).replace(STRAY, "").replace(/\s+/g, " ").trim();
};
const STRAY = /[\p{Script=Thai}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}]+/gu;
const PAUSE_WITHIN = 1.8;
const PAUSE_SECONDS = 0.16;
const PAUSE_STEP = 0.02;
const LEAD_SECONDS = 1;
const PHRASE_QUIET = 0.3;
const PHRASE_MIN = 0.7;
const PHRASE_DROP = 0.01;
const PHRASE_MIN_POWER = 1e-5;
const backToPause = (audio) => {
  const step = Math.round(PAUSE_STEP * RATE);
  const span = Math.round(PAUSE_SECONDS / PAUSE_STEP);
  const start = Math.max(0, audio.length - Math.round(PAUSE_WITHIN * RATE));
  const power = [];
  for (let at = start; at + step <= audio.length; at += step) {
    let sum = 0;
    for (let i = at; i < at + step; i += 1) sum += audio[i] * audio[i];
    power.push(sum / step);
  }
  if (power.length <= span) return 0;
  const quiet = [];
  for (let i = 0; i + span <= power.length; i += 1) quiet.push(Math.max(...power.slice(i, i + span)));
  const least = Math.min(...quiet);
  let best = quiet.length - 1;
  while (best > 0 && quiet[best] > least * 2 + 1e-9) best -= 1;
  if (best === quiet.length - 1) return 0;
  return Math.max(0, (audio.length - start - (best + span / 2) * step) / RATE);
};
const phraseEnded = (audio) => {
  const step = Math.round(0.05 * RATE);
  const tail = Math.round(PHRASE_QUIET * RATE);
  if (audio.length < tail + PHRASE_MIN * RATE) return false;
  let loudest = 0;
  let quietest = 0;
  for (let at = audio.length % step; at + step <= audio.length; at += step) {
    let sum = 0;
    for (let i = at; i < at + step; i += 1) sum += audio[i] * audio[i];
    const power = sum / step;
    if (at >= audio.length - tail) quietest = Math.max(quietest, power);
    else loudest = Math.max(loudest, power);
  }
  return loudest >= PHRASE_MIN_POWER && quietest <= loudest * PHRASE_DROP;
};
const main = async () => {
  const t0 = Date.now();
  const sherpa = require(cfg.addonDir);
  const online = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: transducer(cfg.stream.dir),
      tokens: path.join(cfg.stream.dir, "tokens.txt"),
      numThreads: cfg.threads,
      provider: "cpu"
    },
    decodingMethod: "greedy_search",
    enableEndpoint: true,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: cfg.trailing,
    rule3MinUtteranceLength: cfg.maxLine
  });
  const settle = cfg.settle;
  const offline = settle && await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: transducer(settle.dir),
      tokens: path.join(settle.dir, "tokens.txt"),
      numThreads: cfg.settleThreads,
      provider: "cpu",
      modelType: "nemo_transducer"
    }
  });
  const listen = () => {
    const s = online.createStream();
    if (cfg.language) s.setOption("language", cfg.language);
    return s;
  };
  let stream = listen();
  let chunks = [];
  let bufferFrom = 0;
  let fed = 0;
  let lineFrom = 0;
  let streamFrom = 0;
  let seq = 0;
  let last = "";
  const audioBetween = (from, to) => {
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.length;
    }
    const a = Math.max(0, Math.floor((from - bufferFrom) * RATE));
    const b = Math.max(a, Math.min(all.length, Math.floor((to - bufferFrom) * RATE)));
    return all.subarray(a, b);
  };
  let sung = [];
  const sungDuring = (from, to) => sung.some((s) => s.from < to && s.to > from);
  const queue = [];
  let previous = "";
  let settling = false;
  let finishing = false;
  let glimpsing = false;
  let lastGlimpseAt = -Infinity;
  let glimpseEvery = cfg.glimpse?.every ?? 1;
  const settleNext = async () => {
    if (settling || glimpsing) return;
    settling = true;
    try {
      while (queue.length) {
        const job = queue[0];
        const sungLine = sungDuring(job.from, job.to);
        const pad = cfg.language ? Math.min(cfg.pad, PAUSE_SECONDS / 2) : cfg.pad;
        const heardFrom = Math.max(bufferFrom, job.from - pad - (sungLine ? cfg.singingContext : cfg.context));
        const started = Date.now();
        let text = job.text;
        let words;
        if (offline) try {
          const s = offline.createStream();
          s.acceptWaveform({ samples: audioBetween(heardFrom, job.to), sampleRate: RATE });
          await offline.decodeAsync(s);
          const result = offline.getResult(s);
          let read = wordsFrom(result, job.from - pad - heardFrom);
          const firstAt = result.timestamps?.[0];
          if (read && previous && firstAt !== void 0 && firstAt < job.from - heardFrom + 0.1) read = withoutRepeat(previous, read);
          if (read) text = read;
          if (cfg.wordTimes) {
            const timed = timedWords(result, job.from - pad - heardFrom) ?? [];
            const dropped = timed.length - (read ? read.split(/\s+/).length : 0);
            words = timed.slice(Math.max(0, dropped)).map((w) => [w.text, Math.round((heardFrom + w.first) * 100) / 100]);
          }
        } catch (err) {
          post({ type: "error", message: `settling failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false });
        }
        queue.shift();
        previous = text;
        post({ type: "settled", seq: job.seq, text, from: job.from, to: job.to, ms: Date.now() - started, sung: sungLine, ...words ? { words } : {} });
      }
    } finally {
      settling = false;
    }
    if (finishing && !queue.length) post({ type: "finished" });
  };
  const glimpse = () => {
    const g = cfg.glimpse;
    if (!g || !offline || glimpsing || settling || queue.length || finishing) return;
    if (fed - lastGlimpseAt < glimpseEvery || !sungDuring(fed - 0.5, fed)) return;
    lastGlimpseAt = fed;
    glimpsing = true;
    const to = fed;
    const from = Math.max(bufferFrom, to - g.window);
    const started = Date.now();
    void (async () => {
      try {
        const s = offline.createStream();
        s.acceptWaveform({ samples: audioBetween(from, to), sampleRate: RATE });
        await offline.decodeAsync(s);
        const words = (timedWords(offline.getResult(s), 0) ?? []).map((w) => [w.text, Math.round((from + w.first) * 100) / 100]);
        const ms = Date.now() - started;
        glimpseEvery = Math.min(GLIMPSE_SLOWEST, Math.max(g.every, ms / 1e3 / GLIMPSE_DUTY));
        post({ type: "glimpse", to, ms, words });
      } catch (err) {
        post({ type: "error", message: `re-reading failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false });
      } finally {
        glimpsing = false;
        void settleNext();
      }
    })();
  };
  let phrases = "";
  let phrasesTo = 0;
  const readPhrase = () => {
    if (!offline || !cfg.language || settling || glimpsing || queue.length || finishing) return;
    const from = Math.max(phrasesTo, lineFrom);
    if (sungDuring(from, fed) || !phraseEnded(audioBetween(from, fed))) return;
    glimpsing = true;
    const line = seq;
    const to = fed;
    void (async () => {
      try {
        const s = offline.createStream();
        s.acceptWaveform({ samples: audioBetween(from - PAUSE_SECONDS / 2, to), sampleRate: RATE });
        await offline.decodeAsync(s);
        const read = wordsFrom(offline.getResult(s), 0);
        if (line === seq) {
          phrases = `${phrases} ${read}`.trim();
          phrasesTo = to;
          heard();
        }
      } catch (err) {
        post({ type: "error", message: `reading a phrase failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false });
      } finally {
        glimpsing = false;
        void settleNext();
      }
    })();
  };
  const withPhrases = (result) => {
    if (!phrases) return streamed(result);
    const since = (timedWords(result, phrasesTo - streamFrom) ?? []).filter((w) => w.first >= phrasesTo - streamFrom);
    const text = since.map((w) => w.text).join(" ");
    return text ? `${phrases} ${withoutRepeat(phrases, text)}` : phrases;
  };
  const close = (text, to = fed) => {
    if (text || to - lineFrom >= SILENT_READ_MIN_SECONDS) {
      post({ type: "closed", seq, text, from: lineFrom, to });
      queue.push({ seq, text, from: lineFrom, to });
      seq += 1;
      void settleNext();
    }
    lineFrom = to;
    phrases = "";
    last = "";
  };
  const heard = () => {
    const result = online.getResult(stream);
    const text = withPhrases(result);
    if (text && text !== last) {
      const times = result.timestamps ?? [];
      const newest = times[times.length - 1];
      const quiet = newest === void 0 ? void 0 : Math.max(0, Math.round((fed - streamFrom - newest) * 100) / 100);
      post({ type: "partial", seq, text, from: lineFrom, to: fed, quiet });
      last = text;
    }
    return text;
  };
  const decode = () => {
    while (online.isReady(stream)) online.decode(stream);
    const text = heard();
    if (online.isEndpoint(stream)) {
      if (!cfg.language) {
        close(text);
        online.reset(stream);
        streamFrom = fed;
        return;
      }
      const back = Math.min(backToPause(audioBetween(lineFrom, fed)), Math.max(0, fed - lineFrom - 0.5));
      close(text, fed - back);
      if (back) {
        stream = listen();
        stream.acceptWaveform({ samples: new Float32Array(LEAD_SECONDS * RATE), sampleRate: RATE });
        stream.acceptWaveform({ samples: audioBetween(lineFrom, fed), sampleRate: RATE });
        streamFrom = lineFrom - LEAD_SECONDS;
      } else {
        online.reset(stream);
        streamFrom = fed;
      }
    }
  };
  port?.on("message", (m) => {
    try {
      if (m.type === "mark") {
        post({ type: "mark", id: m.id ?? 0 });
      } else if (m.type === "sung" && m.from !== void 0) {
        sung = [...sung.filter((s) => s.to > bufferFrom), { from: m.from, to: Infinity }];
      } else if (m.type === "spoken" && m.from !== void 0) {
        const open = sung[sung.length - 1];
        if (open && open.to === Infinity) open.to = m.from;
      } else if (m.type === "audio" && m.samples) {
        if (cfg.skip && Atomics.load(cfg.skip, 0) === 1) return;
        stream.acceptWaveform({ samples: m.samples, sampleRate: RATE });
        chunks.push(m.samples);
        fed += m.samples.length / RATE;
        while (chunks.length > 1 && fed - bufferFrom - chunks[0].length / RATE > KEEP_SECONDS) {
          bufferFrom += chunks[0].length / RATE;
          chunks = chunks.slice(1);
        }
        decode();
        glimpse();
        readPhrase();
      } else if (m.type === "finish") {
        finishing = true;
        stream.inputFinished();
        while (online.isReady(stream)) online.decode(stream);
        close(withPhrases(online.getResult(stream)));
        stream = listen();
        if (!queue.length && !settling && !glimpsing) post({ type: "finished" });
      } else if (m.type === "abandon") {
        finishing = true;
        if (settling) queue.splice(1);
        else if (glimpsing) queue.length = 0;
        else {
          queue.length = 0;
          post({ type: "finished" });
        }
      }
    } catch (err) {
      post({ type: "error", message: err instanceof Error ? err.message : String(err), fatal: false });
    }
  });
  post({ type: "ready", loadMs: Date.now() - t0 });
};
const VOICE_BLOCK_SECONDS = 2;
const VOICE_MIN_RMS = 3e-3;
const VOICE_MAX_FAILURES = 3;
const voiceMain = (vc) => {
  const t0 = Date.now();
  const sherpa = require(vc.addonDir);
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model: vc.voice.model, numThreads: vc.voice.threads, debug: 0, provider: "cpu" });
  const size = VOICE_BLOCK_SECONDS * RATE;
  const block = new Float32Array(size);
  let filled = 0;
  let from = 0;
  let failures = 0;
  const embed = () => {
    if (failures >= VOICE_MAX_FAILURES) return;
    let sq = 0;
    for (let i = 0; i < size; i += 1) sq += block[i] * block[i];
    if (Math.sqrt(sq / size) < VOICE_MIN_RMS) return;
    try {
      const s = extractor.createStream();
      s.acceptWaveform({ sampleRate: RATE, samples: block.slice() });
      s.inputFinished();
      const e = Float32Array.from(extractor.compute(s));
      failures = 0;
      port?.postMessage({ type: "voice", from, e }, [e.buffer]);
    } catch (err) {
      failures += 1;
      post({ type: "error", message: `voice: ${err instanceof Error ? err.message : String(err)}`, fatal: false });
    }
  };
  const tags = vc.tags;
  let tagger = null;
  if (tags) {
    try {
      tagger = new sherpa.AudioTagging({ model: { ced: tags.model, numThreads: tags.threads, debug: 0, provider: "cpu" }, labels: tags.labels, topK: 1e3 });
    } catch (err) {
      post({ type: "error", message: `tags: ${err instanceof Error ? err.message : String(err)}`, fatal: false });
    }
  }
  let tagFailures = 0;
  const tag = () => {
    if (!tags || !tagger || tagFailures >= VOICE_MAX_FAILURES) return;
    try {
      const s = tagger.createStream();
      s.acceptWaveform({ sampleRate: RATE, samples: block.slice() });
      const heard = new Map(tagger.compute(s).map((e) => [e.name, e.prob]));
      const p = Float32Array.from(tags.names, (name) => heard.get(name) ?? 0);
      tagFailures = 0;
      port?.postMessage({ type: "tags", from, p }, [p.buffer]);
    } catch (err) {
      tagFailures += 1;
      post({ type: "error", message: `tags: ${err instanceof Error ? err.message : String(err)}`, fatal: false });
    }
  };
  port?.on("message", (m) => {
    if (m.type === "audio" && m.samples) {
      if (vc.skip && Atomics.load(vc.skip, 0) === 1) return;
      let i = 0;
      while (i < m.samples.length) {
        const n = Math.min(size - filled, m.samples.length - i);
        block.set(m.samples.subarray(i, i + n), filled);
        filled += n;
        i += n;
        if (filled === size) {
          embed();
          tag();
          from += VOICE_BLOCK_SECONDS;
          filled = 0;
        }
      }
    } else if (m.type === "mark") post({ type: "mark", id: m.id ?? 0 });
    else if (m.type === "finish" || m.type === "abandon") post({ type: "finished" });
  });
  post({ type: "ready", loadMs: Date.now() - t0 });
};
if (port && cfg && typeof cfg.addonDir === "string") {
  const vc = node_worker_threads.workerData;
  if (vc.voice) {
    try {
      voiceMain(vc);
    } catch (err) {
      post({ type: "error", message: err instanceof Error ? err.message : String(err), fatal: true });
    }
  } else main().catch((err) => post({ type: "error", message: err instanceof Error ? err.message : String(err), fatal: true }));
}
exports.backToPause = backToPause;
exports.phraseEnded = phraseEnded;
exports.streamed = streamed;
exports.timedWords = timedWords;
exports.withoutRepeat = withoutRepeat;
exports.wordsFrom = wordsFrom;
