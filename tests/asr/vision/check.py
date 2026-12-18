"""
Rulers for embed.py (run before trusting its numbers).

    python -I tests/asr/vision/check.py ruler              # the model card's zero-shot example (cats.jpg -> cats/dogs/birds), fp32 vs quantized
    python -I tests/asr/vision/check.py timing [VIDEO]     # row i = frame on screen at i + 0.5 s (numbered test videos; a real stream vs accurate seeks)
    python -I tests/asr/vision/check.py bench VIDEO        # ms per frame by threads and batch; batch 1 = batch 32; float16 error
    python -I tests/asr/vision/check.py profile OUT_DIR id=VIDEO,...   # where the overlays sit: [mean frame | change at lower-third changes]
    python -I tests/asr/vision/check.py overlay OUT_DIR id=VIDEO,...   # whole frames while the operator's overlay is up, line at the band
    python -I tests/asr/vision/check.py graphic OUT_PREFIX id,id,...   # the graphic scalar on frames spread over each stream: sheets by score
    python -I tests/asr/vision/check.py verify [all|id,id,...] [--k=6] [--json=FILE]   # finished features: consistency, and k seconds re-embedded while the video is on disk

The model card example needs .cache/models-vision/ruler/cats.jpg (Xenova/transformers.js-docs, pinned).
Numbers only; sheets are pictures for a person to look at (never transcribe them).
"""
import json
import os
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import embed as E  # noqa: E402
import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

RULER_DIR = os.path.join(E.ROOT, '.cache', 'models-vision', 'ruler')
README_PROBS = [0.9989384093386391, 0.001060433633052551, 0.000001157028308360134]


def softmax(x):
    x = np.asarray(x, np.float64)
    x = x - x.max(axis=-1, keepdims=True)
    e = np.exp(x)
    return e / e.sum(axis=-1, keepdims=True)


def ruler():
    """transformers.js model card: cats.jpg vs ['cats', 'dogs', 'birds'] -> [0.99894, 0.00106, 1.2e-6]."""
    img = np.asarray(Image.open(os.path.join(RULER_DIR, 'cats.jpg')).convert('RGB'))
    out = {}
    for tf in ['onnx/text_model_quantized.onnx', 'onnx/text_model.onnx']:
        if not os.path.exists(os.path.join(E.MODEL_DIR, tf)):
            continue
        te = E.text_embeds(['cats', 'dogs', 'birds'], tf)
        for vf in ['onnx/vision_model.onnx', 'onnx/vision_model_quantized.onnx']:
            if not os.path.exists(os.path.join(E.MODEL_DIR, vf)):
                continue
            ie = E.l2(E.session(vf).run(None, {'pixel_values': E.prep(img)[None]})[0])
            p = softmax(100 * ie @ te.T)[0]
            out[vf] = ie[0]
            print(f'vision {vf} + text {tf}: {[float(f"{v:.7g}") for v in p]}  (model card {[float(f"{v:.7g}") for v in README_PROBS]})')
    if len(out) == 2:
        a, b = out['onnx/vision_model.onnx'], out['onnx/vision_model_quantized.onnx']
        print('image embedding cosine, fp32 vs quantized:', round(float(a @ b), 4))


def numbered_video(path, seconds=12, fps=30, size='64x36', codec='libx264'):
    """A test video whose frame k carries k: left half luma 16 + (k % 30) * 6, right half 16 + (k // 30) * 12
    (inside video range 16-235, so nothing clips on the way to RGB)."""
    vf = f"geq=lum='if(lt(X,W/2),16+mod(N,{fps})*6,16+floor(N/{fps})*12)':cb=128:cr=128"
    enc = ['-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p'] if codec == 'libx264' else ['-c:v', 'libvpx-vp9', '-lossless', '1', '-pix_fmt', 'yuv420p']
    subprocess.run([E.FFMPEG, '-v', 'error', '-y', '-f', 'lavfi', '-i', f'color=c=black:s={size}:r={fps}:d={seconds}', '-vf', vf] + enc + [path], check=True)


