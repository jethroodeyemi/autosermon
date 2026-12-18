"""
Visual features for every service with session truth, one service at a time, resumable.

    python -I tests/asr/vision/drive.py [--ids id,id] [--min-free-gb 8] [--workers 4] [--ff-threads 3] [--sheets DIR] [--profiles DIR] [--delete-kept]

Services: the basenames of .cache/corpus/sessions/*.json (YouTube video ids), sorted.
For each one:
  - skipped when .cache/corpus/vision/<id>.npy exists (embed.py writes it last)
  - free space checked first: stops when the drive has less than --min-free-gb + 1 GB
  - the video: .cache/corpus/video/<id>.<ext> when operator-timeline.mjs already keeps it there
    (read in place; deleted only with --delete-kept, after check.py verify re-embeds seconds of it
    against the features, also for services already done), else yt-dlp, video only, <= 360p, avc1/mp4 first,
    into .cache/corpus/video-tmp/ (deleted once the features are written, or on failure);
    the direct URL is fetched as 4 MB ranges on 8 connections (YouTube throttles one long
    connection to ~90 KB/s here), yt-dlp's own download is the fallback; a finished
    download left by a stopped run is reused when its length matches the audio
  - durations: video vs .cache/corpus/audio/<id>.webm must agree within 2 s (same upload,
    so second t of the video = second t of the audio); a mismatch is flagged in status.json
  - embed.py (see its header for the outputs)
Status of every service: .cache/corpus/vision/status.json (numbers only).

Run it with -I (isolated): nothing is imported from the working directory or the download folder.
"""
import json
import os
import shutil
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import embed as E  # noqa: E402

ROOT = E.ROOT
SESSIONS = os.path.join(ROOT, '.cache', 'corpus', 'sessions')
AUDIO = os.path.join(ROOT, '.cache', 'corpus', 'audio')
KEPT = os.path.join(ROOT, '.cache', 'corpus', 'video')
TMP = os.path.join(ROOT, '.cache', 'corpus', 'video-tmp')
STATUS = os.path.join(E.OUT_DIR, 'status.json')
YTDLP = os.path.join(E.TOOLS, 'yt-dlp.exe')
FORMAT = 'bv[height<=360][vcodec^=avc1][protocol=https]/bv[height<=360][protocol=https]/bv[height<=360]/b[height<=360]'
VIDEO_EXT = ('.mp4', '.webm', '.mkv')
MAX_DIFF = 2.0


def free_gb():
    return shutil.disk_usage(ROOT).free / 1e9


def load_status():
    if os.path.exists(STATUS):
        with open(STATUS, encoding='utf-8') as f:
            return json.load(f)
    return {}


def save_status(st):
    os.makedirs(E.OUT_DIR, exist_ok=True)
    tmp = STATUS + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(st, f, indent=1, sort_keys=True)
    os.replace(tmp, STATUS)


def kept_video(vid):
    """operator-timeline.mjs's whole video, <id>.<ext> exactly (never deck-truth.mjs's <id>.<start>.mp4 pieces)."""
    if not os.path.isdir(KEPT):
        return None
    for ext in VIDEO_EXT:
        p = os.path.join(KEPT, vid + ext)
        if os.path.isfile(p):
            return p
    return None


def delete_kept(vid, log, k=8):
    """--delete-kept: delete the kept whole video once its features pass check.py verify with k seconds
    embedded again from that video. Returns {'file', 'bytes'} when deleted, else None."""
    src = kept_video(vid)
    if not src:
        return None
    import check
    r = check.verify([vid], k).get(vid, {})
    if not (r.get('ok') and r.get('reembedded') == k):
        log(f'  kept {os.path.basename(src)}: verify failed {r.get("failed")}')
        return None
    size = os.path.getsize(src)
    os.remove(src)
    log(f'  deleted {os.path.basename(src)} ({size / 1e6:.0f} MB): features verified, {free_gb():.1f} GB free')
    return {'file': os.path.basename(src), 'bytes': size, 'minCos': r.get('minCos'), 'at': time.strftime('%Y-%m-%dT%H:%M:%S')}


