"""
Per-second visual features of one service video, for the session study.

    python -I tests/asr/vision/embed.py <id> <video file> [--audio FILE] [--out DIR] [--workers 4] [--batch 8]

Run it with -I (isolated): the user's site-packages are added below by path,
nothing is imported from the working directory or from the model folder.
drive.py runs every service with session truth (download, check, embed, delete).

Row i of every array = second i of the stream, on the same clock as
.cache/corpus/audio/<id>.webm and the session truth's `from` (the same YouTube
upload): the frame on screen at i + 0.5 s. ffmpeg's fps=1 filter (start_time=0,
rounding to the nearest tick) keeps, for tick i, the last frame whose time is
before i + 0.5 s (check.py timing proves it on numbered test videos and on a
real stream against accurate seeks).

Only a band of the picture is read, y 40..200 of 360, and of it only the
square the model sees (its own preprocessing: shortest edge to 256, centre
crop 256): x 240..400, y 40..200 of 640x360. Every feature (embedding and
scalars) comes from that square. The operator's overlays stay outside it:
  - the lower third (lyrics/scripture) grows upwards with its text: its box
    starts at y 241-262 (4 lines; about 13 px a line more) and the scripture
    reference tag above it (x 32-224) at y 216 (check.py profile, 14 services);
  - an announcements ticker crawls across y 0-26 on most streams, and a
    scripture reference label sits at the top right (x 462-592, y 21-34)
    during readings on some.
Checked by eye per service (check.py profile; drive.py --profiles keeps one
for every downloaded video). An automatic per-second test was tried and
dropped: the box and tag edges sit on codec block boundaries (x 32, 224, 608).
NOT removed (caveats for whoever uses the features): full-screen graphics the
stream cuts to (sermon points, scripture, notices, giving: the `graphic`
scalar finds them) and the stage screen behind the singers/preacher, which
often shows the current slide.

Outputs in .cache/corpus/vision/ (the .npy is written last, so a run cut short
leaves no .npy and is redone):
  <id>.npy          float16 N x 512, L2-normalised MobileCLIP-S0 image embeddings
  <id>.scalars.npy  float32 N x 3: cut, brightness, graphic (see SCALAR_DOC)
  <id>.json         model repo/sha/file, dim, crop box, fps, frames, durations, ms per frame
"""
import json
import os
import site
import subprocess
import sys
import tempfile
import time

sys.path.append(site.getusersitepackages())

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import onnxruntime as ort  # noqa: E402
from PIL import Image  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
TOOLS = os.path.join(ROOT, '.cache', 'tools')
FFMPEG = os.path.join(TOOLS, 'ffmpeg.exe')
FFPROBE = os.path.join(TOOLS, 'ffprobe.exe')
OUT_DIR = os.path.join(ROOT, '.cache', 'corpus', 'vision')

# The image model, downloaded once, pinned to a commit.
REPO = 'Xenova/mobileclip_s0'
SHA = '757d59c9c6870a76a4b0306f05f5061bca15c39f'
MODEL_DIR = os.path.join(ROOT, '.cache', 'models-vision', 'Xenova--mobileclip_s0', SHA)
# fp32 only: the repo's quantized vision model is broken (check.py ruler: cosine 0.07 with fp32,
# "birds" for the model card's cats), and its quantized text model changes with the other texts
# in the batch (dynamic per-tensor quantisation: cosine 0.89 for the same prompt in two batches).
VISION_FILE = 'onnx/vision_model.onnx'
TEXT_FILE = 'onnx/text_model.onnx'

# The band read, in rows of a 360-high picture (see the header).
BAND_OF_360 = (40, 200)
# Scalars: read from the same square the model sees (a 32 x 32 grey thumbnail of it for cuts).
THUMB = 32
SCALARS = ['cut', 'brightness', 'graphic']
# Zero-shot full-screen-graphic detector on the image embedding (CLIP logit scale 100).
GRAPHIC_PROMPTS = ['a presentation slide with text', 'a title graphic with a logo', 'a countdown timer graphic',
                   'a graphic design poster with words', 'text on a plain colored background', 'a bible verse slide']
CAMERA_PROMPTS = ['a photo of a person speaking into a microphone', 'a photo of people singing on a stage',
                  'a photo of a congregation in a church', 'a photo of a band playing music',
                  'a photo of a preacher at a pulpit', 'a photo of an empty stage',
                  'a photo of a person standing in front of a large screen', 'a photo of a choir in front of a screen with words']
