"""Transcribe generated voiceover clips so you can check what was actually said.

Usage:
    python scripts/audio/verify_vo.py public/vo/<slug>/*.wav
"""

import glob
import os
import sys

import librosa
import torch
from transformers import pipeline

MODEL_ID = os.environ.get("WHISPER_MODEL", "openai/whisper-base.en")
LANG = os.environ.get("WHISPER_LANG")

paths = []
for arg in sys.argv[1:]:
    paths.extend(glob.glob(arg))

if not paths:
    print("no audio files given")
    raise SystemExit(1)

device = 0 if torch.cuda.is_available() else -1
asr = pipeline("automatic-speech-recognition", model=MODEL_ID, device=device)

for path in sorted(paths):
    audio, _ = librosa.load(path, sr=16000, mono=True)
    result = asr(audio, chunk_length_s=30, generate_kwargs=({"language": LANG} if LANG else {}))
    print(f"{os.path.basename(path)}\t{result['text'].strip()}")
