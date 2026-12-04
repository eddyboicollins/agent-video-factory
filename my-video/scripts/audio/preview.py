"""Join the final voiceover lines into one preview wav.

Usage:
    python scripts/audio/preview.py <vo_dir> <out_wav> [id ...]
"""

import glob
import os
import sys

import numpy as np
import soundfile as sf

vo_dir = sys.argv[1] if len(sys.argv) > 1 else "public/vo"
out_wav = sys.argv[2] if len(sys.argv) > 2 else "out/vo-preview.wav"
ids = sys.argv[3:]

if ids:
    files = [os.path.join(vo_dir, f"{i}.wav") for i in ids]
else:
    files = [p for p in sorted(glob.glob(os.path.join(vo_dir, "*.wav"))) if ".raw." not in p]

GAP = 0.32
parts = []
sr = None
for path in files:
    data, rate = sf.read(path, dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    sr = rate
    parts.append(data)
    parts.append(np.zeros(int(rate * GAP), dtype=np.float32))
    print(f"{os.path.basename(path)}\t{len(data) / rate:.2f}s")

os.makedirs(os.path.dirname(out_wav) or ".", exist_ok=True)
out = np.concatenate(parts)
sf.write(out_wav, out, sr)
print(f"total {len(out) / sr:.2f}s -> {out_wav}")
