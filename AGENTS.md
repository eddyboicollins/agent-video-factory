# AGENTS.md — how to make a video here

You make narrated videos: **local voiceover (Kokoro / snipsound) + real footage (Pexels videos, real photos) + designed screens + captions**.
Everything is already set up by `npm install`.

**How this works:** you are the director. Every command prints plain text: search results with titles, tags,
sizes, lengths and licences. You read them, think, and decide. Any model can make a good video from the text alone.
If you CAN see images (the vision test proves it), you can also look at every scene before it is rendered - the user decides.
Nothing is rendered until you have checked every scene's media (`npm run assets`).

**Do you have tools named `video_...`?** (opencode in this repo gives them to you.) Then use them instead of shell
commands and instead of editing the JSON file - same steps, safer:

| step | tool |
|---|---|
| 0a. vision test | `video_vision_test` - FIRST call of every new video: read the code in its tiny picture (or "none") |
| 0b. ask the user | your question tool (clickable options) - ALWAYS, before step 1 (see Steps 0). Passed the vision test? Also ask: look at every scene before rendering, or blind? |
| 1. create the spec | `video_new_video` (topic, platform, length, **subject** if it's about a named thing, **asked** = the user's picks, **vision** = the code you read, **review** = visual/blind if you can see) |
| 2. write every scene | `video_update_scene` (one scene per call: `set` the fields), `video_list_scenes` to see them all, `video_add_scene` / `video_remove_scene` |
| look & design | `video_update_video` (look, accent, design, title) |
| 3. pick media yourself | `video_search_videos` (then set `stockId`), `video_search_photos` (then set `type: photo` + `photoUrl` = the CODE it prints, e.g. `PW4ZN`; it is checked at once) |
| real footage from the web | `video_search_web_videos` (YouTube, TikTok, X, Facebook, Instagram -> CODE like `V7K2Q`) -> `video_transcribe` (what is said, with times; `find` jumps to words) -> `video_cut_clip` (from-to, optional crop `area` -> CODE like `C7K2Q`) -> `video_update_scene` with `{"clip": "C7K2Q"}` |
| watch a video (visual review only) | `video_watch` - any video as pictures: a web video (whole, or from/to), a cut clip, a Pexels id, or a scene - one frame per shot with its time. Find the right moment before cutting; check each pick shows what its sentence says |
| AI image (only for things that don't exist for real) | `video_ai_image` (prompt -> CODE like `A7K2Q`, ~15-45 s) -> `video_update_scene` with `{"ai": "A7K2Q"}` |
| 4. check | `video_check` until SPEC OK |
| 5. media check | `video_find_media` (runs until all scenes are done; then handle CHECK lines) |
| 5b. look before render (required when the user chose "visual") | `video_preview_scenes` - every scene as a picture (real footage + design + captions, no voice); fix what looks wrong, preview those scenes again. `video_make_video` refuses scenes nobody looked at since they changed |
| 6. render | `video_make_video` -> tell the user its line and STOP |
| user wants it redone while rendering | make the changes, then `video_make_video` with `restart: true` (stops the old render, starts the new one) · just stop it: `video_stop_render` |
| long tools run as background jobs | a tool that takes more than ~20 s answers `JOB J3 STARTED` and keeps running: keep talking to the user, then `video_job` (job id) for the result - never guess it. `video_jobs` lists them, `video_cancel_job` stops one. Its spec is locked while `video_find_media` runs |
| when asked | `video_status` (progress or VIDEO LINK) · `video_brand_kit` (product videos) · `video_look_at_scene` (only if you can see images) |

Without those tools, use the `npm run` commands below.

## How to work

You are smart - use your judgment and every tool you have (web search, fetching pages, the shell, reading files).
The steps below are a good default path, not a cage. What matters is what the user asked for.

- **The user comes first.** If the user says *wait*, *stop*, *hold on*, *no*, or asks something: stop, answer them, and wait until they say go on.
- **The user's own material comes first.** They gave you a video link? The footage comes from THAT video: transcribe it,
  cut its moments with `video_cut_clip` / `npm run cut`, and put them in the scenes as `"clip"` - replace the template's
  Pexels scenes with those clips. They gave you files, a design `.md`, brand docs, facts? Read them and follow them exactly.
  The template from `npm run new` and the checks are defaults; bend them to what the user wants.
- Need to know something (the time, a fact, what a page says)? Find out with your tools instead of guessing.
- Start a video with `npm run new` / `video_new_video` (it sets the length and rhythm), then change the spec with the tools.
- Something broken? `npm run doctor` says what to fix.

What keeps the engine working (please keep these):
- Don't edit `my-video/`, `tools/` or `cli/` - that's the engine. Your files are `specs/<slug>.json` and `specs/scenes/*.html`.
- Keep the built-in voice (Kokoro / snipsound) and the captions. Make videos with this repo's tools, not other video tools.
- After `make`, the render runs in the background: tell the user and stop - don't poll it. The user gets a window and a notification.
- Ask before installing software or deleting things.

## Steps

0. **Vision test first** - `npm run vision-test` (or the `video_vision_test` tool). It tests **YOU, the agent**, not the user:
   it writes a tiny picture with a 4-character code and prints its path. Open that picture with **your own file-reading tool**
   and read the code. **Never ask the user whether they (or you) can see images** - the picture answers that.
   Pass what you read to `npm run new` as `--vision K3XA` (tool: `vision`); no picture reached you or you can't read it ->
   `--vision none` (fine: the video is made from text alone, nothing slows down). `npm run new` refuses to start without it.
   If you CAN see, add one question to your round: *"Should I look at every scene as a picture before rendering? Slower and more
   tokens, but catches wrong footage and bad text."* -> pass the user's pick as `--review visual` or `--review blind` (tool: `review`).
   **ALWAYS ask the user first - every new video, no exceptions.** Use your question tool (the one that shows
   clickable options; in opencode it is `question`). One round, 2-4 short questions, each with 2-4 options and your
   recommended pick first. Ask what changes the video: the angle/hook (2-3 concrete angles for THIS topic), length and
   platform, footage (clips from their link / Pexels / real photos / design screens), tone (serious, hype, funny,
   documentary), voice language if unclear. `video_new_video` refuses to start without the answers (`asked`).
   **When to ask - you decide:**
   - Unclear name ("rob rob" -> ROB RUN? Robbery Bob?) -> ask right away, before anything else.
   - News, a person, a game, a product, "latest"... -> web search FIRST, then ask with options built from what you
     found (real angles, real events). Use only what you found; never invent numbers.
   - The user gave a link or files -> look at them first (transcribe the video, read the file), then ask.
   - The request already says everything -> still ask once: show your plan as options ("Go with this plan" / "Change angle" / "Change length").
1. Create the spec. Say where it goes and how long, the way the user said it:
   ```
   npm run new -- "dogs" --for youtube --seconds 3-4m --vision none --asked "angle: funny | length: 3 min | tone: playful"
   npm run new -- "best GTA 6 secrets" --subject "GTA 6" --for youtube --seconds 3-4m --facts "what your web search found: dates, numbers, names, sources" --vision K3XA --review visual --asked "the user's picks"
   ```
   - `--for`: `youtube` (16:9), or `shorts` / `tiktok` / `reels` / `instagram` (9:16). Not said? Ask, or use 16:9 for YouTube-style videos.
   - `--seconds`: `45`, `90`, `1:30`, `180-240` or `3-4m` (a range uses the middle). Not said? 60 for vertical, 180 for YouTube.
   - `--facts "..."`: what your web search found (dates, numbers, names, where from). **Required** for news, recent events, people,
     products and games - `check` blocks those videos without it. Write the sentences from these facts only.
   - Voice (`"voice"` in the spec): English `af_heart` (default, or any af_/am_/bf_/bm_ Kokoro voice) and French `ff_siwis` run fully offline. Other languages need the internet (snipsound in a browser).
   - `--vision` (required) and `--review`: from step 0. `--asked`: the questions you asked and the user's picks (saved in the spec as its brief).
   - `--subject "GTA 6"`: **always when the video is about one named thing** - a game, person, product, brand, film, city, event.
     Viewers must SEE it: half the footage becomes real `photo` scenes of it, photo searches include it automatically,
     and `check` fails if fewer than 30% of the footage scenes show it (it names the scenes to change).
     Pexels stand-ins ("radio tower sunset" for a game's radio tower) are fine in between, never for the whole video.
   It writes the right number of scenes for that length. Keep them: `check` fails if the video gets too short.
2. **Write.** Open `specs/<slug>.json` and replace **every** value that starts with `WRITE`:
   - `say`: ONE spoken sentence, under 28 words. Every scene has one. Together they tell one story: hook, then why, then payoff.
   - On-screen text (`headline`, `value`, `label`, `words`, `rows`, `bars`...): short, real, from your facts.
   - Long video (more than 30 scenes)? Fill 20 scenes, run `check`, then the next 20. Never rewrite the whole file at once.
3. **Decide the source of every footage scene** (`stock` in the template). For each one ask: what must the viewer SEE?
   - Something generic (ocean, city, typing, crowd, money)? -> Pexels video. Search and pick:
     ```
     npm run pexels -- "crowd cheering stadium" --aspect 9:16
     ```
     It lists 20 real videos: `id`, length, size, title, tags. Pick one whose title/tags match the sentence and that is
     at least as long as the sentence (~4-6 s). Put `"stockId": <id>` in the scene (keep `"query"`).
   - A specific real thing (a person, a named game or product, a place, an event, history)? Pexels won't have it.
     Change the scene to `"type": "photo"` and search real photos:
     ```
     npm run images -- "Eiffel Tower night" --aspect 9:16
     ```
     It lists photos from Wikimedia, Openverse, Internet Archive and web image search: size, licence, title,
     description and a short CODE (like `PW4ZN`). Pick one that names exactly your subject, is big (1000px+) and not a map/logo.
     Put `"photoUrl": "PW4ZN"` (its code - never copy a URL by hand) in the scene (keep `"photo"`: what it shows).
   - A real moment on video (news, a person speaking, a launch, an event, a game trailer)? Cut it from the web:
     ```
     npm run webvideos -- "starship booster catch" --site youtube     (or tiktok, x, facebook, instagram)
     npm run transcribe -- V7K2Q --find "catch"                       (what is said, with times)
     npm run cut -- V7K2Q --from 1:05 --to 1:11 --aspect 9:16 --area center
     ```
     Each video and clip gets a CODE - use codes, never copy links. Put `"clip": "C7K2Q"` on a `stock` scene.
     The clip is silent (your voice plays over it); cut about as long as the sentence (3-8 s, max 60).
     `--area`: `full` (whole picture), `center`/`left`/`right`/`top`/`bottom` (crop to the video's shape there),
     or `x,y,w,h` fractions 0-1 (e.g. `0.5,0,0.5,1` = right half). Found a link with web search? Pass the link instead of a code.
   - Something that doesn't exist for real (a concept, a metaphor, "imagine if...", a mood)? Make an AI image:
     `npm run ai-image -- "a lone survivor on an empty misty street at dusk, cinematic" --aspect 9:16` -> put `"ai": "<CODE>"`
     on a `stock` or `photo` scene (or write the prompt itself in `"ai"`; assets/make create it). Never for real people,
     places, products or events - use real photos or web clips for those. Credits mark it as AI-generated.
   - A product or website? `npm run brand -- https://site.com` gives real screenshots + colours (see "Promoting a product").
   - Nothing fits? Make it a design screen instead (`text`, `metric`, `block`, `html`).
   Not sure? Just write a good `query` / `photo` and let step 5 pick for you - then judge its report.
4. **Check the writing:**
   ```
   npm run check -- specs/<slug>.json
   ```
   If it prints `SPEC ERRORS`, fix each numbered line and run check again. Repeat until `SPEC OK`.
   Every error names the scene id (e.g. `51-stock`) and the exact fix. Search the file for that id, change it, done.
   Lost track of the scenes? `npm run scenes -- specs/<slug>.json` prints one line per scene (position, id, type, sentence, media).
5. **Check the media** (required - `make` refuses to start without it):
   ```
   npm run assets -- specs/<slug>.json
   ```
   It finds/downloads the media for every footage scene and prints, per scene: your sentence, what it got
   (title, tags, length, size, source, licence), how many of your words match, and other options.
   It writes each pick into your spec (`stockId` / `photoUrl`). **Read every scene.** For each `CHECK` line decide:
   swap to an "other clips" id, search yourself (step 3), change the words, or turn it into a design screen.
   Each run handles up to 12 scenes and takes about a minute; it saves every pick as it goes.
   It ends with `ASSETS NOT DONE ... run the same command again` -> run it again (fix CHECKs from this batch first if you want).
   It ends with `ASSETS DONE` -> go to step 6. A `CHECK` you judged fine can stay.
   To search one scene again: change its words and delete its `stockId`/`photoUrl`, then run assets.
5b. **Look before you render - required when the user chose `visual`.** `npm run preview-scenes -- specs/<slug>.json` (tool: `video_preview_scenes`)
   renders every scene as a still picture with its real media, design and captions, and contact sheets of 12 scenes;
   with a visual review it also returns FOOTAGE sheets: each scene's video frame by frame (one row per scene) while it plays
   (timing estimated, no voice, nothing final). Check each: right footage for the sentence? text readable, not cut off,
   not covered by captions? Fix, then preview just those scenes again (`--scenes 3,7`). Tell the user the SHEET links so
   they can look too. Open each SHEET / FOOTAGE picture with your file-reading tool to look at it. `npm run make` (and `video_make_video`)
   refuses to start while a scene hasn't been looked at since it changed, and names the scenes to preview. Blind? Skip this step.
6. **Make the video:**
   ```
   npm run make -- specs/<slug>.json
   ```
   It **starts the render in the background and returns in a few seconds** with `RENDERING STARTED ... about N min`.
   (`FAILED: ...` instead? Do what it says, run the same command again.)
   Then **your turn is over**: tell the user the line it gives you and STOP.
   Do NOT run anything else: no status checks, no reading files in `outputs/`, no sleeping, no waiting loops.
   The user sees a "Video render" window with the current step and time left, and gets a desktop
   notification when the video is ready (clicking it opens the video). That window is for the user, not you.
   **The user wants changes while it renders ("cancel and redo")?** Make the changes, then
   `npm run make -- specs/<slug>.json --restart`: it stops the running render and starts a new one.
   Only stop it (no new render): `npm run stop`.
7. Only if you can see images, and only after the user says the video is done: `npm run preview -- <slug>`.
8. When the user asks for the video: run `npm run status` once and paste its `VIDEO LINK:` line exactly as printed.
9. The user wants a thumbnail (and/or a title + description)? Read `skills/thumbnail-skill.md` first and follow it.

## When the user asks "how long?", "progress?", "status?", "sup?"

Only when the user asks: run `npm run status` ONCE and tell them its line in plain words,
e.g. "45% done, about 2 min left (recording voice 12/27)". Then stop again. Never repeat it on your own
(asking again within a minute just makes it wait).
Don't guess. If it says DONE, paste the `VIDEO LINK:` line. If it says stuck or FAILED, do what it says.

## Scene types

| type | shows | needs |
|---|---|---|
| `stock` | full-screen Pexels video | `say`, `query` + `stockId` (from `npm run pexels` / `assets`), optional `kicker`, `headline` |
| `photo` | a REAL photo of a specific person, event, place, game or object | `say`, `photo` (what it shows, with names/years) + `photoUrl` (from `npm run images` / `assets`) |
| `text` | design screen with a big statement | `say`, `headline` (optional `kicker`, `sub`) |
| `metric` | design screen with a counting number | `say`, `value`, `label` |
| `panel` | card with rows | `say`, `panelTitle`, `rows: [{"label","value"}]` |
| `split` | before / after columns | `say`, `left` + `right`: `{"title","items":[...]}` |
| `end` | closing card (shows the brand logo if the spec has a `brand`) | `say`, `headline` |
| `block` | ready-made animated layout, you only fill data (see below) - works for ANY topic | `say`, `block`, + that block's fields |
| `html` | YOUR own design: HTML + CSS animations (only if you can write good CSS) | `say`, `html` + `css`, or `"file": "specs/scenes/<id>.html"` |

The mix is yours: all photos, all web clips, all design screens, no Pexels at all - whatever fits the video.
The checker only suggests breaking up long runs of footage with a design screen; it never forces it.
`html` and `block` scenes can show footage too: add `"stockId"`/`"query"` (video behind it) or `"photoUrl"`/`"photo"` (`{{media}}` in html, the screen in `phone`/`browser` blocks).

## Design the video (make every video its own)

Each video gets an identity. `npm run new` picks a starting point from the topic - change it to fit the mood:

```json
"look": "crimson",
"design": { "font": "Bebas Neue", "captions": "bold", "grade": "punchy", "texture": "grain", "transition": "zoom" }
```

- `look`: `midnight`, `ember`, `forest`, `royal`, `sunset`, `gold`, `ocean`, `mono`, `crimson`, `rust`, `teal`, `olive`, `sand`, `slate`, `mint`, `plum` - or `"accent": "#D9772B"` (any colour; the palette is built from it, neon is toned down).
- `font` (any Google Fonts name; tested): `Inter`, `Space Grotesk`, `Bebas Neue`, `Anton`, `Archivo Black`, `Oswald`, `Sora`, `Manrope`, `Syne`, `Unbounded`, `Outfit`, `Rubik`, `Barlow Condensed`, `Playfair Display`, `DM Serif Display`, `Fraunces`, `Libre Baskerville`, `Cormorant Garamond`, `IBM Plex Sans`, `JetBrains Mono`, `Montserrat`, `Poppins`, `Raleway`, `Lexend`, `Instrument Serif`.
- `captions`: `box` (calm), `bold` (big uppercase, hype), `karaoke` (words light up), `pill` (active word on a colour pill), `minimal` (small, documentary), `outline` (meme / gaming).
- `grade` (colour of the footage): `none`, `warm`, `cool`, `mono`, `punchy`, `faded`, `film`, `noir`.
- `texture` (over everything): `none`, `grain`, `vignette`, `scanlines`.
- `transition` (how each scene enters): `cut`, `fade`, `zoom`, `slide`, `blur`.

Match them to the story, e.g. history -> `Libre Baskerville` + `film` + `grain` + `minimal`; gaming hype -> `Anton` + `punchy` +
`outline` + `zoom`; finance -> `IBM Plex Sans` + `cool` + `box` + `slide`; true crime -> `Oswald` + `noir` + `vignette` + `fade`.

Per design screen you can also choose:
- `"style"` (backdrop): `grid`, `rings`, `stripes`, `dots`, `blocks`, `orbit`, `ghost` (giant outline word), `spotlight` (moving glow), `waves` (flowing lines), `frame` (accent border draws in), `slash` (diagonal colour sweep)
- `"motion"` (headline animation): `rise`, `slide`, `type` (typewriter), `pop`
- a key word of a `headline` in the accent colour with stars: `"headline": "Sleep is *medicine*"`.
- Vary them: don't use the same block or style twice in a row. Blocks are not only for products - `chart` for any numbers,
  `kinetic` for punchlines, `toast` for "notifications"/quotes, `testimonial` for a famous quote, `search` for "people googled...",
  `list` for a top-3 / steps / reasons, `timeline` for dates in order, `stats` for 2-4 big numbers side by side.

## Promoting a product / SaaS (blocks, html, brand)

1. Get the real brand first: `npm run brand -- https://their-site.com` → then put `"brand": "<name>"` at the top of the spec.
   It prints the files it saved (logo, `brand/<name>/desktop.png`, `mobile.png`, `tall.png`) and the colours/fonts.
2. Use **blocks** (safe, any model). `"block"` + fields:
   - `browser`: `"image": "brand/<name>/desktop.png"`, `"url"`, optional `"clicks": [{"x":0.3,"y":0.6,"at":1.2}]` (x/y 0-1, at = seconds)
   - `phone`: `"image": "brand/<name>/mobile.png"` (or `"query"` for a Pexels video inside the phone)
   - `features`: `"items": [{"title","text"}]` (2-4) · `pricing`: `"plans": [{"name","price","period","features":[],"highlight":true}]`
   - `toast`: `"items": [{"title","text"}]` · `search`: `"text"`, `"results": []` · `chart`: `"bars": [{"label","value"}]`, `"unit"`
   - `testimonial`: `"quote"`, `"author"`, `"role"` · `kinetic`: `"words": ["Ship", "*faster*"]`
   - `list`: `"items": [{"title","text"}]` (numbered 01-05) · `timeline`: `"items": [{"title": "1943", "text": "First Oscar"}]` · `stats`: `"items": [{"title": "87%", "text": "label"}]` (2-4, numbers count up)
   - all blocks also take `"headline"` and `"kicker"`.
3. Only if you write good CSS: **html** scenes. Rules:
   - Animate with CSS `@keyframes` (they are synced to the video automatically). No `transition`, no `<script>`.
   - Optional GSAP: `"timeline": "tl.from(q('.card'), {y: 80, opacity: 0, duration: 0.6});"` (`tl`, `q(selector)`, `gsap`, `root` are given).
   - Colours/fonts: `var(--accent)`, `var(--fg)`, `var(--bg)`, `var(--muted)`, `var(--surface)`, `var(--font)`; `var(--p)` = scene progress 0-1.
   - Images: `{{logo}}`, `{{asset:brand/<name>/desktop.png}}`, `{{media}}` (the scene's `"photo"`). Add `"query"` to put a Pexels video behind it.
   - Keep text in the top 2/3 of the frame (captions sit lower). `npm run check` renders each html scene and lists
     problems as text (off-screen, cut off, empty, under captions). Fix every `LAYOUT ERRORS` line and check again.
   - Can see images? `npm run frame -- <slug> <scene-id> 1.5` saves one PNG of that scene at 1.5 s (after a make).

## Something broken?

Run `npm run doctor`. Every FAIL line says the fix (usually `npm install`).
