"""Separates the singing windows' voices from the band, for the recogniser to be scored on.

Each window is cut with CONTEXT seconds either side (a separator working blind at an
edge does worse than it would in a service), separated, turned back into the 16 kHz
mono the app's recogniser takes, and cut back to the window.

  .cache/sep/v/Scripts/python.exe tests/asr/separation/sep_windows.py --windows windows.json --model NAME --out DIR [--overlap 2]
See README.md here for the setup.
Writes DIR/clips/<svc>-<at>.wav and DIR/timing.json.
"""
import argparse
import json
import time
import wave
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

ROOT = Path("C:/Users/rccgj/Documents/AutoSermon")
SR = 16000
CONTEXT = 15


def read_slice(wav_path, start_s, dur_s):
    with wave.open(str(wav_path), "rb") as w:
        w.setpos(int(start_s * SR))
        raw = w.readframes(int(dur_s * SR))
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--windows", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out", required=True)
    # Roformer and MDX23C passes over each stretch; the tool's default of 8 is a quality setting this GPU cannot afford.
    ap.add_argument("--overlap", type=int, default=8)
    args = ap.parse_args()
    out = Path(args.out)
    (out / "ctx").mkdir(parents=True, exist_ok=True)
    (out / "raw").mkdir(parents=True, exist_ok=True)
    (out / "clips").mkdir(parents=True, exist_ok=True)

    from audio_separator.separator import Separator

    sep = Separator(
        output_dir=str(out / "raw"),
        model_file_dir=str(ROOT / ".cache/sep/models"),
        output_format="WAV",
        output_single_stem="Vocals",
        log_level=30,
        mdxc_params={"segment_size": 256, "override_model_segment_size": False, "batch_size": 1, "overlap": args.overlap, "pitch_shift": 0},
    )
    t = time.monotonic()
    sep.load_model(model_filename=args.model)
    load_s = time.monotonic() - t

    windows = json.loads(Path(args.windows).read_text(encoding="utf8"))
    timing = []
    for w in windows:
        name = f"{w['svc']}-{w['at']}"
        start = max(0, w["at"] - CONTEXT)
        audio = read_slice(ROOT / w["wav"], start, w["at"] - start + w["len"] + CONTEXT)
        ctx = out / "ctx" / f"{name}.wav"
        sf.write(ctx, audio, SR, subtype="PCM_16")
        t = time.monotonic()
        made = sep.separate(str(ctx))
        took = time.monotonic() - t
        vocals = Path(made[0]) if Path(made[0]).is_absolute() else out / "raw" / made[0]
        v, rate = sf.read(vocals, dtype="float32", always_2d=True)
        mono = v.mean(axis=1)
        if rate != SR:
            from math import gcd

            g = gcd(SR, rate)
            mono = resample_poly(mono, SR // g, rate // g).astype(np.float32)
        offset = int((w["at"] - start) * SR)
        clip = mono[offset : offset + int(w["len"] * SR)]
        sf.write(out / "clips" / f"{name}.wav", np.clip(clip, -1, 1), SR, subtype="PCM_16")
        timing.append({"window": name, "seconds": round(took, 2), "audio": round(len(audio) / SR, 1)})
        print(f"{name}: {took:.1f} s for {len(audio) / SR:.0f} s of audio", flush=True)
        vocals.unlink(missing_ok=True)

    total = sum(t["seconds"] for t in timing)
    heard = sum(t["audio"] for t in timing)
    (out / "timing.json").write_text(
        json.dumps({"model": args.model, "load": round(load_s, 1), "windows": timing, "rtf": round(total / heard, 3)}, indent=1),
        encoding="utf8",
    )
    print(f"{args.model}: {total:.0f} s for {heard:.0f} s of audio, real-time factor {total / heard:.3f}")


if __name__ == "__main__":
    main()