SCALAR_DOC = {
    'cut': 'mean absolute difference (grey levels 0-255) of a 32x32 grey thumbnail of the square the model sees, between this second and the one before; 0 for row 0',
    'brightness': 'mean grey level (0-255) of the square the model sees',
    'graphic': 'probability (0-1) that the frame is a full-screen graphic rather than a camera picture: softmax(100 * cosine) of the embedding over GRAPHIC_PROMPTS + CAMERA_PROMPTS (fp32 text encoder), summed over GRAPHIC_PROMPTS. Pixel flatness was tried and dropped: a speaker before a plain wall reads as flat as a slide (AUC 0.60 vs 0.84+)',
}


def preprocessing():
    with open(os.path.join(MODEL_DIR, 'preprocessor_config.json'), encoding='utf-8') as f:
        return json.load(f)


PRE = preprocessing()
SIZE = PRE['size']['shortest_edge']
CROP_H, CROP_W = PRE['crop_size']['height'], PRE['crop_size']['width']
RESCALE = PRE['rescale_factor'] if PRE.get('do_rescale') else 1.0
MEAN = np.array(PRE.get('image_mean', [0, 0, 0]) if PRE.get('do_normalize') else [0, 0, 0], np.float32)
STD = np.array(PRE.get('image_std', [1, 1, 1]) if PRE.get('do_normalize') else [1, 1, 1], np.float32)
RESAMPLE = PRE.get('resample', 2)  # PIL: 2 = BILINEAR


def resized_size(w, h):
    """CLIPImageProcessor: the shortest edge to SIZE, the other edge int(SIZE * long / short)."""
    if w <= h:
        return SIZE, int(SIZE * h / w)
    return int(SIZE * w / h), SIZE


def prep(rgb):
    """HxWx3 uint8 RGB -> 3 x CROP_H x CROP_W float32, as the model's own preprocessor
    (transformers' CLIPImageProcessor: PIL resize of the shortest edge, centre crop, rescale)."""
    h, w = rgb.shape[:2]
    nw, nh = resized_size(w, h)
    im = Image.fromarray(np.ascontiguousarray(rgb)).resize((nw, nh), resample=RESAMPLE)
    top, left = (nh - CROP_H) // 2, (nw - CROP_W) // 2
    im = im.crop((left, top, left + CROP_W, top + CROP_H))
    x = np.asarray(im, dtype=np.float32) * RESCALE
    x = (x - MEAN) / STD
    return x.transpose(2, 0, 1)


def band(w, h):
    """Rows [y0, y1) read from a w x h picture (BAND_OF_360 scaled, even)."""
    y0 = int(round(BAND_OF_360[0] * h / 360.0))
    y1 = int(round(BAND_OF_360[1] * h / 360.0))
    return y0 + y0 % 2, y1 - y1 % 2


def seen_box(w, h):
    """The box of the full w x h picture the model sees (band, then resize + centre crop)."""
    y0, y1 = band(w, h)
    bh = y1 - y0
    nw, nh = resized_size(w, bh)
    top, left = (nh - CROP_H) // 2, (nw - CROP_W) // 2
    sx, sy = w / nw, bh / nh
    return {'x0': round(left * sx, 1), 'x1': round((left + CROP_W) * sx, 1), 'y0': round(y0 + top * sy, 1), 'y1': round(y0 + (top + CROP_H) * sy, 1)}


def session(file=VISION_FILE, threads=1):
    o = ort.SessionOptions()
    o.intra_op_num_threads = threads
    o.inter_op_num_threads = 1
    o.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    # No busy-waiting threads between batches (ffmpeg and other work share the machine).
    o.add_session_config_entry('session.intra_op.allow_spinning', '0')
    return ort.InferenceSession(os.path.join(MODEL_DIR, file), o, providers=['CPUExecutionProvider'])


def l2(x):
    x = np.asarray(x, np.float32)
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-12)


def tokenizer():
    from tokenizers import Tokenizer
    tok = Tokenizer.from_file(os.path.join(MODEL_DIR, 'tokenizer.json'))
    tok.enable_truncation(77)
    tok.enable_padding(length=77, pad_id=tok.token_to_id('!'), pad_token='!')
    return tok


def text_embeds(texts, file=TEXT_FILE):
    """L2-normalised text embeddings (fp32 text encoder: the same for any batch)."""
    ids = np.array([e.ids for e in tokenizer().encode_batch(list(texts))], np.int64)
    s = session(file, threads=2)
    return l2(s.run(None, {s.get_inputs()[0].name: ids})[0])


