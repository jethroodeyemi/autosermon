"""UVR-MDX-NET (Voc_FT) on the app's 16 kHz mono audio, offline, streamed, and timed.

No torch: the model runs in onnxruntime (CPU or DirectML) and the transforms
around it are numpy, computed the way the UVR code does with torch.stft /
torch.istft (center=True, reflect padding, periodic Hann, bins below 3 zeroed).
The room's feed is mono, so both of the model's stereo channels get the same
signal and the two it returns are averaged, as the app's prototype did
(git 5e9c20e, separation/dsp.ts).

The model's time axis is fixed at 256 frames (5.92 s) in the file, but nothing
inside depends on it (Conv, ConvTranspose, MatMul over frequency only), so the
input and output are made dynamic and any multiple of 32 frames can be run.

  python mdx_rt.py bench   --frames 32,64,128,256 --providers cpu,dml [--threads 4,8] [--reps 5]
  python mdx_rt.py offline --wav IN16k.wav --out OUT16k.wav [--overlap 0.25] [--provider cpu]
  python mdx_rt.py stream  --wav IN16k.wav --out OUT16k.wav --hop 0.5 --look 0.25 [--frames 256] [--batch 4]
  python mdx_rt.py reread  --wav IN16k.wav --out WINDOWS.f32 [--frames 256] [--window 4] [--step 1]

`reread`: for each re-read (every --step s, ending at `to`), the model on the
newest window ending exactly at `to` (no lookahead), and the last --window s
of its output written as raw float32: one fixed-length block per re-read, in
order, for glimpse-blocks.mjs.

Run from the repo root with .cache/sep/v11/Scripts/python.exe.
"""
import argparse
import json
import os
import sys
import time
import wave
from math import gcd
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly

MODEL = Path(os.environ.get("MDX_MODEL", ".cache/sep/models/UVR-MDX-NET-Voc_FT.onnx"))
RATE = 44100
APP_RATE = 16000
N_FFT = 7680
HOP = 1024
DIM_F = 3072
COMPENSATE = 1.021
WINDOW = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N_FFT) / N_FFT)).astype(np.float64)


def chunk_len(frames):
    return HOP * (frames - 1)


def session(provider="cpu", threads=0):
    import onnx
    import onnxruntime as ort

    m = onnx.load(str(MODEL))
    for t in list(m.graph.input) + list(m.graph.output):
        d = t.type.tensor_type.shape.dim[3]
        d.ClearField("dim_value")
        d.dim_param = "T"
    del m.graph.value_info[:]
    so = ort.SessionOptions()
    so.log_severity_level = 3
    if threads:
        so.intra_op_num_threads = threads
    if provider == "dml":
        so.enable_mem_pattern = False
        so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        providers = ["DmlExecutionProvider"]
    else:
        providers = ["CPUExecutionProvider"]
    s = ort.InferenceSession(m.SerializeToString(), so, providers=providers)
    if s.get_providers()[0] != providers[0]:
        raise SystemExit(f"asked for {providers[0]}, got {s.get_providers()}")
    return s


def spectrogram(chunks):
    """[B, N] mono chunks (N = HOP * (T - 1)) -> [B, 4, DIM_F, T] float32, as UVR's STFT makes it."""
    b, n = chunks.shape
    frames_n = n // HOP + 1
    pad = N_FFT // 2
    xp = np.pad(chunks.astype(np.float64), ((0, 0), (pad, pad)), mode="reflect")
    idx = np.arange(N_FFT)[None, :] + HOP * np.arange(frames_n)[:, None]
    spec = np.fft.rfft(xp[:, idx] * WINDOW, axis=-1)[:, :, :DIM_F]  # [B, T, F]
    spec = np.transpose(spec, (0, 2, 1))  # [B, F, T]
    out = np.empty((b, 4, DIM_F, frames_n), dtype=np.float32)
    out[:, 0] = spec.real
    out[:, 1] = spec.imag
    out[:, 2] = spec.real
    out[:, 3] = spec.imag
    out[:, :, :3, :] = 0
    return out


