# AIO Video Maker — topic in, narrated video out

A JSON spec becomes a finished MP4 with:

- **Voiceover**: Kokoro voices run locally in Node (English, no browser, no API key); other languages use snipsound TTS in a browser
- **Pexels videos**: real footage for every `stock` scene
- **Real photos** for specific things Pexels doesn't have (WW2, people, named games): Wikimedia Commons, Openverse, Internet Archive, then the web. No API keys, no headless browser
- **CSS design screens**: animated text / number / card scenes that break up the footage rhythm
- **Captions**: always on, word by word
- **Product promos**: `npm run brand` grabs a site's real look; animated `block` scenes (browser, phone, pricing, chart...) and free-form `html` scenes (your own HTML/CSS/GSAP animation, frame-synced, layout-checked)

Built so a cheap or local model (no vision needed) can drive it. **AI agents: read [AGENTS.md](AGENTS.md).**

## Requirements

- **Node.js 22.13+** and an internet connection. That's all.
- `npm install` brings the video engine (Remotion), FFmpeg, and its own Chrome.
  No Python, no system FFmpeg, no browser install, no API keys.
- **AI model:** anything with tool calling. ~30B (e.g. Nemotron 3.5 Lightning 30B) handles long videos; ~9B local models
  (Qwen 3.5 9B) work best with shorter videos (60-90 s) and a context length of 32k+ in LM Studio.
  Tiny models (~2B, like LFM3 1.7B) can't hold the rules; use them only for chat.

## Agents (opencode)