def graphic_scores(emb, te=None):
    """P(full-screen graphic) per row of L2-normalised image embeddings."""
    if te is None:
        te = text_embeds(GRAPHIC_PROMPTS + CAMERA_PROMPTS)
    z = 100.0 * (np.asarray(emb, np.float32) @ te.T)
    z -= z.max(axis=1, keepdims=True)
    p = np.exp(z)
    p /= p.sum(axis=1, keepdims=True)
    return p[:, :len(GRAPHIC_PROMPTS)].sum(axis=1)


def probe(path):
    r = subprocess.run([FFPROBE, '-v', 'error', '-show_entries',
                        'format=duration,start_time,format_name:stream=index,codec_type,codec_name,width,height,start_time,duration,avg_frame_rate,pix_fmt,color_space',
                        '-of', 'json', path], capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def video_stream(info):
    return next(s for s in info['streams'] if s.get('codec_type') == 'video')


def frames(path, w, h, threads=3):
    """Yield one whole HxWx3 uint8 RGB frame per second of the video (row i = the frame on screen at i + 0.5 s)."""
    cmd = [FFMPEG, '-v', 'error', '-nostdin', '-threads', str(threads), '-i', path,
           '-map', '0:v:0', '-an', '-sn', '-dn',
           '-vf', 'fps=fps=1:start_time=0',
           '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']
    size = w * h * 3
    with tempfile.TemporaryFile() as err:
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=err, bufsize=size * 4)
        try:
            while True:
                buf = p.stdout.read(size)
                if len(buf) < size:
                    break
                yield np.frombuffer(buf, np.uint8).reshape(h, w, 3)
        finally:
            p.stdout.close()
            code = p.wait()
        err.seek(0)
        msg = err.read().decode('utf-8', 'replace').strip()
    if code != 0:
        raise RuntimeError(f'ffmpeg exit {code}: {msg[-500:]}')


def view(w, h):
    """The square the model sees, in pixels of the whole w x h picture: (x0, x1, y0, y1)."""
    b = seen_box(w, h)
    return int(round(b['x0'])), int(round(b['x1'])), int(round(b['y0'])), int(round(b['y1']))


def scalars_of(square, prev):
    """cut (vs the previous thumbnail), brightness, and this thumbnail, from the square the model sees."""
    grey = cv2.cvtColor(np.ascontiguousarray(square), cv2.COLOR_RGB2GRAY).astype(np.float32)
    th = cv2.resize(grey, (THUMB, THUMB), interpolation=cv2.INTER_AREA)
    cut = 0.0 if prev is None else float(np.abs(th - prev).mean())
    return cut, float(grey.mean()), th