def waveform(spec):
    """[B, 4, DIM_F, T] -> [B, HOP * (T - 1)] mono: torch.istft(center=True) of the mean of the two channels."""
    b, _, f, frames_n = spec.shape
    z = ((spec[:, 0] + spec[:, 2]) * 0.5).astype(np.float64) + 1j * ((spec[:, 1] + spec[:, 3]) * 0.5).astype(np.float64)
    full = np.zeros((b, N_FFT // 2 + 1, frames_n), dtype=np.complex128)
    full[:, :f] = z
    frames = np.fft.irfft(np.transpose(full, (0, 2, 1)), n=N_FFT, axis=-1) * WINDOW  # [B, T, N_FFT]
    length = N_FFT + HOP * (frames_n - 1)
    y = np.zeros((b, length))
    env = np.zeros(length)
    w2 = WINDOW**2
    for m in range(frames_n):
        y[:, m * HOP : m * HOP + N_FFT] += frames[:, m]
        env[m * HOP : m * HOP + N_FFT] += w2
    pad = N_FFT // 2
    return (y[:, pad:-pad] / env[pad:-pad]).astype(np.float32)


def run(sess, chunks):
    spec = spectrogram(chunks)
    out = sess.run(None, {"input": spec})[0]
    return waveform(out) * COMPENSATE


def read16(path):
    with wave.open(str(path), "rb") as w:
        assert w.getframerate() == APP_RATE and w.getnchannels() == 1 and w.getsampwidth() == 2, path
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0


def write16(path, x):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(APP_RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def up(x16):
    return resample_poly(x16, 441, 160).astype(np.float32)


def down(x44, n16):
    y = resample_poly(x44, 160, 441).astype(np.float32)
    if len(y) < n16:
        y = np.pad(y, (0, n16 - len(y)))
    return y[:n16]


def cut(args, x16):
    """The part of a 16 kHz result to keep: --skip seconds in, --seconds long (0: to the end)."""
    a = int(round(args.skip * APP_RATE))
    b = a + int(round(args.seconds * APP_RATE)) if args.seconds else len(x16)
    return x16[a:b]


# ------------------------------------------------------------------ offline


def offline(args):
    """UVR's demix (audio-separator 0.47, MDX): chunks of the model's 256 frames, `overlap` apart, Hann-weighted."""
    sess = session(args.provider, args.threads)
    x16 = read16(args.wav)
    mix = up(x16)
    chunk = chunk_len(256)
    trim = N_FFT // 2
    gen = chunk - 2 * trim
    pad = gen + trim - (len(mix) % gen)
    mixture = np.concatenate([np.zeros(trim, np.float32), mix, np.zeros(pad, np.float32)])
    step = int((1 - args.overlap) * chunk)
    result = np.zeros(len(mixture), np.float64)
    divider = np.zeros(len(mixture), np.float64)
    t0 = time.monotonic()
    runs = 0
    for i in range(0, len(mixture), step):
        end = min(i + chunk, len(mixture))
        part = mixture[i:end]
        if len(part) < chunk:
            part = np.pad(part, (0, chunk - len(part)))
        out = run(sess, part[None])[0]
        w = np.hanning(end - i) if args.overlap else np.ones(end - i)
        result[i:end] += out[: end - i] * w
        divider[i:end] += w
        runs += 1
        if runs % 20 == 0:
            print(f"{i / RATE:.0f} s, {(time.monotonic() - t0) / runs:.2f} s a run", file=sys.stderr, flush=True)
    voices = (result / np.maximum(divider, 1e-8))[trim : trim + len(mix)]
    write16(args.out, cut(args, down(voices.astype(np.float32), len(x16))))
    took = time.monotonic() - t0
    print(json.dumps({"mode": "offline", "runs": runs, "seconds": round(took, 1), "audio": round(len(x16) / APP_RATE, 1), "rtf": round(took / (len(x16) / APP_RATE), 3)}))


# ------------------------------------------------------------------ streaming


def stream(args):
    """The live design (stream.ts): every hop, the model on the newest window; keep the hop that ends `look` before the newest audio, crossfaded."""
    sess = session(args.provider, args.threads)
    x16 = read16(args.wav)
    x44 = up(x16)
    chunk = chunk_len(args.frames)
    hop = int(round(args.hop * RATE))
    look = max(N_FFT // 2, int(round(args.look * RATE))) if args.look > 0 else 0
    fade = int(0.01 * RATE)
    out = np.zeros(len(x44), np.float32)
    starts = list(range(0, len(x44) - hop - look + 1, hop))
    t0 = time.monotonic()
    tail = None
    for b0 in range(0, len(starts), args.batch):
        group = starts[b0 : b0 + args.batch]
        chunks = np.zeros((len(group), chunk), np.float32)
        for j, done in enumerate(group):
            end = done + hop + look
            s = end - chunk
            a = max(0, s)
            chunks[j, a - s :] = x44[a:end]
        voices = run(sess, chunks)
        for j, done in enumerate(group):
            end = done + hop + look
            s = end - chunk
            stretch = voices[j, done - s : done + hop - s].copy()
            if tail is not None:
                # The previous stretch's last `fade` samples overlap this one's first ones: fade between them.
                r = (np.arange(fade) + 0.5) / fade
                prev_from = done - fade
                out[prev_from:done] = tail * (1 - r) + voices[j, prev_from - s : done - s] * r
            out[done : done + hop] = stretch
            tail = stretch[-fade:].copy()
        if (b0 // args.batch) % 50 == 0:
            el = time.monotonic() - t0
            print(f"{starts[b0] / RATE:.0f} s, {el / max(1, b0 + len(group)):.3f} s a run", file=sys.stderr, flush=True)
    took = time.monotonic() - t0
    write16(args.out, cut(args, down(out, len(x16))))
    print(json.dumps({"mode": "stream", "frames": args.frames, "hop": args.hop, "look": round(look / RATE, 3), "runs": len(starts), "seconds": round(took, 1)}))


def reread(args):
    """One model run per re-read, ending exactly at the re-read's end: the re-read gets the newest `window` seconds of it."""
    sess = session(args.provider, args.threads)
    x16 = read16(args.wav)
    x44 = up(x16)
    chunk = chunk_len(args.frames)
    win16 = int(round(args.window * APP_RATE))
    win44 = int(round(args.window * RATE))
    assert win44 <= chunk, f"{args.frames} frames is {chunk / RATE:.2f} s, shorter than the {args.window} s window"
    total = len(x16) / APP_RATE
    tos = [round(args.step * k, 6) for k in range(1, int(total / args.step + 1e-9) + 1)]
    # Re-reads ending after --skip, up to --seconds past it: the blocks then line up with to = step, 2 step, ... from --skip.
    tos = [t for t in tos if t > args.skip + 1e-9 and (not args.seconds or t <= args.skip + args.seconds + 1e-9)]
    t0 = time.monotonic()
    with open(args.out, "wb") as f:
        for b0 in range(0, len(tos), args.batch):
            group = tos[b0 : b0 + args.batch]
            chunks = np.zeros((len(group), chunk), np.float32)
            for j, to in enumerate(group):
                end = int(round(to * RATE))
                s = end - chunk
                a = max(0, s)
                chunks[j, a - s :] = x44[a:end]
            voices = run(sess, chunks)
            for j, to in enumerate(group):
                v16 = resample_poly(voices[j, chunk - win44 - 441 :], 160, 441).astype(np.float32)
                # Drop the 160 samples the extra 441 brought in, so the block is exactly [to - window, to).
                block = v16[160 : 160 + win16]
                if len(block) < win16:
                    block = np.pad(block, (0, win16 - len(block)))
                f.write(block.astype("<f4").tobytes())
            if (b0 // args.batch) % 50 == 0:
                print(f"{group[0]:.0f} s, {(time.monotonic() - t0) / (b0 + len(group)):.3f} s a run", file=sys.stderr, flush=True)
    took = time.monotonic() - t0
    print(json.dumps({"mode": "reread", "frames": args.frames, "window": args.window, "step": args.step, "runs": len(tos), "seconds": round(took, 1)}))


# ------------------------------------------------------------------ timing


def bench(args):
    if args.priority != "normal":
        # A busier machine's stand-in for a quiet one: the separator's threads get the cores first (nothing else is stopped).
        import ctypes

        cls = {"above": 0x8000, "high": 0x80}[args.priority]
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), cls)
    rng = np.random.default_rng(0)
    rows = []
    for provider in args.providers.split(","):
        for threads in [int(t) for t in args.threads.split(",")] if provider == "cpu" else [0]:
            try:
                sess = session(provider, threads)
            except Exception as e:  # noqa: BLE001
                print(f"{provider}: {e}", file=sys.stderr)
                continue
            for frames in [int(f) for f in args.frames.split(",")]:
                chunk = chunk_len(frames)
                x = (rng.standard_normal((1, chunk)) * 0.1).astype(np.float32)
                spec = spectrogram(x)
                sess.run(None, {"input": spec})  # warm-up
                model, dsp, cpu = [], [], []
                for _ in range(args.reps):
                    t = time.perf_counter()
                    spec = spectrogram(x)
                    t1 = time.perf_counter()
                    c1 = time.process_time()
                    out = sess.run(None, {"input": spec})[0]
                    c2 = time.process_time()
                    t2 = time.perf_counter()
                    waveform(out)
                    t3 = time.perf_counter()
                    model.append(t2 - t1)
                    cpu.append(c2 - c1)
                    dsp.append((t1 - t) + (t3 - t2))
                row = {
                    "provider": provider,
                    "threads": threads,
                    "frames": frames,
                    "window_s": round(chunk / RATE, 2),
                    "model_ms": round(1000 * float(np.median(model)), 1),
                    "model_min_ms": round(1000 * float(np.min(model)), 1),
                    "model_p90_ms": round(1000 * float(np.percentile(model, 90)), 1),
                    "model_cpu_ms": round(1000 * float(np.median(cpu)), 1),
                    "priority": args.priority,
                    "dsp_ms": round(1000 * float(np.median(dsp)), 1),
                }
                rows.append(row)
                print(json.dumps(row), flush=True)
    if args.json:
        Path(args.json).write_text(json.dumps(rows, indent=1), encoding="utf8")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("bench")
    b.add_argument("--frames", default="32,64,128,256")
    b.add_argument("--providers", default="cpu,dml")
    b.add_argument("--threads", default="4,8")
    b.add_argument("--reps", type=int, default=5)
    b.add_argument("--json")
    b.add_argument("--priority", default="normal", choices=["normal", "above", "high"])
    for name in ("offline", "stream", "reread"):
        p = sub.add_parser(name)
        p.add_argument("--wav", required=True)
        p.add_argument("--out", required=True)
        p.add_argument("--provider", default="cpu")
        p.add_argument("--threads", type=int, default=0)
        p.add_argument("--frames", type=int, default=256)
        p.add_argument("--batch", type=int, default=1)
        p.add_argument("--skip", type=float, default=0)
        p.add_argument("--seconds", type=float, default=0)
        if name == "offline":
            p.add_argument("--overlap", type=float, default=0.25)
        if name == "stream":
            p.add_argument("--hop", type=float, default=0.5)
            p.add_argument("--look", type=float, default=0.5)
        if name == "reread":
            p.add_argument("--window", type=float, default=4)
            p.add_argument("--step", type=float, default=1)
    args = ap.parse_args()
    {"bench": bench, "offline": offline, "stream": stream, "reread": reread}[args.cmd](args)


if __name__ == "__main__":
    main()