Open this folder in [opencode](https://opencode.ai) and just ask for a video. The repo's `opencode.json` sets up:

- a default **`video` agent** that can only use the video tools, read/edit `specs/`, search the web and run `npm run ...`
  (no scripts, no reading engine code or old videos, no installing), so even small models can't wander off;
- an MCP server (`cli/mcp.mjs`, no dependencies) with typed tools: `video_new_video`, `video_update_scene`,
  `video_list_scenes`, `video_search_videos`, `video_search_photos`, `video_check`, `video_script`, `video_voice`,
  `video_approve`, `video_find_media`, `video_preview_scenes`, `video_make_video`, `video_status`, `video_brand_kit`,
  `video_look_at_scene` (returns a picture for vision models), ...

Other MCP clients can use the same server: `node cli/mcp.mjs` (stdio).

## Use (by hand or any agent)

```
git clone https://github.com/eddyboicollins/agent-video-factory.git
cd agent-video-factory
npm install
npm run doctor
npm run new -- "why the sea is salty" --for shorts --seconds 45
```

Fill `specs/<slug>.json` (replace every `WRITE ...`), then:

```
npm run check -- specs/<slug>.json
npm run script -- specs/<slug>.json        # paste the script to the user, ask
npm run approve -- specs/<slug>.json --script
npm run voice -- specs/<slug>.json         # user hears outputs/<slug>/voice-full.mp3, ask
npm run approve -- specs/<slug>.json --voice
npm run assets -- specs/<slug>.json
npm run preview-scenes -- specs/<slug>.json # show every SHEET, ask scene by scene
npm run approve -- specs/<slug>.json --scene 3 --scene 7
npm run make -- specs/<slug>.json
```

**Show, don't just link:** every picture an agent makes for you is attached **in the chat as an image** - the tools attach it, so a phone can tap and zoom it - and opened in the app too (file panel / audio player, via the browser tabs tool). `npm run preview-scenes` also writes `outputs/<slug>/preview/gallery.html`: every scene picture, in order, on one scrollable page. A reply that only says "I opened the sheet" shows nothing and fails the gate.

**Questions come as clickable options:** the agent asks with OpenCode's ask tool, not with a wall of text - one or two sentences, then the card (angle, length, source mix, tone, approvals).

**Nothing goes blind:** the script, the full voiceover and every scene are shown and approved before the render.
`make` refuses until all three are recorded; editing a line/voice/scene voids that approval automatically.

Output: `outputs/<slug>/video/<slug>-<w>x<h>.mp4`. Try it right away with `npm run make -- examples/example-9x16.json --auto`.

## Commands

| command | does |
|---|---|
| `npm run doctor` | checks Node, engine, FFmpeg, browser, internet; every FAIL says the fix |
| `npm run new -- "topic" --aspect 9:16 --seconds 60` | writes a starter spec with the right scene count and rhythm |
| `npm run brand -- https://their-site.com` | brand kit: colours, fonts, CSS variables, logo, desktop/mobile screenshots -> `"brand": "<name>"` |
| `npm run pexels -- "words"` | text list of 20 real Pexels videos (id, length, size, title, tags) - pick one with `"stockId"` |
| `npm run images -- "what the photo shows"` | text list of real photos (Wikimedia, Openverse, Archive, web) with size, licence, description, url - pick one with `"photoUrl"` |
| `npm run assets -- specs/x.json` | finds + checks media for every scene, prints a report, writes the picks into the spec (required before make) |
| `npm run scenes -- specs/x.json` | a markdown table per scene: position, id, type, sentence, on-screen text, and where its footage comes from (a clip = which video, which seconds, what is said there) |
| `npm run check -- specs/x.json` | lists every spec problem, one line each, with the fix |
| `npm run script -- specs/x.json` | the whole script as a markdown table (every line + what each shot shows) to paste to the user before any voice |
| `npm run voice -- specs/x.json` | records only the voiceover and merges it to `outputs/<slug>/voice-full.mp3` for the user to hear |
| `npm run approve -- specs/x.json --script\|--voice\|--scene 3\|--all-scenes` | records the user's explicit approval; prints what is still missing (no flags = status) |
| `npm run make -- specs/x.json` | checks, then renders in the background (Pexels → voice → captions → render → verify) and pops a desktop notification when done. The agent tracks it as a background job (`video_make_video` → `video_job`), with no terminal window. `--foreground` waits instead, `--window` opens the progress window |
| `npm run status` | % done + time left of the video being made, or its link when done |
| `npm run webvideos -- "words" [--site youtube\|tiktok\|x\|facebook\|instagram]` | real web videos with a CODE each (or a CODE/link: its details) |
| `npm run transcribe -- V7K2Q [--find "words"]` | what is said, with times (captions; optional local Whisper if `@huggingface/transformers` is installed) |
| `npm run shots -- <C7K2Q|V7K2Q|link|pexels id|file> [--from 1:05 --to 1:40]` | watch a video as pictures: one frame per shot, on a sheet with times (for agents that can see) |
| `npm run cut -- V7K2Q --from 1:05 --to 1:11 [--aspect 9:16] [--area center\|x,y,w,h]` | a silent clip (max 60 s) -> use as `"clip": "C7K2Q"` in a stock scene. Downloads via [yt-dlp](https://github.com/yt-dlp/yt-dlp), fetched into `tools/bin` on first use. Respect the source's rights. |
| `npm run ai-image -- "prompt" [--aspect 9:16|16:9]` | an AI image (FLUX.1-schnell on Hugging Face, backup Pollinations; no key) -> `"ai": "A7K2Q"` in a scene |
| `npm run preview-scenes -- specs/<slug>.json [--scenes 3,7]` | every scene as a still picture before rendering (real media, design, captions; timing estimated, no voice) + contact sheets and a scrollable `gallery.html` in `outputs/<slug>/preview/` |
| `npm run stop` | stops the background render; `make ... --restart` stops it and renders again with the current spec |
| `npm run watch` | live progress window for people (bar, step, time left) - optional now: `make` opens no window, progress lives in `outputs/<slug>/progress.json` (agents read it with `video_status` / `video_job`; `make --window` opens the window) |
| `npm run verify -- <slug>` | plain-text checks: resolution, duration, audio, loudness, captions, clips |
| `npm run preview -- <slug>` | one still per scene + contact sheet (for models that can see) |
| `npm run frame -- <slug> <scene-id> [sec]` | one PNG of a scene at a given second (models with vision) |
| `npm run swap -- <slug> <scene-id> [--query "words"]` | replaces a Pexels clip and re-renders (voice reused) |
| `npm run studio` | opens the Remotion studio on the last build |

`make` flags: `--force-tts` (re-record all lines), `--no-render`, `--out file.mp4`, `--foreground` (wait in the terminal). Progress log: `outputs/<slug>/make.log`.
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
tools/tts/       kokoro/ (English voices in Node) + snipsound/ (browser driver, other languages)
```

## Licenses

Pexels footage: [Pexels License](https://www.pexels.com/license/), credited in `CREDITS.md`.
Remotion has its own [license terms](https://www.remotion.dev/license) for companies.
