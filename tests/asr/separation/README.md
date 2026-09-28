# Separating the voices from the band

Offline experiments on whether the app hears singing better when the band is
taken out of the room's mix first. Not part of the app.

- `sep_windows.py` separates the singing windows (and the speech slices) the
  recogniser benchmarks score, each with 15 s of context either side.
- `sep_stretch.py` writes a copy of a service recording with one stretch
  replaced by its separated vocals, for the service suite to play with
  `WAV=<file>` (everything outside the stretch is byte-identical).

## Setting it up on this machine (Python 3.14, GTX 1650, driver 555)

The venv lives at `.cache/sep/v` (git-ignored, and short: PyTorch's files break
Windows' 260-character path limit under the session scratchpad).

    python -m venv .cache/sep/v
    .cache/sep/v/Scripts/python -m pip install torch --index-url https://download.pytorch.org/whl/cu126
    .cache/sep/v/Scripts/python -m pip install audioop-lts einops julius librosa audioread ml_collections \
        "numpy>=2" onnx-weekly onnx2torch-py313 "onnxruntime-gpu==1.24.1" packaging pydub pyyaml requests \
        resampy "rotary-embedding-torch>=0.6.1,<0.7.0" "samplerate==0.1.0" "scipy>=1.13,<2" six soundfile tqdm beartype
    .cache/sep/v/Scripts/python -m pip install --no-deps audio-separator==0.47.0

Traps, each met once:

- `audio-separator[gpu]` pulls `diffq-fixed`, which will not build for 3.14 on
  Windows. Install without dependencies; Demucs then imports `diffq` anyway, so
  a stand-in `diffq/__init__.py` in site-packages exposes the three names and
  refuses to run (only quantised Demucs models use it).
- The pinned `beartype<0.19` cannot read 3.14's type hints and every Roformer
  fails to build; the current `beartype` works.
- `onnxruntime-gpu` 1.30 is built for CUDA 13, which driver 555 cannot run, and
  it falls back to the CPU silently. 1.24.1 is CUDA 12.8 and uses the CUDA 12
  libraries PyTorch ships.
- The tool calls `ffmpeg`: put `.cache/tools` on PATH.
- Roformers default to eight overlapping passes; on the 1650 that is minutes
  per seven-second window. `--overlap 2`, and even then they are far from live.

## What came of it

It worked offline (full-band singing 44 → 60% of caption words) and was built
into the app, but live it made every sung line wait about two seconds for the
separated voices. Read against the app's own sung lines, the gain was not the
separation: it was the second of audio before each line that the separated
copy happened to bring. The app now reads a sung line with a second of context
from the room (`singingContext` in nvidia/driver.ts) and settles in ~0.45 s;
the separator was taken out.
