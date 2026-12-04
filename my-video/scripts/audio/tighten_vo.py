"""Cut dead air out of voiceover clips without clipping letters.

Usage:
    python scripts/audio/tighten_vo.py public/vo/<slug>

Reads every *.raw.wav in <vo_dir>, writes the tightened *.wav beside it and a
durations.json map used by the video pipeline.
"""

import glob
import json
import os
import sys

import numpy as np
import soundfile as sf

FRAME = 0.01
MIN_GAP = float(os.environ.get("VO_MIN_GAP", "0.16"))
LEAD = float(os.environ.get("VO_LEAD", "0.02"))
TAIL = float(os.environ.get("VO_TAIL", "0.02"))
THRESH_DB = -34.0


def silence_runs(active: np.ndarray):
    runs = []
    start = None
    for i, is_on in enumerate(active):
        if not is_on and start is None:
            start = i
        elif is_on and start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, len(active)))
    return runs


def tighten(path: str, out_path: str) -> float:
    data, sr = sf.read(path, dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)

    hop = max(1, int(sr * FRAME))
    n_frames = len(data) // hop
    if n_frames < 4:
        sf.write(out_path, data, sr)
        return len(data) / sr

    frames = data[: n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt((frames.astype(np.float64) ** 2).mean(axis=1) + 1e-12)
    db = 20.0 * np.log10(rms + 1e-9)
    active = db > (db.max() + THRESH_DB)

    keep = np.ones(len(data), dtype=bool)
    runs = silence_runs(active)

    for idx, (start_f, end_f) in enumerate(runs):
        start = start_f * hop
        end = min(end_f * hop, len(data))
        if idx == 0:
            keep[start : max(start, end - int(sr * LEAD))] = False
        elif idx == len(runs) - 1:
            keep[start + int(sr * TAIL) : end] = False
        else:
            length = (end - start) / sr
            if length > MIN_GAP:
                excess = int((length - MIN_GAP) * sr)
                left = int(sr * MIN_GAP * 0.45)
                keep[start + left : start + left + excess] = False

    out = data[keep]
    sf.write(out_path, out, sr)
    return len(out) / sr


vo_dir = sys.argv[1] if len(sys.argv) > 1 else "public/vo"
vo_dir = vo_dir.rstrip("/\\")
rows = []

for raw in sorted(glob.glob(os.path.join(vo_dir, "*.raw.wav"))):
    name = os.path.basename(raw).replace(".raw.wav", "")
    target = os.path.join(vo_dir, f"{name}.wav")
    before = sf.info(raw).duration
    after = tighten(raw, target)
    rows.append({"id": name, "duration": round(after, 3), "raw": round(before, 3)})
    print(f"{name}\t{before:.2f}s -> {after:.2f}s")

with open(os.path.join(vo_dir, "durations.json"), "w", encoding="utf-8") as fh:
    json.dump(rows, fh, indent=2)

total = sum(r["duration"] for r in rows)
print(f"tightened total: {total:.2f}s")
