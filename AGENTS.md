# AGENTS.md

**Read [README.md](./README.md) first — it is the single source of truth.**

## 1. Pick the engine first

- "cinematic", "intro", "title", "kinetic type", "motion graphics", short, no narration → **HyperFrames**
  `npm run make -- --engine hyperframes depression-video`
- "voiceover", "narrate", "stock footage", "Pexels", "captions", "explainer", "long-form", "data" → **Remotion**
  `npm run make -- specs/<slug>.json`
- both → Remotion body + HyperFrames intro, stitch with FFmpeg.

`make.mjs` auto-detects: a `.json` target → Remotion; a folder with `hyperframes.json` → HyperFrames. Override with `--engine remotion|hyperframes`.

## 2. Remotion path (narrated)

1. `npm install` (idempotent; engine + `.venv` if Python is present + FFmpeg)
2. copy `specs/_template.json` → `specs/<slug>.json`; one sentence per scene; every scene gets a Pexels `query`
3. `npm run make -- specs/<slug>.json`
4. output: `outputs/<slug>/video/<slug>-<wxh>.mp4`

## 3. HyperFrames path (cinematic)

1. copy `depression-video/` to a new project folder (or use an existing HyperFrames project)
2. edit `index.html` + `compositions/`; keep the HyperFrames contract
3. `npm run make -- --engine hyperframes <project-dir>`
4. output: `<project-dir>/renders/<name>.mp4`

FFmpeg is installed by `npm install` (`@ffmpeg-installer`) and wired by `make.mjs`. Never tell the user to install FFmpeg or edit PATH.

**TTS is always snipsound. Pexels is always used. Captions are always on.**