def clear_tmp(vid):
    if not os.path.isdir(TMP):
        return
    for f in os.listdir(TMP):
        if f.startswith(vid + '.'):
            os.remove(os.path.join(TMP, f))


def reusable_tmp(vid, audio):
    """A download a stopped run finished (no .part, probes, same length as the audio), else None."""
    if not os.path.isdir(TMP):
        return None
    for f in os.listdir(TMP):
        if f.startswith(vid + '.') and f.endswith(VIDEO_EXT):
            path = os.path.join(TMP, f)
            try:
                vd = float(E.probe(path)['format']['duration'])
                ad = float(E.probe(audio)['format']['duration'])
            except Exception:  # noqa: BLE001
                return None
            return path if abs(vd - ad) <= MAX_DIFF else None
    return None


def fetch_info(vid):
    """The chosen format's direct URL, size and headers (yt-dlp, no download)."""
    cmd = [YTDLP, '-q', '--no-warnings', '--no-playlist', '--js-runtimes', 'node', '-f', FORMAT, '--skip-download',
           '--print', '%(.{format_id,filesize,url,http_headers,ext,vcodec,width,height,protocol})j', '--', vid]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    lines = (r.stdout or '').strip().splitlines()
    if r.returncode != 0 or not lines:
        err = (r.stderr or '').strip().splitlines()
        return None, (err[-1] if err else f'yt-dlp exit {r.returncode}')[:300]
    return json.loads(lines[-1]), None


