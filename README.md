# AIO Video Maker — topic in, narrated video out

A JSON spec becomes a finished MP4 with:

- **Voiceover**: snipsound TTS (Kokoro voices, runs locally in a browser, no API key)
- **Pexels videos**: real footage for every `stock` scene
- **Real photos** for specific things Pexels doesn't have (WW2, people, named games): Wikimedia Commons, Openverse, Internet Archive, then the web. No API keys, no headless browser
- **CSS design screens**: animated text / number / card scenes that break up the footage rhythm
- **Captions**: always on, word by word

Built so a cheap or local model (no vision needed) can drive it. **AI agents: read [AGENTS.md](AGENTS.md).**

## Requirements

- **Node.js 22.13+** and an internet connection. That's all.
- `npm install` brings the video engine (Remotion), FFmpeg, and its own Chrome.
  No Python, no system FFmpeg, no browser install, no API keys.
- **AI model:** anything with tool calling at roughly 30B or bigger (e.g. Nemotron 3.5 Lightning 30B or larger).
  Tiny local models (~2B, like LFM3 1.7B) overthink, skip AGENTS.md and fail. Use them only for chat.

## Use

```
git clone https://github.com/eddyboicollins/agent-video-factory.git
cd agent-video-factory
npm install
npm run doctor
npm run new -- "why the sea is salty" --aspect 9:16 --seconds 45
```

Edit `specs/<slug>.json` (replace every `WRITE ...`), then:

```
npm run check -- specs/<slug>.json
npm run make -- specs/<slug>.json
```

Output: `outputs/<slug>/video/<slug>-<w>x<h>.mp4`. Try it right away with `npm run make -- examples/example-9x16.json`.

## Commands

| command | does |
|---|---|
| `npm run doctor` | checks Node, engine, FFmpeg, browser, internet; every FAIL says the fix |
| `npm run new -- "topic" --aspect 9:16 --seconds 60` | writes a starter spec with the right scene count and rhythm |
| `npm run images -- "what the photo shows"` | text list of real photos (Wikimedia, Openverse, Archive, web) with size, licence, description |
| `npm run check -- specs/x.json` | lists every spec problem, one line each, with the fix |
| `npm run make -- specs/x.json` | Pexels → voice → trim → captions → render → verify |
| `npm run status` | % done + time left of the video being made, or its link when done |
| `npm run verify -- <slug>` | plain-text checks: resolution, duration, audio, loudness, captions, clips |
| `npm run preview -- <slug>` | one still per scene + contact sheet (for models that can see) |
| `npm run swap -- <slug> <scene-id> [--query "words"]` | replaces a Pexels clip and re-renders (voice reused) |
| `npm run studio` | opens the Remotion studio on the last build |

`make` flags: `--force-tts` (re-record all lines), `--no-render`, `--out file.mp4`.
Re-running is cheap: unchanged lines and downloaded clips are reused.

## Spec

```json
{
  "slug": "example-ocean",
  "title": "Why the sea is salty",
  "aspect": "9:16",
  "voice": "af_heart",
  "speed": 1,
  "accent": "#3FA7D6",
  "scenes": [
    { "type": "stock",  "say": "Rain has fallen on the ocean for four billion years.", "query": "rain ocean" },
    { "type": "text",   "say": "Water leaves as vapor, but the salt stays behind.", "headline": "Water leaves. Salt stays." },
    { "type": "metric", "say": "Seawater is about three and a half percent salt.", "value": "3.5%", "label": "Salt in seawater" },
    { "type": "end",    "say": "That is why the sea tastes the way it does.", "headline": "A salty inheritance" }
  ]
}
```

Scene types and their fields are in [AGENTS.md](AGENTS.md#scene-types). Rules: one sentence per scene, every `stock`
scene has a `query`, max 4 `stock` scenes in a row. Voices: `node tools/tts/snipsound/snipsound-tts.js voices`.

## Output folder

```
outputs/<slug>/
  video/<slug>-<w>x<h>.mp4   the video
  script.txt                 shot list: scene, Pexels clip or CSS screen, length, line
  captions.srt / .json       word timings
  audio/<id>.wav             trimmed voice per scene
  CREDITS.md                 Pexels credits
  spec.json, metadata.json   exactly what was rendered
  preview/                   stills + sheet.jpg (after npm run preview)
```

## Layout

```
AGENTS.md        instructions for AI agents
cli/             new, check, verify, preview, swap, doctor (+ lib/)
specs/           your specs only (created by npm run new)
examples/        _template.json + example-9x16.json (reference, do not edit)
my-video/        Remotion engine + scripts/pipeline.mjs (don't edit for normal use)
tools/pexels/    Pexels search + download (no API key)
tools/tts/       snipsound TTS driver
```

## Licenses

Pexels footage: [Pexels License](https://www.pexels.com/license/), credited in `CREDITS.md`.
Remotion has its own [license terms](https://www.remotion.dev/license) for companies.
