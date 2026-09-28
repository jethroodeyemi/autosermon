"""A copy of a service recording with one stretch replaced by its separated vocals.

For playing through the app (the service suite, WAV=<file>): everything outside the
stretch is the recording as it was, so the app's clock, sheet and truth still line up.

  .cache/sep/v/Scripts/python.exe tests/asr/separation/sep_stretch.py --svc s14 --from 1150 --to 1850 --model NAME --out FILE.wav
See README.md here for the setup.
"""
import argparse
import time
import wave
from math import gcd
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

ROOT = Path("C:/Users/rccgj/Documents/AutoSermon")
SR = 16000
CONTEXT = 15


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--svc", required=True)
    ap.add_argument("--from", dest="start", type=float, required=True)
    ap.add_argument("--to", type=float, required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--overlap", type=int, default=8)
    args = ap.parse_args()

    with wave.open(str(ROOT / f".cache/services/{args.svc}.wav"), "rb") as w:
        assert w.getframerate() == SR and w.getnchannels() == 1 and w.getsampwidth() == 2
        whole = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").copy()

    a = max(0, int((args.start - CONTEXT) * SR))
    b = min(len(whole), int((args.to + CONTEXT) * SR))
    work = Path(args.out).with_suffix("")
    work.mkdir(parents=True, exist_ok=True)
    ctx = work / "stretch.wav"
    sf.write(ctx, whole[a:b].astype(np.float32) / 32768.0, SR, subtype="PCM_16")

    from audio_separator.separator import Separator

    sep = Separator(
        output_dir=str(work),
        model_file_dir=str(ROOT / ".cache/sep/models"),
        output_format="WAV",
        output_single_stem="Vocals",
        log_level=30,
        mdxc_params={"segment_size": 256, "override_model_segment_size": False, "batch_size": 1, "overlap": args.overlap, "pitch_shift": 0},
    )
    sep.load_model(model_filename=args.model)
    t = time.monotonic()
    made = sep.separate(str(ctx))
    took = time.monotonic() - t
    vocals = Path(made[0]) if Path(made[0]).is_absolute() else work / made[0]
    v, rate = sf.read(vocals, dtype="float32", always_2d=True)
    mono = v.mean(axis=1)
    if rate != SR:
        g = gcd(SR, rate)
        mono = resample_poly(mono, SR // g, rate // g).astype(np.float32)
    mono = mono[: b - a]
    out = whole.copy()
    out[a : a + len(mono)] = (np.clip(mono, -1, 1) * 32767).astype("<i2")
    with wave.open(args.out, "wb") as o:
        o.setnchannels(1)
        o.setsampwidth(2)
        o.setframerate(SR)
        o.writeframes(out.tobytes())
    print(f"{args.svc} {args.start:.0f}-{args.to:.0f} s separated with {args.model} in {took:.0f} s -> {args.out}")


if __name__ == "__main__":
    main()