def fetch_ranges(info, out, workers=8, chunk=4 << 20):
    """Download a direct https URL as 4 MB ranges on 8 connections (YouTube throttles one long
    connection to ~90 KB/s here; short ranges are not: 175 MB in 11 s). True when every byte came."""
    import queue
    import threading
    import urllib.request
    size = int(info['filesize'])
    with open(out, 'wb') as f:
        f.truncate(size)
    q = queue.Queue()
    for a in range(0, size, chunk):
        q.put((a, min(size, a + chunk) - 1))
    got, errors, lock = [0], [], threading.Lock()

    def work():
        with open(out, 'r+b') as fh:
            while True:
                try:
                    a, b = q.get_nowait()
                except queue.Empty:
                    return
                for attempt in range(6):
                    try:
                        req = urllib.request.Request(info['url'], headers={**(info.get('http_headers') or {}), 'Range': f'bytes={a}-{b}'})
                        with urllib.request.urlopen(req, timeout=30) as r:
                            data = r.read()
                        if len(data) != b - a + 1:
                            raise IOError(f'{len(data)} of {b - a + 1} bytes')
                        fh.seek(a)
                        fh.write(data)
                        with lock:
                            got[0] += len(data)
                        break
                    except Exception as e:  # noqa: BLE001
                        if attempt == 5:
                            with lock:
                                errors.append(str(e)[:100])
                        time.sleep(1 + attempt)

    ts = [threading.Thread(target=work) for _ in range(workers)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    return not errors and got[0] == size


def download(vid, log):
    """Video only, <= 360p, avc1/mp4 first, into video-tmp: parallel ranges of the direct URL when
    the format is plain https with a known size, else yt-dlp's own download."""
    os.makedirs(TMP, exist_ok=True)
    clear_tmp(vid)
    t = time.time()
    info, err = fetch_info(vid)
    if info is None:
        return None, {'error': err}
    fmt = f"{info.get('format_id')}|{info.get('vcodec')}|{info.get('width')}x{info.get('height')}|{info.get('ext')}"
    out = os.path.join(TMP, f"{vid}.{info.get('ext') or 'mp4'}")
    ok = False
    if info.get('protocol') == 'https' and info.get('filesize') and info.get('url'):
        ok = fetch_ranges(info, out)
        if not ok:
            log('  parallel ranges failed, trying yt-dlp')
            clear_tmp(vid)
    if not ok:
        cmd = [YTDLP, '-q', '--no-warnings', '--no-progress', '--no-playlist', '--js-runtimes', 'node', '-N', '8',
               '--retries', '5', '--fragment-retries', '5', '-f', FORMAT,
               '-o', os.path.join(TMP, vid + '.%(ext)s'), '--ffmpeg-location', E.FFMPEG, '--', vid]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
        files = [os.path.join(TMP, f) for f in os.listdir(TMP) if f.startswith(vid + '.') and f.endswith(VIDEO_EXT)]
        if r.returncode != 0 or not files:
            e = (r.stderr or '').strip().splitlines()
            clear_tmp(vid)
            return None, {'error': (e[-1] if e else f'yt-dlp exit {r.returncode}')[:300], 'format': fmt}
        out = files[0]
    rec = {'format': fmt, 'downloadSeconds': round(time.time() - t, 1), 'bytes': os.path.getsize(out)}
    log(f'  downloaded {fmt} {rec["bytes"] / 1e6:.0f} MB in {rec["downloadSeconds"]:.0f} s')
    return out, rec


def pictures_only(ids, a, log):
    """The overlay pictures for services whose video is gone: fetch, draw, delete."""
    import check
    for vid in ids:
        if free_gb() < a.min_free_gb + 1.0:
            log(f'STOP: {free_gb():.1f} GB free')
            return 2
        src = kept_video(vid)
        downloaded = not src
        try:
            if not src:
                src, info = download(vid, log)
                if not src:
                    log(f'  {vid}: download failed: {info.get("error")}')
                    continue
            for d in filter(None, (a.sheets, a.profiles)):
                os.makedirs(d, exist_ok=True)
            if a.sheets:
                check.overlay_sheet(vid, src, os.path.join(a.sheets, vid + '.png'))
            if a.profiles:
                check.overlay_profile(vid, src, out_png=os.path.join(a.profiles, vid + '.png'))
            log(f'  {vid}: pictures written')
        finally:
            if downloaded:
                clear_tmp(vid)
    return 0


def main(argv):
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('--ids', default=None)
    ap.add_argument('--min-free-gb', type=float, default=8.0)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--batch', type=int, default=8)
    ap.add_argument('--ff-threads', type=int, default=3)
    ap.add_argument('--sheets', default=None, help='folder for an overlay-placement sheet per service (check.py overlay), made before the video is deleted')
    ap.add_argument('--profiles', default=None, help='folder for an overlay-geometry picture per service (check.py profile), made before the video is deleted')
    ap.add_argument('--pictures-only', action='store_true', help='only the --sheets/--profiles pictures (download, pictures, delete), no features')
    ap.add_argument('--delete-kept', action='store_true', help='delete .cache/corpus/video/<id>.<ext> (operator-timeline.mjs re-downloads it) once the features exist and check.py verify passes on it, re-embedded seconds included')
    a = ap.parse_args(argv)

    # The log is a file under Windows' ANSI code page: never let an odd character in an error stop the run.
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

    def log(m):
        print(time.strftime('%H:%M:%S'), m, flush=True)

    ids = sorted(f[:-5] for f in os.listdir(SESSIONS) if f.endswith('.json'))
    if a.ids:
        want = set(a.ids.split(','))
        ids = [i for i in ids if i in want]
    st = load_status()
    log(f'{len(ids)} services, {free_gb():.1f} GB free')
    if a.pictures_only:
        return pictures_only(ids, a, log)
    for k, vid in enumerate(ids):
        npy = os.path.join(E.OUT_DIR, vid + '.npy')
        if os.path.exists(npy):
            log(f'[{k + 1}/{len(ids)}] {vid}: features exist, skipped')
            if a.delete_kept:
                gone = delete_kept(vid, log)
                if gone:
                    st[vid] = {**st.get(vid, {}), 'keptDeleted': gone}
                    save_status(st)
            continue
        free = free_gb()
        if free < a.min_free_gb + 1.0:
            log(f'STOP: {free:.1f} GB free (< {a.min_free_gb} + 1 GB margin) before {vid}')
            st[vid] = {**st.get(vid, {}), 'status': 'stopped-low-disk', 'freeGb': round(free, 1)}
            save_status(st)
            return 2
        log(f'[{k + 1}/{len(ids)}] {vid}: {free:.1f} GB free')
        audio = os.path.join(AUDIO, vid + '.webm')
        src = kept_video(vid)
        rec = {'source': 'kept' if src else 'download'}
        downloaded = not src  # anything in video-tmp for this id is deleted at the end
        if not src:
            src = reusable_tmp(vid, audio)
            if src:
                rec.update({'reusedTmp': True})
                log(f'  reusing the finished download {os.path.basename(src)}')
        if not src:
            src, info = download(vid, log)
            rec.update(info)
            if not src:
                rec['status'] = 'download-failed'
                st[vid] = rec
                save_status(st)
                log(f'  download failed: {rec["error"]}')
                continue
            if free_gb() < a.min_free_gb:
                clear_tmp(vid)
                rec['status'] = 'stopped-low-disk'
                st[vid] = rec
                save_status(st)
                log('STOP: below the free-space floor after the download (video deleted)')
                return 2
        try:
            vinfo = E.probe(src)
            vdur = float(vinfo['format']['duration'])
            adur = float(E.probe(audio)['format']['duration']) if os.path.exists(audio) else None
            rec.update({'file': os.path.basename(src), 'videoDuration': round(vdur, 3), 'audioDuration': None if adur is None else round(adur, 3)})
            diff = None if adur is None else vdur - adur
            rec['durationDiff'] = None if diff is None else round(diff, 3)
            if diff is None or abs(diff) > MAX_DIFF:
                log(f'  WARNING: video {vdur:.1f} s vs audio {adur} s')
            meta = E.embed(vid, src, audio, E.OUT_DIR, workers=a.workers, batch=a.batch, ff_threads=a.ff_threads, log=lambda m: log(m))
            ok = diff is not None and abs(diff) <= MAX_DIFF and abs(meta['frames'] - vdur) <= 1.0
            rec.update({'status': 'ok' if ok else 'duration-mismatch', 'frames': meta['frames'],
                        'cpuMsPerFrame': meta['cpuMsPerFrame'], 'wallMsPerFrame': meta['wallMsPerFrame'], 'wallSeconds': meta['wallSeconds'],
                        'videoCodec': meta['videoCodec'], 'frame': meta['frame']})
            try:
                if a.sheets or a.profiles:
                    import check
                    for d in filter(None, (a.sheets, a.profiles)):
                        os.makedirs(d, exist_ok=True)
                    if a.sheets:
                        check.overlay_sheet(vid, src, os.path.join(a.sheets, vid + '.png'))
                    if a.profiles:
                        check.overlay_profile(vid, src, out_png=os.path.join(a.profiles, vid + '.png'))
            except Exception as e:  # noqa: BLE001
                rec['checkError'] = f'{type(e).__name__}: {e}'[:200]
                log(f'  overlay pictures failed: {rec["checkError"]}')
            log(f'  {rec["status"]}: {meta["frames"]} rows, video {vdur:.1f} s, audio {adur} s, {meta["cpuMsPerFrame"]} ms/frame on one core, {meta["wallSeconds"]:.0f} s wall')
        except Exception as e:  # noqa: BLE001
            rec.update({'status': 'error', 'error': f'{type(e).__name__}: {e}'[:300]})
            log(f'  ERROR {rec["error"]}')
        finally:
            if downloaded:
                clear_tmp(vid)
        if a.delete_kept and not downloaded and rec.get('status') == 'ok':
            try:
                gone = delete_kept(vid, log)
                if gone:
                    rec['keptDeleted'] = gone
            except Exception as e:  # noqa: BLE001
                log(f'  verify/delete of the kept video failed: {type(e).__name__}: {e}'[:300])
        st[vid] = rec
        save_status(st)
    done = [i for i in ids if os.path.exists(os.path.join(E.OUT_DIR, i + '.npy'))]
    log(f'done: {len(done)}/{len(ids)} with features, {free_gb():.1f} GB free')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
