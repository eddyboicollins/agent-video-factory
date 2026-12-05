# AGENTS.md — how to make a video here

You make narrated videos: **snipsound voiceover + Pexels videos + CSS design screens + captions**.
Everything is already set up by `npm install`. Follow these steps exactly. Do not improvise.

## Never do these

- Never install anything (no winget, choco, pip, Python, ffmpeg, global npm packages). The only setup is `npm install`.
- Never use other video tools or skills (hyperframes, media-use, HeyGen, Remotion skills). Only the commands below.
- Never edit files in `my-video/` or `tools/`. You only write `specs/<slug>.json`.
- Never use photos, other TTS, or music. Never turn captions off.
- Never chain commands with `&&` (PowerShell). Run one command at a time, from the repo root.

## Steps

1. Create the spec (pick `9:16` or `16:9`, and the length in seconds):
   ```
   npm run new -- "dogs" --aspect 9:16 --seconds 45
   ```
2. Open `specs/<slug>.json` and replace **every** value that starts with `WRITE`:
   - `say`: ONE spoken sentence, under 28 words. Every scene has one.
   - `query` (stock scenes): 2-4 plain words for a Pexels video, e.g. `"dog running beach"`.
   - `headline` (text / end), `value` + `label` (metric): short on-screen text.
   - Keep the scene types and their order. They set the rhythm.
3. Check it:
   ```
   npm run check -- specs/<slug>.json
   ```
   If it prints `SPEC ERRORS`, fix each numbered line in the file and run check again. Repeat until `SPEC OK`.
4. Make the video (takes a few minutes; progress prints as `[n/8]`):
   ```
   npm run make -- specs/<slug>.json
   ```
   It ends with `DONE: <path to mp4>` or `FAILED: <what to do>`. If FAILED, do what it says, then run the same command again. Finished work is reused.
5. Only if you can see images: `npm run preview -- <slug>` and look at the contact sheet it prints.
   If a Pexels shot doesn't match its sentence: `npm run swap -- <slug> <scene-id>` (or add `--query "new words"`).
   No vision? Skip this step.
6. Report the `DONE:` path to the user. `npm run verify -- <slug>` re-checks a finished video anytime.

## Scene types

| type | shows | needs |
|---|---|---|
| `stock` | full-screen Pexels video | `say`, `query` (optional `kicker`, `headline`) |
| `text` | CSS design screen with a big statement | `say`, `headline` (optional `kicker`, `sub`) |
| `metric` | CSS design screen with a counting number | `say`, `value`, `label` |
| `panel` | CSS card with rows | `say`, `panelTitle`, `rows: [{"label","value"}]` |
| `split` | CSS before / after columns | `say`, `left` + `right`: `{"title","items":[...]}` |
| `end` | CSS closing card | `say`, `headline` |

Rules the checker enforces: max 4 `stock` scenes in a row, then a CSS screen (`text`/`metric`/`panel`/`split`).

## Something broken?

Run `npm run doctor`. Every FAIL line says the fix (usually `npm install`).
