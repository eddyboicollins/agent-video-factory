# HyperFrames × TTS × Pexels — AIO Video Maker

**Two engines, one repo.** A JSON brief becomes a narrated, captioned MP4 (Remotion). Or an HTML composition becomes a cinematic motion piece (HyperFrames). Local TTS, Pexels B-roll, no API keys.

- 🎬 **HyperFrames** — cinematic titles, kinetic type, motion graphics (HTML/CSS/GSAP)
- 🎞️ **Remotion** — narrated videos, Pexels B-roll, word captions, long-form, data
- 🎙️ **TTS always** — snipsound (Kokoro/Piper/Phonon in a real browser)
- 🎥 **Pexels always** — real B-roll, credited automatically (Remotion)
- 💬 **Captions always** — word-level, timed to the voice (Remotion)
- 🔧 **Zero system setup** — `npm install` brings the engine, the Python env (if Python exists), and FFmpeg
- 🤖 **Agent-ready** — one `README.md` teaches a human *and* an AI agent how to run it

---

## Which engine?

| Request sounds like… | Engine | Command |
|---|---|---|
| "cinematic", "intro", "title", "kinetic type", "motion graphics", short, no narration | **HyperFrames** | `npm run make -- --engine hyperframes depression-video` |
| "voiceover", "narrate", "stock footage", "Pexels", "captions", "explainer", "long-form", "data" | **Remotion** | `npm run make -- specs/my-topic.json` |
| both (narrated body + cinematic hero) | **Both** | Remotion body + HyperFrames intro, stitch with FFmpeg |

`make.mjs` auto-detects: a `.json` target runs Remotion; a folder with `hyperframes.json` runs HyperFrames. Override with `--engine remotion|hyperframes`.

HyperFrames needs FFmpeg — **`npm install` provides it** (`@ffmpeg-installer`), no manual PATH edits.

---

## TL;DR — 3 commands

```bash
git clone https://github.com/eddyboicollins/hyperframes-tts-pexels-AIO-vid-maker.git
cd hyperframes-tts-pexels-AIO-vid-maker
npm install          # engine + Python venv (if Python) + FFmpeg
npm run make -- specs/example-9x16.json          # Remotion
# or: npm run make -- --engine hyperframes depression-video
```

Output: `outputs/<slug>/video/<slug>-<wxh>.mp4` (Remotion) or `depression-video/renders/*.mp4` (HyperFrames).

**Node is required. Python is optional but recommended. FFmpeg is installed automatically via npm.** TTS = snipsound always. Pexels = always (Remotion). Captions = always (Remotion).

