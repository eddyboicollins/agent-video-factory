---
description: "Make any short-form or long-form social video from a JSON spec, 9:16 or 16:9, using this workspace's Pexels B-roll, local TTS, word-synced captions and Remotion engine. Use when asked to plan, script, edit, produce or render a video, reel, short, explainer, story, list, documentary beat or social clip about any topic."
name: video-editing
---

# Video editing

## Read first

`AGENTS.md` is one page and is the whole system. Read `specs\README.md` only
when you need a field that is not in the example. `TOOLS.md` has exact commands.
Do not read old project docs; they are gone.

## Brief gate

Do not guess and do not start writing a spec until the brief is clear.

1. **Aspect.** If the prompt does not say, ask:
   “9:16 vertical (Reels / TikTok / Shorts) or 16:9 horizontal (YouTube / web)?”
   Wait for the answer. Do not default silently.
2. **Weak prompt.** If it lacks an angle, audience, length, tone, or a must-use
   fact, offer three concrete directions. Each one gets a working title, a
   one-line treatment, and a suggested length. Ask which to make. Example:
   “A) Why the sea is salty — 30 s explainer; B) The deepest place on Earth —
   45 s visual journey; C) How waves are made — 25 s motion breakdown.”
3. **Length.** If missing, propose a range (20–40 s, 60 s, 3 min) and ask.
4. **Confirm** topic, aspect, length, audience, language, and any real
   asset/logo. If it is not an ad, there is no CTA and no logo.

## Workflow

1. **Write the spec.** Copy `specs\example-9x16.json` (or `example-16x9.json`)
   to `specs\<slug>.json` and edit it.
   - One sentence per scene. Split at sentence boundaries.
   - Every sentence gets a new visual: B-roll, text over B-roll, UI, number.
   - `say` is what the voice speaks; `caption` is what the viewer reads.
   - Captions are always on and word-synced; never retype the whole line as a
     headline.
2. **Run it.** `node make.mjs specs\<slug>.json`.
3. **Check the voice.** Read the TTS/caption output. If a name is mangled, fix
   the `say` spelling and rerun with `--force-tts`.
4. **Check the render.** `ffprobe` dimensions/duration/audio, then watch the
   MP4. Fix and re-render if the cut, captions, visual rhythm or safe zone is
   off.
5. **Report.** Output path, duration, resolution, voice, scene count, Pexels
   ids, and which checks passed.

## Guardrails

- One sentence = one scene. The pipeline rejects multi-sentence scenes.
- No single Pexels clip parked across a long stretch; the visual changes with
  the sentence.
- Captions stay on for every scene, including silent scenes (give them
  `caption`).
- Do not invent metrics, testimonials, logos, URLs, prices or features.
- No promo assumption: no CTA, logo, price or urgency unless the brief is an ad.
- No emoji, gradient text, glows, blobs, or a card for every line.
- Stock must be full-bleed, native orientation, muted, and credited.
- 9:16 readable text stays inside y 240–1500; 16:9 inside the central 80%.
- Never hand-time a spoken scene. Write the line; the pipeline measures it.

## If the spec cannot express the shot

Add a scene type only as a last resort:

1. Add the type to `my-video\src\engine\types.ts`.
2. Add a branch in `my-video\src\engine\SceneView.tsx`.
3. Use `spec.theme` tokens and the existing `CaptionTrack`.
4. Do not rebuild the pipeline, the TTS, or the Pexels scraper.

## Deliverable

One self-contained folder: `outputs\<slug>\` with `script.txt`, `audio\`,
`video\`, and `assets\` + `CREDITS.md`.