def embed(vid, video, audio=None, out=OUT_DIR, workers=4, batch=8, ff_threads=3, log=print):
    """Features of one video. The model runs on `workers` threads at once, one core each
    (one session, intra-op 1: 38 ms/frame aggregate here vs 47-51 for one run on 4-8 threads)."""
    import collections
    import threading
    from concurrent.futures import ThreadPoolExecutor
    os.makedirs(out, exist_ok=True)
    info = probe(video)
    vs = video_stream(info)
    w, h = int(vs['width']), int(vs['height'])
    y0, y1 = band(w, h)
    vx0, vx1, vy0, vy1 = view(w, h)
    vdur = float(info['format']['duration'])
    adur = astart = None
    if audio and os.path.exists(audio):
        ainfo = probe(audio)
        adur = float(ainfo['format']['duration'])
        astart = float(ainfo['format'].get('start_time', 0) or 0)
    te = text_embeds(GRAPHIC_PROMPTS + CAMERA_PROMPTS)

    sess = session(threads=1)
    name = sess.get_inputs()[0].name
    lock = threading.Lock()
    model_s = [0.0]

    def run(x):
        t = time.perf_counter()
        y = sess.run(None, {name: x})[0]
        dt = time.perf_counter() - t
        with lock:
            model_s[0] += dt
        return l2(y)

    futures, inflight, rows, pending = [], collections.deque(), [], []
    prev = None
    t0 = time.perf_counter()
    with ThreadPoolExecutor(workers) as pool:
        def submit():
            if pending:
                f = pool.submit(run, np.stack(pending))
                futures.append(f)
                inflight.append(f)
                pending.clear()
            while len(inflight) > 3 * workers:  # bounded memory: wait for the oldest batch
                inflight.popleft().result()

        for full in frames(video, w, h, ff_threads):
            cut, bright, prev = scalars_of(full[vy0:vy1, vx0:vx1], prev)
            rows.append((cut, bright))
            pending.append(prep(full[y0:y1]))
            if len(pending) >= batch:
                submit()
                if len(rows) % 600 < batch:
                    log(f'  {vid}: {len(rows)} s, {1000 * model_s[0] / max(1, len(rows) - batch * len(inflight)):.0f} ms/frame on one core, {time.perf_counter() - t0:.0f} s wall')
        submit()
        e32 = np.concatenate([f.result() for f in futures])
    wall = time.perf_counter() - t0
    n = len(rows)
    if n == 0:
        raise RuntimeError('no frames')
    assert e32.shape[0] == n
    g = graphic_scores(e32, te)
    sc = np.column_stack([np.array(rows, np.float32), g.astype(np.float32)])
    e = e32.astype(np.float16)
    meta = {
        'id': vid,
        'model': {'repo': REPO, 'sha': SHA, 'file': VISION_FILE, 'dim': int(e.shape[1]),
                  'url': f'https://huggingface.co/{REPO}/resolve/{SHA}/{VISION_FILE}',
                  'textFile': TEXT_FILE, 'preprocessing': {k: PRE[k] for k in ('size', 'crop_size', 'do_center_crop', 'do_rescale', 'rescale_factor', 'do_normalize', 'resample')}},
        'embeddings': 'float16, L2-normalised (cosine = dot product)',
        'fps': 1,
        'frameAt': 'row i = the frame on screen at i + 0.5 s (ffmpeg fps=1:start_time=0)',
        'frame': {'width': w, 'height': h},
        'crop': {'x': 0, 'y': y0, 'w': w, 'h': y1 - y0, 'note': 'the band read (rows y..y+h of the whole picture): below the ticker (y 0-26 of 360) and the top-right reference label (to y 34), above the lower third and its reference tag (from y 216 of 360)'},
        'modelSees': seen_box(w, h),
        'scalarsFrom': 'the square the model sees (modelSees)',
        'scalars': {'columns': SCALARS, 'doc': SCALAR_DOC, 'graphicPrompts': GRAPHIC_PROMPTS, 'cameraPrompts': CAMERA_PROMPTS},
        'frames': n,
        'videoDuration': round(vdur, 3),
        'videoStart': float(info['format'].get('start_time', 0) or 0),
        'audioDuration': None if adur is None else round(adur, 3),
        'audioStart': astart,
        'durationDiff': None if adur is None else round(vdur - adur, 3),
        'videoCodec': vs.get('codec_name'),
        'videoFps': vs.get('avg_frame_rate'),
        'colorSpace': vs.get('color_space'),
        'cpuMsPerFrame': round(1000 * model_s[0] / n, 1),
        'wallMsPerFrame': round(1000 * wall / n, 1),
        'msNote': f'cpuMsPerFrame = model time of one frame on one core (batch {batch}, intra-op 1); wallMsPerFrame = decode + scalars + model with {workers} workers at once; CPU Ryzen 9 6900HS shared with other work',
        'wallSeconds': round(wall, 1),
        'overlayCheck': 'by eye: check.py profile (mean frame + change at the lower-third changes, band marked), written per service by drive.py --profiles before a downloaded video is deleted',
        'created': time.strftime('%Y-%m-%dT%H:%M:%S'),
    }
    base = os.path.join(out, vid)
    np.save(base + '.scalars.npy', sc)
    with open(base + '.json', 'w', encoding='utf-8') as f:
        json.dump(meta, f, indent=1)
    tmp = base + '.part.npy'
    np.save(tmp, e)
    os.replace(tmp, base + '.npy')
    return meta


def main(argv):
    import argparse
    ap = argparse.ArgumentParser(description='Per-second MobileCLIP-S0 features of one service video.')
    ap.add_argument('id')
    ap.add_argument('video')
    ap.add_argument('--audio', default=None)
    ap.add_argument('--out', default=OUT_DIR)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--ff-threads', type=int, default=3)
    ap.add_argument('--batch', type=int, default=8)
    a = ap.parse_args(argv)
    audio = a.audio or os.path.join(ROOT, '.cache', 'corpus', 'audio', a.id + '.webm')
    m = embed(a.id, a.video, audio, a.out, a.workers, a.batch, a.ff_threads)
    print(json.dumps({k: m[k] for k in ('id', 'frames', 'videoDuration', 'audioDuration', 'durationDiff', 'cpuMsPerFrame', 'wallMsPerFrame', 'wallSeconds')}))


if __name__ == '__main__':
    main(sys.argv[1:])
