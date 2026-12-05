# AGENTS.md — how to make a video here

You make narrated videos: **snipsound voiceover + Pexels videos + CSS design screens + captions**.
Everything is already set up by `npm install`. Follow these steps exactly. Do not improvise.

## Never do these

- Never read `my-video/`, `tools/`, `node_modules/`, `archive/`, `outputs/` or any spec except the one `npm run new` just made. You don't need them, and they will confuse you.
- Something seems missing or broken? Run `npm run doctor` and do what it says. Never guess, never reinstall.
- Don't think for long. Run the next step below.
- Never install anything (no winget, choco, pip, Python, ffmpeg, global npm packages). The only setup is `npm install`.
- Never use other video tools or skills (hyperframes, media-use, HeyGen, Remotion skills). Only the commands below.
- Never edit files in `my-video/` or `tools/`. You only write `specs/<slug>.json`.
- Never use photos, other TTS, or music. Never turn captions off.
- Never chain commands with `&&` (PowerShell). Run one command at a time, from the repo root.

## Steps

0. **Facts first, only if needed.** If the video needs facts you aren't sure of (recent events, dates, numbers,
   names, "latest", "2026", prices, releases) and the user didn't give them, use your web search tool once or twice
   before writing. Use only what you found; never invent numbers. Skip this when the user gave the facts or the topic
   is timeless (e.g. "why the sea is salty"). No web search tool? Write only what you are sure of.
1. Create the spec (pick `9:16` or `16:9`, and the length in seconds; 12 minutes = `--seconds 720`).
   This is always the first command. It also moves old specs/videos out of the way.
   ```
   npm run new -- "dogs" --aspect 9:16 --seconds 45
   ```
2. Open `specs/<slug>.json` and replace **every** value that starts with `WRITE`:
   - `say`: ONE spoken sentence, under 28 words. Every scene has one.
   - `query` (stock scenes): 2-4 plain words for a Pexels video, e.g. `"dog running beach"`.
   - `headline` (text / end), `value` + `label` (metric): short on-screen text.
   - Keep the scene types and their order. They set the rhythm.
   - Long video (more than 30 scenes)? Fill 20 scenes, run step 3, fix, then the next 20. Never rewrite the whole file at once.
3. Check it:
   ```
   npm run check -- specs/<slug>.json
   ```
   If it prints `SPEC ERRORS`, fix each numbered line in the file and run check again. Repeat until `SPEC OK`.
4. Make the video (takes a few minutes; it prints `PROGRESS 45% | about 2 min left | voice 12/27` lines):
   ```
   npm run make -- specs/<slug>.json
   ```
   It ends with `DONE:` + `VIDEO LINK: [Open the video](file:///...)`, or `FAILED: <what to do>`.
   If FAILED, do what it says, then run the same command again. Finished work is reused.
   **While it runs, do NOT monitor it.** If your tool moves it to the background, tell the user once:
   "Rendering in the background, about N minutes. I'll send the link when it's done." Then stop and wait.
   Never check progress on your own: no `npm run status` loops, no reading log/output files, no `Get-Content -Wait`.
   When you are notified that it finished, paste the `VIDEO LINK:` line (step 6).
5. Only if you can see images: `npm run preview -- <slug>` and look at the contact sheet it prints.
   If a Pexels shot doesn't match its sentence: `npm run swap -- <slug> <scene-id>` (or add `--query "new words"`).
   No vision? Skip this step.
6. **Always finish by pasting the `VIDEO LINK:` line to the user exactly as printed** (it is a clickable link),
   plus the length and size. Never make the user ask for the link. Lost it? `npm run verify -- <slug>` prints it again.

## When the user asks "how long?", "progress?", "status?", "sup?"

Only when the user asks: run `npm run status` ONCE and tell them its line in plain words,
e.g. "45% done, about 2 min left (recording voice 12/27)". Then stop again. Never repeat it on your own.
Don't guess. If it says DONE, paste the `VIDEO LINK:` line. If it says stuck or FAILED, do what it says.

## Scene types

| type | shows | needs |
|---|---|---|
| `stock` | full-screen Pexels video | `say`, `query` (optional `kicker`, `headline`) |
| `photo` | a REAL photo of a specific person, event, place, game or object | `say`, `photo`: what it shows, with names/years, e.g. `"Omaha beach landing 1944"` |
| `text` | CSS design screen with a big statement | `say`, `headline` (optional `kicker`, `sub`) |
| `metric` | CSS design screen with a counting number | `say`, `value`, `label` |
| `panel` | CSS card with rows | `say`, `panelTitle`, `rows: [{"label","value"}]` |
| `split` | CSS before / after columns | `say`, `left` + `right`: `{"title","items":[...]}` |
| `end` | CSS closing card | `say`, `headline` |

Rules the checker enforces: max 4 footage scenes (`stock`/`photo`) in a row, then a CSS screen (`text`/`metric`/`panel`/`split`).

**stock or photo?** Generic visuals (ocean, city, people working) → `stock`. Specific real things Pexels can't have
(WW2, a famous person, a named game like GTA 6, a historic place) → change that scene's type to `photo`.
If a `stock` query finds no Pexels video, `make` uses a real photo automatically. Want to see what photos exist first?
`npm run images -- "Omaha beach landing 1944"` prints a text list (size, licence, description) - no vision needed.

## Making it look good (optional — defaults already vary)

- Colour (top level), pick ONE that fits the topic:
  - `"look"`: `midnight`, `ember`, `forest`, `royal`, `sunset`, `gold`, `ocean`, `mono`, `crimson`, `rust`, `teal`, `olive`, `sand`, `slate`, `mint`, `plum`
    (e.g. `olive` or `sand` for war/history, `crimson` for danger, `teal` for health, `mono` for serious).
  - or `"accent": "#D9772B"`: any colour you like. The engine builds the whole palette from it and tones down neon.
- CSS screens rotate their designs automatically. To choose one yourself, add to that scene:
  - `"style"`: `grid`, `rings`, `stripes`, `dots`, `blocks`, `orbit`, `ghost` (giant outline word)
  - `"motion"` (headline animation): `rise`, `slide`, `type` (typewriter), `pop`
- Highlight a key word of a `headline` in the accent colour with stars: `"headline": "Sleep is *medicine*"`.

## Something broken?

Run `npm run doctor`. Every FAIL line says the fix (usually `npm install`).