def frame_at(video, sec, w, h):
    """The first frame at or after `sec` (accurate seek), whole, float32, or None past the end."""
    r = subprocess.run([E.FFMPEG, '-v', 'error', '-nostdin', '-ss', f'{sec:.3f}', '-i', video, '-frames:v', '1',
                        '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], capture_output=True, check=True)
    b = np.frombuffer(r.stdout, np.uint8)
    return b.reshape(h, w, 3).astype(np.float32) if b.size == w * h * 3 else None


def size_of(video):
    vs = E.video_stream(E.probe(video))
    return int(vs['width']), int(vs['height'])


def timing(video=None):
    with tempfile.TemporaryDirectory() as d:
        for codec, ext in [('libx264', 'mp4'), ('vp9', 'webm')]:
            p = os.path.join(d, 'n.' + ext)
            numbered_video(p, codec=codec)
            w, h = size_of(p)
            got = []
            for rgb in E.frames(p, w, h, 2):
                g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
                left, right = g[:, : w // 2 - 4].mean(), g[:, w // 2 + 4:].mean()
                # Luma 16-235 in the video, full range out: RGB = (Y - 16) * 255 / 219.
                got.append(int(round(right * 219 / 255 / 12)) * 30 + int(round(left * 219 / 255 / 6)))
            want = [30 * i + 14 for i in range(len(got))]
            print(f'numbered {ext}: {len(got)} rows; frame index per row {got[:4]}...{got[-2:]}; expected 30i+14 (on screen at i+0.5 s) -> {"MATCH" if got == want else "DIFFERENT " + str(want[:4])}')
    if video:
        w, h = size_of(video)
        dur = float(E.probe(video)['format']['duration'])
        checks = [5, 61, int(dur * 0.37), int(dur * 0.71), int(dur) - 3]
        rows = {}
        n = 0
        for i, rgb in enumerate(E.frames(video, w, h, 3)):
            n = i + 1
            if i in checks:
                rows[i] = rgb.astype(np.float32)
        print(f'{os.path.basename(video)}: {n} rows for {dur:.3f} s')
        for i in checks:
            d = {off: float(np.abs(rows[i] - frame_at(video, i + 0.45 + off, w, h)).mean()) for off in (0.0, 0.05, 0.25, -0.5)}
            print(f'  row {i}: mean |row - first frame at/after {i + 0.45:.2f} s| = {d[0.0]:.3f}  (vs +0.05 s: {d[0.05]:.3f}, +0.25 s: {d[0.25]:.3f}, -0.5 s: {d[-0.5]:.3f})')


def bench(video, n=256):
    """ms per frame of the fp32 vision model by threads and batch; batch 1 vs 32 must agree; float16 error."""
    w, h = size_of(video)
    y0, y1 = E.band(w, h)
    dur = float(E.probe(video)['format']['duration'])
    start = int(dur * 0.4)
    rgbs = []
    for i, rgb in enumerate(E.frames(video, w, h, 3)):
        if i >= start:
            rgbs.append(rgb[y0:y1].copy())
            if len(rgbs) >= n:
                break
    t = time.perf_counter()
    x = np.stack([E.prep(r) for r in rgbs])
    print(f'preprocessing (PIL resize + centre crop): {1000 * (time.perf_counter() - t) / len(rgbs):.2f} ms/frame')
    embs = {}
    for threads in (1, 2, 4, 8):
        s = E.session(E.VISION_FILE, threads)
        nm = s.get_inputs()[0].name
        s.run(None, {nm: x[:8]})
        for b in (1, 8, 32):
            m = 64 if b == 1 else len(x)
            t = time.perf_counter()
            ys = [s.run(None, {nm: x[j:j + b]})[0] for j in range(0, m, b)]
            print(f'{E.VISION_FILE} threads {threads} batch {b:2d}: {1000 * (time.perf_counter() - t) / m:6.2f} ms/frame')
            if threads == 4:
                embs[b] = E.l2(np.concatenate(ys))
    a, b = embs[32][:64], embs[1][:64]
    print(f'batch 1 vs batch 32, same frames: min cosine {(a * b).sum(1).min():.6f}')
    a = embs[32]
    h16 = a.astype(np.float16).astype(np.float32)
    print(f'float16 storage: max |cosine(self) - 1| {np.abs((h16 * a).sum(1) - 1).max():.2e}')


def overlay_profile(vid, video, n=40, out_png=None):
    """Where the operator's overlays sit, from the picture alone (times of the OCR'd lower third, never its text):
    the mean |frame 1.5 s after - 1.5 s before| over n lower-third changes lights up the overlay (camera motion
    averages out), and the mean of n frames spread over the stream shows anything static (a ticker, a logo).
    Writes [mean frame | change map x4] with the band marked. For a person to look at; never transcribe."""
    w, h = size_of(video)
    dur = float(E.probe(video)['format']['duration'])
    path = os.path.join(E.ROOT, '.cache', 'corpus', 'operator', vid + '.json')
    starts = []
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            starts = [s['from'] for s in json.load(f).get('segments', []) if s.get('text') and 3 < s['from'] < dur - 3]
    pairs = []
    if starts:
        for t in [starts[int(k)] for k in np.linspace(0, len(starts) - 1, min(n, len(starts)))]:
            a, b = frame_at(video, t - 1.5, w, h), frame_at(video, t + 1.5, w, h)
            if a is not None and b is not None:
                pairs.append(np.abs(b - a).mean(axis=2))
    else:
        # No operator timeline: of 6n moments spread over the stream, the n where the bottom
        # (y 262-350 of 360) changed most against the band, i.e. overlay changes, not camera cuts.
        y0, y1 = E.band(w, h)
        lo, hi = int(262 * h / 360), int(350 * h / 360)
        cand = []
        for t in np.linspace(dur * 0.03, dur * 0.97, 6 * n):
            a, b = frame_at(video, t - 1.5, w, h), frame_at(video, t + 1.5, w, h)
            if a is not None and b is not None:
                d = np.abs(b - a).mean(axis=2)
                cand.append((float(d[lo:hi].mean() - d[y0:y1].mean()), d))
                if len(cand) > n:  # only the n best are kept in memory
                    cand.sort(key=lambda c: -c[0])
                    del cand[n:]
        cand.sort(key=lambda c: -c[0])
        pairs = [d for _, d in cand[:n]]
    change = np.mean(pairs, axis=0) if pairs else np.zeros((h, w), np.float32)
    used = len(pairs)
    mean = np.zeros((h, w, 3), np.float32)
    got = 0
    for t in np.linspace(dur * 0.05, dur * 0.95, n):
        f = frame_at(video, t, w, h)
        if f is not None:
            mean += f
            got += 1
    mean /= max(1, got)
    if out_png:
        y0, y1 = E.band(w, h)
        heat = np.clip(change * 4, 0, 255).astype(np.uint8)
        c = Image.new('RGB', (2 * w + 6, h + 14), (40, 40, 40))
        c.paste(Image.fromarray(mean.astype(np.uint8)), (0, 14))
        c.paste(Image.fromarray(np.stack([heat] * 3, axis=2)), (w + 6, 14))
        d = ImageDraw.Draw(c)
        for x0 in (0, w + 6):
            for y in (y0, y1):
                d.line([(x0, 14 + y), (x0 + w, 14 + y)], fill=(255, 0, 0), width=1)
        how = 'lower-third changes' if starts else 'bottom-over-band changes (no operator timeline)'
        d.text((2, 1), f'{vid}: mean of {got} frames | change at {used} {how} (x4); red = the band read', fill=(255, 255, 0))
        c.save(out_png)
    return change.mean(axis=1), used


def overlay_seconds(vid, dur, n=4):
    """Seconds inside the operator's lower-third segments (times only, never the text), else spread out."""
    path = os.path.join(E.ROOT, '.cache', 'corpus', 'operator', vid + '.json')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            segs = [s for s in json.load(f).get('segments', []) if s.get('text') and s['to'] - s['from'] >= 4]
        if segs:
            picks = [segs[int(k)] for k in np.linspace(0, len(segs) - 1, n + 2)[1:-1]]
            return [int((s['from'] + s['to']) / 2) for s in picks], 'operator'
    return [int(x) for x in np.linspace(dur * 0.15, dur * 0.85, n)], 'spread'


def overlay_sheet(vid, video, out_png, n=4, scale=0.5):
    """Whole frames at seconds when the operator's overlay was up, red lines at the band:
    every overlay must sit outside the lines. For a person to look at; never transcribe."""
    w, h = size_of(video)
    y0, y1 = E.band(w, h)
    secs, how = overlay_seconds(vid, float(E.probe(video)['format']['duration']), n)
    tw, th = int(w * scale), int(h * scale)
    canvas = Image.new('RGB', (n * (tw + 4), th + 14), (40, 40, 40))
    dr = ImageDraw.Draw(canvas)
    for k, sec in enumerate(secs):
        f = frame_at(video, sec + 0.45, w, h)
        if f is None:
            continue
        x = k * (tw + 4)
        canvas.paste(Image.fromarray(f.astype(np.uint8)).resize((tw, th), Image.BILINEAR), (x, 14))
        for y in (y0, y1):
            dr.line([(x, 14 + int(y * scale)), (x + tw, 14 + int(y * scale))], fill=(255, 0, 0), width=1)
        dr.text((x + 2, 1), f'{vid} {sec}s ({how})', fill=(255, 255, 0))
    canvas.save(out_png)
    return out_png


def stack(pngs, out_png):
    ims = [Image.open(p) for p in pngs]
    canvas = Image.new('RGB', (max(i.width for i in ims), sum(i.height for i in ims)), (0, 0, 0))
    y = 0
    for i in ims:
        canvas.paste(i, (0, y))
        y += i.height
    canvas.save(out_png)
    return out_png


def band_tiles(items, out_png, cols=5, scale=1 / 3):
    """items: (video, second, label) -> a sheet of the band the model reads. Never transcribe."""
    tiles = []
    for video, sec, lab in items:
        w, h = size_of(video)
        y0, y1 = E.band(w, h)
        f = frame_at(video, sec + 0.45, w, h)
        if f is None:
            continue
        im = Image.fromarray(f[y0:y1].astype(np.uint8))
        tiles.append((im.resize((int(im.width * scale), int(im.height * scale)), Image.BILINEAR), lab))
    tw, th = tiles[0][0].size
    rows = (len(tiles) + cols - 1) // cols
    c = Image.new('RGB', (cols * (tw + 3), rows * (th + 13)), (40, 40, 40))
    d = ImageDraw.Draw(c)
    for k, (im, t) in enumerate(tiles):
        x, y = (k % cols) * (tw + 3), (k // cols) * (th + 13)
        c.paste(im, (x, y + 12))
        d.text((x + 2, y), t, fill=(255, 255, 0))
    c.save(out_png)
    return out_png


def verify(ids=None, k=6, out_json=None):
    """Finished features before they are reused (numbers only): types and shapes, the json agrees
    (model, frames, crop, durations; the audio file still has the length recorded), every value finite,
    rows L2-normalised, scalars in range, the graphic scalar recomputed from the stored embeddings, and,
    while the video is still on disk, k seconds embedded again from accurate seeks to i + 0.45 s (the
    frame fps=1 keeps, see timing) against the stored rows: cosine, brightness and cut."""
    import gc
    if not ids:
        ids = sorted(f[:-4] for f in os.listdir(E.OUT_DIR) if f.endswith('.npy') and not f.endswith(('.scalars.npy', '.part.npy')))
    te = E.text_embeds(E.GRAPHIC_PROMPTS + E.CAMERA_PROMPTS)
    gc.collect()
    sess = None
    res = {}
    for vid in ids:
        base = os.path.join(E.OUT_DIR, vid)
        if not os.path.exists(base + '.npy'):
            res[vid] = {'ok': False, 'failed': ['no .npy']}
            print(f'{vid}: no .npy')
            continue
        e = np.load(base + '.npy')
        sc = np.load(base + '.scalars.npy')
        with open(base + '.json', encoding='utf-8') as f:
            m = json.load(f)
        n = int(e.shape[0])
        w, h = int(m['frame']['width']), int(m['frame']['height'])
        audio = os.path.join(E.ROOT, '.cache', 'corpus', 'audio', vid + '.webm')
        adur_now = float(E.probe(audio)['format']['duration']) if os.path.exists(audio) else None
        e32 = e.astype(np.float32)
        norms = np.linalg.norm(e32, axis=1)
        g = E.graphic_scores(e32, te)
        same = float(((e32[1:] * e32[:-1]).sum(1) > 0.9999).mean()) if n > 1 else 0.0
        c = {
            'dtype': e.dtype == np.float16 and sc.dtype == np.float32,
            'shape': e.ndim == 2 and e.shape[1] == m['model']['dim'] == 512 and sc.shape == (n, 3),
            'frames=json': m['frames'] == n,
            'model': (m['model']['repo'], m['model']['sha'], m['model']['file']) == (E.REPO, E.SHA, E.VISION_FILE),
            'crop': m['modelSees'] == E.seen_box(w, h) and m['crop']['y'] == E.band(w, h)[0] and m['crop']['h'] == E.band(w, h)[1] - E.band(w, h)[0],
            'frames~video': abs(n - m['videoDuration']) <= 1.0,
            'video~audio': m['audioDuration'] is not None and abs(m['videoDuration'] - m['audioDuration']) <= 2.0,
            'audio unchanged': adur_now is not None and m['audioDuration'] is not None and abs(adur_now - m['audioDuration']) <= 0.01,
            'finite': bool(np.isfinite(e32).all() and np.isfinite(sc).all()),
            'L2': float(np.abs(norms - 1).max()) < 5e-3,
            'varies': float(e32.std(axis=0).mean()) > 0.005 and same < 0.5,
            'cut': sc[0, 0] == 0 and float(sc[:, 0].min()) >= 0 and float(sc[:, 0].max()) <= 255,
            'brightness': float(sc[:, 1].min()) >= 0 and float(sc[:, 1].max()) <= 255,
            'graphic': float(sc[:, 2].min()) >= 0 and float(sc[:, 2].max()) <= 1 and float(np.abs(g - sc[:, 2]).max()) < 0.01,
        }
        r = {'frames': n, 'videoDuration': m['videoDuration'], 'audioDuration': m['audioDuration'], 'audioNow': adur_now,
             'maxNormErr': round(float(np.abs(norms - 1).max()), 5), 'sameAsPrev': round(same, 4),
             'graphicMaxDiff': round(float(np.abs(g - sc[:, 2]).max()), 5), 'graphicSeconds': int((sc[:, 2] > 0.5).sum())}
        video = video_of(vid)
        if video:
            if sess is None:
                sess = E.session(threads=1)
            nm = sess.get_inputs()[0].name
            y0, y1 = E.band(w, h)
            vx0, vx1, vy0, vy1 = E.view(w, h)
            cos, db, dc = [], [], []
            for s in [int(x) for x in np.linspace(3, n - 3, k)]:
                f = frame_at(video, s + 0.45, w, h)
                fp = frame_at(video, s - 1 + 0.45, w, h)
                if f is None or fp is None:
                    continue
                f, fp = f.astype(np.uint8), fp.astype(np.uint8)
                y = E.l2(sess.run(None, {nm: E.prep(f[y0:y1])[None]})[0])[0]
                cos.append(float(y @ e32[s]))
                _, _, th = E.scalars_of(fp[vy0:vy1, vx0:vx1], None)
                cut, bright, _ = E.scalars_of(f[vy0:vy1, vx0:vx1], th)
                db.append(abs(bright - float(sc[s, 1])))
                dc.append(abs(cut - float(sc[s, 0])))
            c['re-embedded'] = len(cos) == k and min(cos) > 0.999 and max(db) < 0.01 and max(dc) < 0.01
            r.update({'reembedded': len(cos), 'minCos': round(min(cos), 6) if cos else None,
                      'maxBrightDiff': round(max(db), 5) if db else None, 'maxCutDiff': round(max(dc), 5) if dc else None,
                      'video': os.path.relpath(video, E.ROOT).replace('\\', '/')})
        r['failed'] = [name for name, ok in c.items() if not ok]
        r['ok'] = not r['failed']
        res[vid] = r
        extra = f", re-embedded {r['reembedded']}: min cos {r['minCos']}, |bright| {r['maxBrightDiff']}, |cut| {r['maxCutDiff']}" if video else ', video gone (no re-embed)'
        print(f"{vid}: {'OK' if r['ok'] else 'FAILED ' + ','.join(r['failed'])}: {n} rows, video {m['videoDuration']} s, audio {m['audioDuration']} s, "
              f"|norm-1| {r['maxNormErr']}, graphic diff {r['graphicMaxDiff']}, graphic s {r['graphicSeconds']}{extra}", flush=True)
        del e, e32, sc
        gc.collect()
    good = sum(r['ok'] for r in res.values())
    print(f'{good}/{len(res)} verified')
    if out_json:
        with open(out_json, 'w', encoding='utf-8') as f:
            json.dump(res, f, indent=1)
    return res


def video_of(vid):
    for d in ('video', 'video-tmp'):
        p = os.path.join(E.ROOT, '.cache', 'corpus', d)
        if os.path.isdir(p):
            for f in sorted(os.listdir(p)):
                if f.startswith(vid + '.') and f.endswith(('.mp4', '.webm', '.mkv')):
                    return os.path.join(p, f)
    return None


def graphic(prefix, ids, per=40):
    """The graphic scalar from finished features: sheets of the band at the highest scores, around 0.5,
    and a random draw of the rest, from services whose video is still on disk."""
    rows = []
    for vid in ids:
        sc = np.load(os.path.join(E.OUT_DIR, vid + '.scalars.npy'))
        for s, g in enumerate(sc[:, 2]):
            rows.append((vid, s, float(g)))
    g = np.array([r[2] for r in rows])
    print(f'{len(rows)} seconds: graphic > 0.5 {int((g > 0.5).sum())}, > 0.9 {int((g > 0.9).sum())}, 0.3-0.7 {int(((g > 0.3) & (g < 0.7)).sum())}')
    rng = np.random.default_rng(1)

    def draw(sel, k):
        sel = [rows[i] for i in sel]
        return [sel[i] for i in sorted(rng.choice(len(sel), min(k, len(sel)), replace=False))] if sel else []

    groups = {'high': draw(np.where(g > 0.9)[0], per), 'mid': draw(np.where((g > 0.3) & (g <= 0.9))[0], per), 'low': draw(np.where(g <= 0.3)[0], per)}
    for name, items in groups.items():
        if items:
            print('wrote', band_tiles([(video_of(v), s, f'{v[:4]} {s} g{p:.2f}') for v, s, p in items], f'{prefix}-{name}.png'))


if __name__ == '__main__':
    cmd, rest = sys.argv[1], sys.argv[2:]
    if cmd == 'ruler':
        ruler()
    elif cmd == 'timing':
        timing(rest[0] if rest else None)
    elif cmd == 'bench':
        bench(rest[0])
    elif cmd in ('profile', 'overlay'):
        outd = rest[0]
        os.makedirs(outd, exist_ok=True)
        pngs = []
        for pair in rest[1].split(','):
            vid, video = pair.split('=')
            png = os.path.join(outd, vid + '.png')
            if cmd == 'profile':
                overlay_profile(vid, video, out_png=png)
            else:
                overlay_sheet(vid, video, png)
            pngs.append(png)
        per = 3 if cmd == 'profile' else 4
        for k in range(0, len(pngs), per):
            print('wrote', stack(pngs[k:k + per], os.path.join(outd, f'stack-{k // per}.png')))
    elif cmd == 'graphic':
        graphic(rest[0], rest[1].split(','))
    elif cmd == 'verify':
        args = [x for x in rest if not x.startswith('--')]
        opts = dict(x[2:].split('=', 1) for x in rest if x.startswith('--') and '=' in x)
        verify(args[0].split(',') if args and args[0] != 'all' else None, int(opts.get('k', 6)), opts.get('json'))
    else:
        raise SystemExit(__doc__)