**AI agent?** Jump to [For AI agents](#for-ai-agents--copy-this-prompt) and paste the prompt. It is written so even a small model can follow it.

---

## Table of contents

1. [Which engine?](#which-engine)
2. [What it does](#what-it-does)
3. [Requirements](#requirements)
4. [Install](#install)
5. [Quick start](#quick-start)
6. [How the pipeline works](#how-the-pipeline-works)
7. [The spec format](#the-spec-format)
8. [TTS — always snipsound](#tts--always-snipsound)
9. [Pexels — always real footage](#pexels--always-real-footage)
10. [Design guide (the power of design)](#design-guide-the-power-of-design)
11. [For AI agents — copy this prompt](#for-ai-agents--copy-this-prompt)
12. [Strict rules](#strict-rules)
13. [Output layout](#output-layout)
14. [Troubleshooting](#troubleshooting)
15. [What lives where](#what-lives-where)
16. [Licenses & credits](#licenses--credits)

---

## What it does

Two ways to make a video from the same repo.

**Remotion — narrated (TTS + Pexels + captions).** You write one JSON spec: a title, a theme, and a list of scenes. Each scene is one sentence plus a Pexels search query. The pipeline then:

1. **Generates the voiceover** for every sentence (snipsound, local, no key)
2. **Trims dead air** and measures each clip's real length
3. **Writes word-by-word captions** from Whisper timings
4. **Downloads real B-roll** from Pexels for each scene
5. **Builds a Remotion composition** where scene duration = voice length
6. **Renders an MP4** with captions, motion, and credits

```
spec.json  ──►  TTS  ──►  tighten  ──►  captions  ──►  Pexels  ──►  render  ──►  MP4
```

No hand-timed scenes. The **voice decides the fate of the video** — each shot lasts exactly as long as its narration.

**HyperFrames — cinematic (HTML → MP4).** You (or an agent) write an HTML/CSS/GSAP composition. HyperFrames seeks a paused timeline frame by frame, so every render is identical. Best for titles, kinetic type, motion graphics, and short hero pieces. Template: `depression-video/`.

```
index.html + compositions/  ──►  hyperframes render  ──►  MP4
```

---

## Requirements

| Requirement | Why | Notes |
|---|---|---|
| **Node.js 22+** (`^20.19 \|\| ^22.13 \|\| >=24`) | Runs the pipeline + Remotion | Required |
| **Chrome, Edge, or Brave** | snipsound drives a real browser; Remotion renders in Chromium | Required |
| **Python 3.10+** | Trims dead air + Whisper word timings | **Strongly recommended** (without it, audio isn't trimmed and captions fall back to proportional timing) |
| **FFmpeg** | HyperFrames render | **Installed automatically via npm** (`@ffmpeg-installer`); no system install |

**No API keys.** The Pexels scraper and snipsound TTS talk to public sites directly.

---

## Install

### 1. Clone + install

```bash
git clone https://github.com/eddyboicollins/hyperframes-tts-pexels-AIO-vid-maker.git
cd hyperframes-tts-pexels-AIO-vid-maker
npm install
```

`npm install` runs a **postinstall preflight** (`setup.mjs --soft`) that:

| Does automatically | Reuses if present | If missing |
|---|---|---|
| Installs the Remotion engine into `my-video/` | `my-video/node_modules` | installs it |
| Creates `.venv` + `pip install numpy soundfile librosa torch transformers` | existing `.venv` + deps | skips Python (video still renders) |
| Checks the Node version | — | warns |
| Detects Chrome / Edge / Brave | first match | prints the fix |
| Installs FFmpeg (`@ffmpeg-installer` + `@ffprobe-installer`) | existing npm binaries | downloads them |

### 2. Verify any time

```bash
npm run doctor     # check only, installs nothing
npm run setup      # check + install local bits (venv + deps)
```

### 3. Python (optional, auto-handled)

If Python 3.10+ is on your PATH, `npm install` creates `.venv` and installs the deps for you. `make.mjs` then **auto-uses `.venv`** — you never pass `--python`.

Without Python the video still renders; audio keeps its leading/trailing silence and captions use proportional timing instead of Whisper word timings.

### 4. Browser (required for TTS + render)

snipsound auto-detects Chrome / Edge / Brave. Set `SNIPSOUND_BROWSER` if yours is unusual:

```bash
SNIPSOUND_BROWSER="C:\path\to\chrome.exe" node make.mjs specs/example-9x16.json
```

### 5. FFmpeg (automatic)

**You do not install FFmpeg.** `npm install` brings `@ffmpeg-installer/ffmpeg` and `@ffprobe-installer/ffprobe`, and `make.mjs` points HyperFrames at them automatically:

```bash
npm run make -- --engine hyperframes depression-video
```

If you prefer your own build, set `HYPERFRAMES_FFMPEG_PATH` + `HYPERFRAMES_FFPROBE_PATH` and those win.

---

## Quick start

```bash
# 1. Copy a starter spec
cp specs/example-9x16.json specs/my-topic.json      # Windows: copy specs\example-9x16.json specs\my-topic.json

# 2. Edit slug, title, theme, and scenes (one sentence per scene)

# 3. Render — .venv is detected automatically
npm run make -- specs/my-topic.json
# or: node make.mjs specs/my-topic.json
```

> `make.mjs` auto-uses `.venv` when it exists and creates it on first run if Python is on PATH. You do **not** need to pass `--python`. (If you want to force a specific interpreter, `--python <absolute path>` still works.)

**Output:**

```
outputs/<slug>/video/<slug>-1080x1920.mp4
```

### 16:9 instead of 9:16

Change two lines in the spec:

```json
"width": 1920,
"height": 1080
```

Everything else is identical. See `specs/example-16x9.json`.

### Render flags

| Flag | Effect |
|---|---|
| `--no-tts` | Reuse existing voiceover, skip TTS |
| `--no-stock` | Reuse downloaded B-roll, skip Pexels |
| `--no-render` | Build assets + spec only (no MP4) |
| `--verify` | Re-transcribe each line to check the voice |
| `--force-tts` | Regenerate TTS even if cached |
| `--out <path>` | Custom output path |
| `--python <path>` | Override Python (default: auto-detected `.venv`) |
| `--allow-multi-sentence` | Legacy escape hatch — **don't** use for new work |

---

## How the pipeline works

`make.mjs` → `my-video/scripts/pipeline.mjs`:

| Step | What happens |
|---|---|
| **1. voiceover** | snipsound writes `my-video/public/vo/<slug>/<id>.raw.wav` |
| **2. tighten** | Python cuts dead air → `<id>.wav` + `durations.json` |
| **3. verify** | Optional (`--verify`): re-transcribes each line |
| **4. captions** | Whisper word timings → `my-video/src/captions.ts` (proportional fallback) |
| **5. stock** | Pexels search + download → `my-video/public/stock/<slug>/` |
| **6. build** | Writes `my-video/src/generated/spec.ts` with measured durations |
| **7. package** | Copies audio, assets, credits → `outputs/<slug>/` |
| **8. render** | Remotion renders `outputs/<slug>/video/<slug>-<wxh>.mp4` |

**The voice is the clock.** Each scene's duration = `round(audio_seconds × fps) + 3 frames`. Write the line; never hand-time it.

---

## The spec format

A spec is one JSON file. Minimal example:

```json
{
  "slug": "my-topic",
  "title": "My Topic",
  "width": 1080,
  "height": 1920,
  "fps": 30,
  "lang": "en",
  "voice": "af_heart",
  "speed": 0.97,
  "theme": {
    "bg": "#0B0D12",
    "fg": "#F4F6F8",
    "muted": "#98A2B3",
    "accent": "#3FA7D6",
    "surface": "#151922",
    "hairline": "rgba(255,255,255,0.10)"
  },
  "scenes": [
    {
      "id": "01-open",
      "type": "stock",
      "say": "Rain has been falling on the ocean for four billion years.",
      "caption": "Rain has been falling on the ocean for four billion years.",
      "query": "ocean waves aerial"
    },
    {
      "id": "02-explain",
      "type": "text",
      "say": "Every drop carries a little salt from the rocks it touches.",
      "caption": "Every drop carries a little salt from the rocks it touches.",
      "query": "river water rocks",
      "kicker": "The source",
      "headline": "Salt rides the rain",
      "sub": "From rocks, to rivers, to the sea.",
      "align": "left"
    },
    {
      "id": "03-close",
      "type": "end",
      "say": "That is why the sea tastes the way it does.",
      "caption": "That is why the sea tastes the way it does.",
      "headline": "A salty inheritance",
      "sub": "Four billion years of rain."
    }
  ]
}
```

### Top-level fields

| Field | Default | Notes |
|---|---|---|
| `slug` | file name | Output/asset folder name. kebab-case. |
| `title` | slug | Fallback end-card title. |
| `width` / `height` | 1080 / 1920 | 9:16 = 1080×1920 · 16:9 = 1920×1080 |
| `fps` | 30 | Keep 30 unless told otherwise |
| `lang` | `en` | Segmentation + caption language |
| `voice` | `af_heart` | snipsound voice id |
| `speed` | 0.97 | 0.96–1.0 is natural |
| `theme` | dark | See below |
| `music` | none | Optional bed: `{ "src": "audio/<slug>/bed.mp3", "volume": 0.15 }` |
| `scenes` | required | Rendered in order |

### Theme

```json
{
  "bg": "#0B0D12",
  "fg": "#F4F6F8",
  "muted": "#98A2B3",
  "accent": "#3FA7D6",
  "surface": "#151922",
  "hairline": "rgba(255,255,255,0.10)"
}
```

Any scene can override `bg`, `fg`, `muted`, `accent`. `surface` is the card fill. Use a 6-digit hex for `accent`.

### Scene types

| `type` | Renders | Key fields |
|---|---|---|
| `stock` | Full-bleed Pexels **video** | `query` / `stockId` / `src`, `kicker`, `headline`, `sub`, `align`, `startFrom`, `overlay` |
| `image` | Full-bleed Pexels **photo** | Same as `stock` |
| `text` | Statement over CSS or B-roll | `kicker`, `headline`, `sub`, `align`, `query` |
| `panel` | Card / list / comparison | `panelTitle`, `rows:[{label,value,accent}]`, `badge`, `query` |
| `split` | Before / after, two columns | `left`/`right` → `{title, items[], tone:"bad"\|"good"}`, `query` |
| `metric` | One big number | `value`, `label`, `query` |
| `end` | Closing card | `headline`, `sub`, `logo` (optional **path string**), `src` |

### Common scene fields

| Field | Notes |
|---|---|
| `id` | Unique. Used for audio filenames + caption keys |
| `say` | Spoken text. **One sentence.** |
| `caption` | On-screen caption. Defaults to `say` |
| `captionPos` | `upper` / `center` / `lower` (default `lower`) |
| `query` | Pexels search. Works on **any** scene type as a B-roll background |
| `duration` | Seconds — silent scenes only |
| `voFile` | Existing audio instead of TTS |
| `seamFrames` | Frames after measured audio. Default 3 |
| `top` | Vertical anchor override (px) |

### 16:9

`"width": 1920, "height": 1080`. The engine scales type, padding, and caption positions from the canvas. See `specs/example-16x9.json`.

---

## TTS — always snipsound

**Policy: snipsound only.** It is local, needs no API key, and runs Kokoro / Piper / Phonon in a real browser.

snipsound drives a **real headless browser** to run Kokoro / Piper / Phonon locally. No API key, no network calls with your text, 123 voices across 18 languages.

```bash
# List voices
node tools/tts/snipsound/snipsound-tts.js voices --json
node tools/tts/snipsound/snipsound-tts.js voices --lang en
node tools/tts/snipsound/snipsound-tts.js voices --query warm

# Generate one clip
node tools/tts/snipsound/snipsound-tts.js speak "Hello from the pipeline." --voice af_heart --format mp3-192 --json
```

| Setting | Value |
|---|---|
| Default voice | `af_heart` (Kokoro, US Female — warm, natural) |
| Format | `wav` (pipeline) · `mp3-192` (matches site download) |
| Speed | `0.95–1.0` in specs |
| Cache | `tools/tts/snipsound/.cache/browser/` (keeps models warm, grows to a few hundred MB) |
| First run | Downloads the voice model (can take 1–2 min) |

**In a spec**, you only need `"voice": "af_heart"` and `"speed": 0.97`. The pipeline handles synthesis per scene.

---

## Pexels — always real footage

**Policy: every scene gets real Pexels B-roll.** The scraper is zero-dependency (Node 18+) and calls Pexels' own JSON API with the public web client id — no API key.

```bash
# Search videos
node tools/pexels/pexels-scraper.js search -q "ocean waves" --limit 24 --head --out ocean.jsonl

# Vertical, 1080p, downloaded
node tools/pexels/pexels-scraper.js search -q "city night" --type video \
  --orientation portrait --max-rendition-height 1080 --download ./media

# Exact media by id or URL
node tools/pexels/pexels-scraper.js ids 855986 https://www.pexels.com/video/beach-huts-855986/
```

| Useful flag | Meaning |
|---|---|
| `--type video\|photo\|all` | Media type (default `video`) |
| `-n, --limit N` | Max records |
| `--orientation portrait\|landscape` | Match your canvas |
| `--fps 30 --resolution 1080p` | Quality filters |
| `--aspect 9:16` | Local aspect filter |
| `--download DIR` | Download the best rendition |
| `--head` | Real byte sizes |
| `--details` | Photo EXIF + exact size |
| `--stats` | Views / downloads / likes |

**In a spec**, just set `"query": "..."` on a scene. The pipeline searches, picks the best match, downloads it, and writes `assets/CREDITS.md`. Use `"stockId": 123456` to pin a specific clip, or `"src": "stock/<slug>/..."` to reuse one.

> Pexels media is free under the Pexels license — keep `--delay` sane and credit photographers. The pipeline does the credit file for you.

---

## Design guide (the power of design)

The difference between "AI slop" and a video people watch is **restraint**. Follow these.

### Palette
- **One accent colour**, used for meaning (a key word, a number, a CTA). Never rainbow gradients.
- Dark ground (`#0B0D12`-ish) + warm off-white text. The accent does the pointing.
- Example accents: calm blue `#3FA7D6`, warm amber `#D9A066`, editorial red `#E4572E`.

### Typography
- One display face (Inter, or a bundled serif for emotional pieces). Weights 400–700.
- Big statements, generous line-height, never more than ~10 words on screen.
- Kickers are small, tracked, uppercase — they orient; they don't shout.

### Pacing
- **One sentence = one scene.** The picture changes with the idea.
- A scene runs ~2–6 s (whatever the voice says). Split anything over ~9 s.
- No dead air. The pipeline adds only 3 frames of seam.

### B-roll
- Full-bleed, muted, native orientation, slow push.
- Match the emotion, not just the noun: for "weight", search "tired person morning", not "weight".
- Never reuse the same clip for consecutive scenes.
- Add `kicker` / `headline` / `sub` to turn B-roll into a designed frame.

### Layout & safe areas
- 9:16: keep text inside **y 240–1500**; captions near 70% height.
- 16:9: keep text inside the central **80%**.
- Captions always on, word by word, in a distinct band. Don't duplicate the full caption as a headline.

### Motion
- Entrances land on a long ease-out; exits are one clean move and 40–50% shorter.
- Vary the entrance within a film. Don't fade-and-slide everything.
- The voice drives the cut; don't fight it.

### Story shapes that work
- **Problem → truth → hope** (mental-health pieces)
- **Myth → strike-through → fact**
- **One number that lands**
- **Before / after** (`split` scene)
- **One concrete example** worked start to finish

### Don't
Emoji labels, gradient text, glows, fake logos/testimonials, card soup, pulsing loops, purple SaaS gradients, three identical feature cards.

---

## For AI agents — copy this prompt

Paste this into your agent (Claude Code, Codex, Cursor, etc.):

```text
You are operating the AIO Video Maker in this repo. Read README.md first — it is the single source of truth.

If the user already gave a topic and format, skip questions and make it.
Otherwise ask only: (1) 9:16 or 16:9, (2) rough length, (3) audience + tone.

Steps:
1. Copy specs/_template.json -> specs/<slug>.json (kebab-case slug).
2. Write one scene per sentence. Every scene needs a Pexels `query`.
3. Pick scene types that fit: stock / text / panel / split / metric / end.
4. Theme: one accent colour, dark ground, real typography. No emoji, gradients, glows, or fake claims.
5. Field types matter: `logo`, `src`, `query` are strings; `rows` is an array; `duration` is a number. (`logo`, if used, is a path like "brand/logo-dark.png" — never `true`.)
6. Render: npm run make -- specs/<slug>.json
7. Confirm the MP4 exists at outputs/<slug>/video/<slug>-<wxh>.mp4 and has audio.

Rules: one sentence per scene; every scene changes the visual; TTS is always snipsound;
Pexels is always used; captions are always on. If a `say` runs over ~9 s, split it into two scenes.
Report the output path when done.
```

### Agent checklist

- [ ] Aspect confirmed (don't silently default)
- [ ] Spec uses one sentence per scene
- [ ] Every scene has a `query`
- [ ] Theme has a single accent colour
- [ ] No dead air; no re-used consecutive clip
- [ ] `node make.mjs ...` exits 0
- [ ] Output MP4 exists and has audio
- [ ] Credits written to `outputs/<slug>/assets/CREDITS.md`

---

## Strict rules

1. **One sentence = one scene.** The pipeline rejects a scene whose `say` has more than one sentence. Split it.
2. **Every scene changes the visual.** New B-roll, new UI state, or a new number.
3. **Captions are always on, word by word.** Never ship without captions.
4. **Every scene gets Pexels B-roll** (`query`), even text/panel/metric scenes.
5. **TTS is always snipsound.**
6. **No dead air.** Shot length = voice length + 3 frames.
7. **No promo by default.** A CTA/logo only when the brief is an ad.
8. **Design with restraint.** One accent, real type, safe areas, no AI-slop tells.
9. **Verify before reporting.** `ffprobe` dimensions/duration/audio, then watch it.
10. **No emoji, gradient text, glows, fake logos/testimonials/claims.**

---

## Output layout

Every video folder is **self-contained** — the render plus everything that made it:

```
outputs/<slug>/
  video/<slug>-<wxh>.mp4      # the deliverable
  script.txt                  # human-readable shot list + narration + credits
  spec.json                   # the exact resolved spec that rendered
  metadata.json               # voice, speed, fps, duration, node/python versions
  captions.json               # word-level timings per scene
  captions.srt                # portable subtitles (global timeline)
  audio/
    <id>.wav                  # tightened voiceover per scene
    vo-preview.wav            # stitched narration preview
    scripts.json              # spoken text per scene
    raw/<id>.raw.wav          # raw snipsound TTS before trimming
  assets/
    <used pexels clips>       # the actual B-roll used
    <logos>
    CREDITS.md                # photographer credits
  build/
    spec.ts                   # engine spec source
    captions.ts               # engine caption source
```

Cached work stays in `my-video/public/vo/<slug>/` and `my-video/public/stock/<slug>/`, so re-renders skip TTS and downloads. `outputs/` itself is git-ignored.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `FFmpeg not found` | Run `npm install` (installs `@ffmpeg-installer`), or set `HYPERFRAMES_FFMPEG_PATH` |
| `no Chrome/Edge/Brave found` | Install one, or pass `--browser "C:\path\to\chrome.exe"` |
| `python not found` / captions proportional | Install Python + deps, and pass an **absolute** `--python` path |
| `spawn .venv\Scripts\python.exe ENOENT` | Use the absolute path (the pipeline runs from `my-video/`) |
| `Cannot find module 'remotion'` | `npm install` at the repo root (installs `my-video/`) |
| Pexels `401` / `429` | Increase `--delay`, lower concurrency, rerun later |
| `One sentence per scene` error | Split `say` into multiple scenes |
| Render slow / OOM | Close other Chromium apps; lower Remotion `--concurrency` |
| Re-render regenerates TTS | It shouldn't — but use `--no-tts` to force reuse |
| Captions look off | Ensure Python deps installed; check `my-video/src/captions.ts` |
| A spec field has the wrong type (e.g. `"logo": true`) | The loader ignores/coerces invalid optional fields and prints a `spec fixes applied` warning — the build continues. Fix the warning to silence it. |

---

## What lives where

```
.
├── README.md                  # this file — the single source of truth
├── AGENTS.md                  # 5-line pointer for agent tools → README
├── package.json               # root scripts + postinstall
├── make.mjs                   # pipeline entry point (self-healing)
├── setup.mjs                  # preflight: check/reuse/install
├── specs/                     # your JSON specs + examples
│   ├── _template.json         # copy this to start a new video
│   ├── example-9x16.json
│   ├── example-16x9.json
│   └── depression-2min.json   # full 14-scene demo
├── tools/
│   ├── pexels/pexels-scraper.js     # zero-dep B-roll scraper
│   ├── tts/snipsound/               # local TTS (always use this)
│   └── audio/pixabay/               # music / SFX scraper
├── my-video/                  # Remotion engine + pipeline + components
├── outputs/                   # finished videos (git-ignored)
├── .venv/                     # Python env (git-ignored)
├── .agents/                   # agent skill notes (optional)
├── scripts/                   # helper scripts
└── depression-video/          # HyperFrames engine template (cinematic)
```

### HyperFrames engine template

`depression-video/` is a self-contained **HyperFrames** project (HTML→MP4, 40 s, 16:9) — great for titles, kinetic type, or fully code-driven motion. Copy it, edit `index.html` + `compositions/`, and render.

FFmpeg is provided by npm (`@ffmpeg-installer`) and wired by `make.mjs`. The reliable path:

```bash
npm run make -- --engine hyperframes depression-video
```

You can point it at **any** HyperFrames project, inside or outside this repo:

```bash
npm run make -- --engine hyperframes "C:\path\to\my-hyperframes-project"
```

The router sets `HYPERFRAMES_FFMPEG_PATH` / `HYPERFRAMES_FFPROBE_PATH` for the child process, so `npx hyperframes` never has to find FFmpeg on your PATH.

---

## Licenses & credits

- **Pexels** footage: free under the [Pexels license](https://www.pexels.com/license/). Credit photographers — the pipeline writes `assets/CREDITS.md`.
- **snipsound** voices: Kokoro (Apache-2.0), Supertonic 3 (Open RAIL-M — disclose AI generation), Piper (dataset licenses). See `tools/tts/snipsound/README.md`.
- **Remotion**: free for individuals and small teams; companies above its employee threshold need a [Remotion license](https://remotion.dev/license).
- **HyperFrames**: Apache-2.0.
- **Pixabay audio** (optional): follow Pixabay's license.

---

**Built as a reproducible, agent-friendly video factory. Clone it, write a spec, render.**
