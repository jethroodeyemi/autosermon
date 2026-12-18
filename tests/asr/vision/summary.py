"""
The state of the visual features: one row per service with session truth (numbers only).

    python -I tests/asr/vision/summary.py [--md]

Columns: id, status (drive.py), source (kept = .cache/corpus/video, download = fetched then deleted),
codec, frames (rows = seconds), video and audio durations (s) and their difference, graphic seconds
(scalar > 0.5), model ms per frame on one core; then the disk used by .cache/corpus/vision.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import embed as E  # noqa: E402
import numpy as np  # noqa: E402


def main(md=False):
    ids = sorted(f[:-5] for f in os.listdir(os.path.join(E.ROOT, '.cache', 'corpus', 'sessions')) if f.endswith('.json'))
    sp = os.path.join(E.OUT_DIR, 'status.json')
    st = json.load(open(sp, encoding='utf-8')) if os.path.exists(sp) else {}
    head = ['id', 'status', 'source', 'codec', 'frames', 'video s', 'audio s', 'diff s', 'graphic s', 'ms/frame 1 core']
    rows = []
    for vid in ids:
        r = st.get(vid, {})
        mp = os.path.join(E.OUT_DIR, vid + '.json')
        m = json.load(open(mp, encoding='utf-8')) if os.path.exists(mp) else {}
        have = os.path.exists(os.path.join(E.OUT_DIR, vid + '.npy'))
        g = ''
        if have:
            sc = np.load(os.path.join(E.OUT_DIR, vid + '.scalars.npy'))
            e = np.load(os.path.join(E.OUT_DIR, vid + '.npy'), mmap_mode='r')
            assert e.shape[0] == sc.shape[0] == m['frames'], vid
            g = str(int((sc[:, 2] > 0.5).sum()))
        rows.append([vid, r.get('status', 'done' if have else 'missing'), r.get('source', ''), m.get('videoCodec', r.get('videoCodec', '')),
                     str(m.get('frames', r.get('frames', ''))), str(m.get('videoDuration', r.get('videoDuration', ''))),
                     str(m.get('audioDuration', r.get('audioDuration', ''))), str(m.get('durationDiff', r.get('durationDiff', ''))),
                     g, str(m.get('cpuMsPerFrame', ''))])
    if md:
        print('| ' + ' | '.join(head) + ' |')
        print('|' + '---|' * len(head))
        for r in rows:
            print('| ' + ' | '.join(r) + ' |')
    else:
        wid = [max(len(h), *(len(r[k]) for r in rows)) for k, h in enumerate(head)]
        print('  '.join(h.ljust(w) for h, w in zip(head, wid)))
        for r in rows:
            print('  '.join(c.ljust(w) for c, w in zip(r, wid)))
    total = sum(os.path.getsize(os.path.join(E.OUT_DIR, f)) for f in os.listdir(E.OUT_DIR)) if os.path.isdir(E.OUT_DIR) else 0
    ok = sum(r[1] == 'ok' for r in rows)
    frames = sum(int(r[4]) for r in rows if r[4].isdigit())
    print(f'\n{ok}/{len(rows)} ok, {frames} seconds embedded, {total / 1e6:.1f} MB in {os.path.relpath(E.OUT_DIR, E.ROOT)}')


if __name__ == '__main__':
    main('--md' in sys.argv)
