# AGENTS.md — how to make a video here

You make narrated videos: **local voiceover (Kokoro / snipsound) + real footage (Pexels videos, real photos) + designed screens + captions**.
Everything is already set up by `npm install`.

**How this works:** you are the director. Every command prints plain text: search results with titles, tags,
sizes, lengths and licences. You read them, think, and decide. Any model can make a good video from the text alone.
If you CAN see images (the vision test proves it), you can also look at every scene before it is rendered - the user decides.
Nothing is rendered until you have checked every scene's media (`npm run assets`).

**NOTHING GOES BLIND - the user approves everything.** Every video has five gates and you stop at each one:
**source mix -> script -> voice -> every scene -> render**. Show the real thing (the script text, the pictures in the
chat and opened in the app, the voice file), ask, and wait for an explicit yes. Never approve on the user's behalf, never pick media silently,
never skip a gate. If you change anything after an approval, that approval is void: show the new version and ask again.
`npm run make` refuses until the script, the voice and every scene are approved.

**Do you have tools named `video_...`?** (opencode in this repo gives them to you.) Then use them instead of shell
commands and instead of editing the JSON file - same steps, safer:

| step | tool |
|---|---|
| 0a. vision test | `video_vision_test` - FIRST call of every new video: read the code in its tiny picture (or "none") |
| 0b. ask the user | your question tool (clickable options) - ALWAYS, before step 1 (see Steps 0). One round: angle/hook, length+platform, **source mix**, tone. Passed the vision test? Also ask: look at every scene before rendering, or blind? |
| 1. create the spec | `video_new_video` (topic, platform, length, **subject** if it's about a named thing, **asked** = the user's picks, **vision** = the code you read, **review** = visual/blind if you can see) |
| 2. write every scene | `video_update_scene` (one scene per call: `set` the fields), `video_list_scenes` to see them all, `video_add_scene` / `video_remove_scene` |
| look & design | `video_update_video` (look, accent, design, title) |
| 3. check | `video_check` until SPEC OK |
| 4. script gate | `video_script` -> paste the whole script in chat -> ask approve or change -> `video_approve` (`script: true`) ONLY after the user's explicit yes |
| 5. voice gate | `video_voice` -> open the `VOICE PREVIEW` file for the user and give its link (see "Show the user the real thing") -> ask -> `video_approve` (`voice: true`) ONLY after their explicit yes |
| 6. pick media yourself | `video_search_videos` (then set `stockId`), `video_search_photos` (then set `type: photo` + `photoUrl` = the CODE it prints, e.g. `PW4ZN`; it is checked at once) |
| real footage from the web | `video_search_web_videos` (YouTube, TikTok, X, Facebook, Instagram -> CODE like `V7K2Q`) -> `video_transcribe` (what is said, with times; `find` jumps to words) -> `video_cut_clip` (from-to, optional crop `area` -> CODE like `C7K2Q`) -> `video_update_scene` with `{"clip": "C7K2Q"}` |
| watch a video (visual review only) | `video_watch` - any video as pictures: a web video (whole, or from/to), a cut clip, a Pexels id, or a scene - one frame per shot with its time. Find the right moment before cutting; check each pick shows what its sentence says |
| AI image (only for things that don't exist for real) | `video_ai_image` (prompt -> CODE like `A7K2Q`, ~15-45 s) -> `video_update_scene` with `{"ai": "A7K2Q"}` |
| 7. media check | `video_find_media` (runs until all scenes are done; then handle CHECK lines) |
| 8. scene approval | `video_preview_scenes` -> open every SHEET in the app and keep the pictures in the chat (see "Show the user the real thing") -> ask scene by scene -> `video_approve` (`scenes: "3,7"`, or `all_scenes: true` only if they said all). `video_make_video` refuses scenes nobody previewed since they changed |
| 9. render | `video_make_video` (refuses until script + voice + every scene are approved) -> it starts as a background job (`JOB Jn`): tell the user the rough time, keep working, then `video_job` gives the % and the VIDEO LINK. No terminal window |
| user wants it redone while rendering | make the changes, then `video_make_video` with `restart: true` (stops the old render, starts the new one) · just stop it: `video_stop_render` |
| long tools run as background jobs | every slow tool (find media, preview, check, voice, cut, transcribe, watch, AI image, brand, and the render) can run in the background: add `background: true` to start it at once, or it turns into a job by itself after ~20 s. Keep talking or take a break, then `video_job` (job id) for its progress and result - never guess it. `video_jobs` lists them, `video_cancel_job` stops one. Its spec is locked while `video_find_media` runs |
| when asked | `video_status` (progress or VIDEO LINK) · `video_brand_kit` (product videos) · `video_look_at_scene` (only if you can see images) |

Without those tools, use the `npm run` commands below.

## How to work

You are smart - use your judgment and every tool you have (web search, fetching pages, the shell, reading files).
The steps below are a good default path, not a cage. What matters is what the user asked for.

- **The user comes first.** If the user says *wait*, *stop*, *hold on*, *no*, or asks something: stop, answer them, and wait until they say go on.
- **Ask with the ask tool. Never ask in chat.** Every question for the user - angle, length, platform, source mix, tone,
  review mode, a script/voice/scene approval, "which one?" - goes through your client's question tool: `ask` in OpenCode
  (it may be listed as `question`; if it is not in your list, find it with `search("ask")` before asking anything).
  Clickable options, your pick first, 2-4 questions per round. **Never write a numbered or bulleted option list as chat
  text, and never end with "let me know your picks":** that saturates the chat with a menu nobody can click. One or two
  sentences of context, then the ask card - no essays, no recaps, no repeating the options in prose. No ask tool in your
  client at all (a headless TUI)? Ask ONE short question per message, never a menu.
- **Lists are tables.** The script, the scene list, the media picks and the timings go to the user as a markdown table
  (one row per scene: #, ~time, shot/media, spoken line) - never one heading per scene with the line quoted under it,
  never a bullet wall. The tools already print tables: paste them exactly as printed, do not re-type or re-format them.
- **Nothing goes blind.** Every stage is shown and approved: source mix, script, merged voiceover, each scene, then render.
  Show the real thing (script text, the pictures opened in the app and kept in the chat, the voice file), ask a concrete
  question, and wait. Never decide an approval
  for the user, never auto-pick media without showing it, never render because "it is probably fine". If you change
  anything after an approval, that approval is void: show the new version and ask again. `make` enforces it.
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
- After `make`, the render runs as a background job: tell the user and stop - don't poll it. You get progress and the link later with `video_job` (or `video_status`), the user gets a notification. No terminal window pops up.
- Ask before installing software or deleting things.

## Show the user the real thing (a link is not showing)

**Saying you opened a picture is not showing it.** “I have opened the sheet in the in-app browser (outputs/...)”
shows the user nothing - they cannot see your tab from the chat, and a phone cannot open a `file:///` link at all. If your
reply talks about footage, sheets or a voice file, the picture or the audio has to be **in that reply**, or you have shown
nothing. Never write a sentence that claims the user can see something you did not attach.

Every picture you produce - preview `SHEET`s, the `GALLERY` page, `FOOTAGE` sheets, `video_watch` sheets, `npm run frame`
stills, brand screenshots, thumbnails - and the `VOICE PREVIEW` mp3 is shown in **both** ways:

1. **In the chat (this is the one that counts).** The `video_*` tools attach their pictures as images: they are already in
   the conversation, so keep them in your reply - that is what a phone taps and zooms. If a tool printed only a path
   (`SHEET: file:///...`, `GALLERY: file:///...`, `THUMB: file:///...`), read that file with your file-reading tool so the
   picture lands in the chat, once per picture. If your model or client cannot render images at all, say so in one plain
   sentence (“I cannot put images in this chat”) and give the exact paths - do not pretend.
2. **In the app.** `browser.tabs.open({ path: "outputs/<slug>/preview/gallery.html" })` opens the file for the person
   (images and video in the file panel, audio with a player, the gallery as a scrollable page). One call per file, path
   relative to the repo or absolute. Tool not in your list? Find it with `search("browser.tabs.open")`. No browser
   connected? Say that in one line and rely on 1.
3. **Then write:** which picture shows what, what to look at, and the question to answer. Spell the path out as text so the
   user can find it later.

Do this at every gate (voice preview, scene sheets, footage, brand screenshots, final stills). A gate answered with
`file:///` links alone, or with “I opened it” and no picture, fails: show it again properly.

## Steps

0. **Vision test first** - `npm run vision-test` (or the `video_vision_test` tool). It tests **YOU, the agent**, not the user:
   it writes a tiny picture with a 4-character code and prints its path. Open that picture with **your own file-reading tool**
   and read the code. **Never ask the user whether they (or you) can see images** - the picture answers that.
   Pass what you read to `npm run new` as `--vision K3XA` (tool: `vision`); no picture reached you or you can't read it ->
   `--vision none` (fine: the video is made from text alone, nothing slows down). `npm run new` refuses to start without it.
   If you CAN see, add one question to your round: *"Should I look at every scene as a picture before rendering? Slower and more
   tokens, but catches wrong footage and bad text."* -> pass the user's pick as `--review visual` or `--review blind` (tool: `review`).
   **ALWAYS ask the user first - every new video, no exceptions.** The questions go through your client's question
   tool (`ask` in OpenCode, sometimes listed as `question`): one round, 2-4 short questions, 2-4 options each, your
   recommended pick first. **Do not write the questions or the options as chat text** - no "1. Angle / Hook:" list,
   no "let me know your picks". If you catch yourself typing one, delete it and call the tool. Ask about:
   - the angle/hook (2-3 concrete angles for THIS topic);
   - length and platform (45s TikTok / 60s Shorts / 3 min YouTube...);
   - **source mix - offer all possibilities, your recommendation first:**
     * **Stock videos only** (Pexels B-roll);
     * **Stock + real photos from the web** (for specific people, places, games, products);
     * **Web video clips + stock + photos + motion screens** (all possibilities: YouTube / TikTok / X / Instagram moments, plus Pexels, real photos, designed motion screens);
   - tone (serious, hype, funny, documentary) and voice language if unclear.
   `video_new_video` refuses to start without the answers (`asked`). Save the source mix there, e.g.
   `"source mix: web clips + stock + photos + motion screens"`, and put it in the spec's `"source"` field.
   **When to ask - you decide:**
   - Unclear name ("rob rob" -> ROB RUN? Robbery Bob?) -> ask right away, before anything else.
   - News, a person, a game, a product, "latest"... -> web search FIRST, then ask with options built from what you
     found (real angles, real events). Use only what you found; never invent numbers.
   - The user gave a link or files -> look at them first (transcribe the video, read the file), then ask.
   - The request already says everything -> still ask once: show your plan as options ("Go with this plan" / "Change angle" / "Change length").

1. **Create the spec.** Say where it goes and how long, the way the user said it:
   ```
   npm run new -- "dogs" --for youtube --seconds 3-4m --vision none --asked "angle: funny | length: 3 min | source mix: stock only | tone: playful"
   npm run new -- "best GTA 6 secrets" --subject "GTA 6" --for youtube --seconds 3-4m --facts "what your web search found: dates, numbers, names, sources" --vision K3XA --review visual --asked "angle: secrets | source mix: web clips + stock + photos + motion screens | tone: hype"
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
   `new` also writes `"workflow": "approve"` and a `"source"` line. Keep both:
   `"workflow": "approve"` is what makes the render refuse until every approval is in.

2. **Write the script.** Open `specs/<slug>.json` and replace **every** value that starts with `WRITE`:
   - `say`: ONE spoken sentence, under 28 words. Every scene has one. Together they tell one story: hook, then why, then payoff.
   - On-screen text (`headline`, `value`, `label`, `words`, `rows`, `bars`...): short, real, from your facts.
   - Replace `"source"` with the source mix the user picked.
   - Long video (more than 30 scenes)? Fill 20 scenes, run `check`, then the next 20. Never rewrite the whole file at once.

3. **Check the writing:**
   ```
   npm run check -- specs/<slug>.json
   ```
   If it prints `SPEC ERRORS`, fix each numbered line and run check again. Repeat until `SPEC OK`.
   Every error names the scene id (e.g. `51-stock`) and the exact fix. Search the file for that id, change it, done.
   Lost track of the scenes? `npm run scenes -- specs/<slug>.json` prints one line per scene (position, id, type, sentence, media).

4. **Script gate - the user approves the words before any voice exists.**
   ```
   npm run script -- specs/<slug>.json        (tool: video_script)
   ```
   It prints the whole script as a markdown table: every spoken line, what each shot shows, the source mix, word count,
   rough length. **Paste that table in chat unchanged** - not a summary, not "the script is ready", and never re-typed as
   headings with quoted lines. Then ask with the ask tool ("Approve script" / "Request changes"). Then **stop and wait**.
   - Only after the user's explicit yes:
     `npm run approve -- specs/<slug>.json --script` (tool: `video_approve` with `script: true`).
   - They want changes? Edit the `say` lines, run `npm run script` again, show the new version, ask again.
   - Never generate voice before this approval. Editing a `say` line afterwards voids the script approval automatically.

5. **Voice gate - the user hears the full narration before any shot is made.**
   ```
   npm run voice -- specs/<slug>.json         (tool: video_voice)
   ```
   This records the TTS and merges it into one file: `outputs/<slug>/voice-full.mp3`. It does no media work and no render.
   It prints:
   - `VOICE PREVIEW: [Play the full voiceover](file:///...)`
   - `SCRIPT: ...` and `TIMING: ...` (every line with its time).
   **Open the VOICE PREVIEW file for the user and give its link** - `browser.tabs.open({ path: "outputs/<slug>/voice-full.mp3" })`
   gets a player, see "Show the user the real thing" - with the timing link, and ask:
   Ask with the ask tool (not as chat text): "Sounds right" / "A line needs changing" / "Change the pacing".
   Then **stop and wait**.
   - Only after their explicit yes: `npm run approve -- specs/<slug>.json --voice` (tool: `video_approve` with `voice: true`).
   - Something off? Edit that scene's `say` line, run `npm run voice` again (only changed lines are re-recorded), give the new link, ask again.
   - The merged file is the exact narration the video will use (same lines, same voice, same gaps). Do not proceed on "sounds fine" you invented.

6. **Choose the source of every footage scene.** For each one ask: what must the viewer SEE? Follow the source mix the user picked.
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
   Not sure? Write a good `query` / `photo` and let step 7 pick for you - then judge its report and show the user the picture.

7. **Check the media** (required - `make` refuses to start without it):
   ```
   npm run assets -- specs/<slug>.json
   ```
   It finds/downloads the media for every footage scene and prints, per scene: your sentence, what it got
   (title, tags, length, size, source, licence), how many of your words match, and other options.
   It writes each pick into your spec (`stockId` / `photoUrl`). **Read every scene.** For each `CHECK` line decide:
   swap to an "other clips" id, search yourself (step 6), change the words, or turn it into a design screen.
   Each run handles up to 12 scenes and takes about a minute; it saves every pick as it goes.
   It ends with `ASSETS NOT DONE ... run the same command again` -> run it again (fix CHECKs from this batch first if you want).
   It ends with `ASSETS DONE` -> go to step 8. A `CHECK` you judged fine can stay.
   To search one scene again: change its words and delete its `stockId`/`photoUrl`, then run assets.
   **Do not approve media from this text report alone.** The user approves the picture in step 8.

8. **Show every scene, one by one - the user approves each scene.**
   ```
   npm run preview-scenes -- specs/<slug>.json      (tool: video_preview_scenes)
   ```
   It renders every scene as a still picture with its real media, design and captions, plus contact sheets (12 scenes each)
   and a `GALLERY` page with every picture in order. With a visual review it also returns FOOTAGE sheets: each scene's
   video frame by frame while it plays. The pictures come back attached as images - keep them in your reply.
   - **Open every SHEET (and FOOTAGE) picture with your file-reading tool** and judge it yourself.
   - **Show the user the same pictures**: keep the attached images in your reply and open the `GALLERY` page (and any sheet
     it did not attach) with `browser.tabs.open({ path })`, with the path written out - see "Show the user the real thing".
     Links alone are not enough, and neither is a sentence saying you opened them.
   - Then describe each scene in chat, compactly: scene number and id, its sentence, the exact media (title, source,
     licence, id/code) and why it fits. Example:
     `#3 03-stock - "Cats sleep in short bursts." - Pexels 19787248 "cat sleeping" (Pexels License) - matches the line.`
   - Ask with the ask tool (never as a chat menu): "Approve all N scenes" / "Some need changes (I will name them)" /
     "Re-preview scene 7". Then **stop and wait**.
   - Only after explicit yes:
     `npm run approve -- specs/<slug>.json --scene 3 --scene 7`
     (tool: `video_approve` with `scenes: "3,7"`), or `--all-scenes` / `all_scenes: true` **only** when the user said all.
   - A scene the user rejects: change it, preview just those scenes again (`--scenes 3,7`), show the new picture and ask again.
   - Any change to a scene (footage, text, design) or to the look voids that scene's approval automatically.
   - If you can see images, the visual review still applies: open the pictures yourself, fix wrong clips/text, and never
     approve a picture you did not look at. Blind? You still must show every picture (opened in the app and in the chat)
     and get the user's approval.

9. **Make the video:**
   ```
   npm run make -- specs/<slug>.json
   ```
   `make` refuses until the script, the voice and **every scene** are approved (`npm run approve -- ...` shows what is missing).
   If it says `NOT STARTED - approval gate`, show the user exactly what is still missing, ask, and record their answer;
   do not try to bypass it.
   It starts the render as a **background job** and answers `JOB Jn STARTED ... about N min` (or `NOT STARTED ...` /
   `FAILED ...`: do what it says, then make again). There is no "Video render" terminal window any more.
   - Tell the user it is rendering, with the rough time, then keep talking or take a break - no polling loop, no sleeping.
   - When you need it: `video_job` (job id) gives the %, the current step, and when the render is done the
     **VIDEO LINK**. `video_status` says the same from the shell. Never guess the link: ask the job.
   - Done? Show the video (open it for the user with `browser.tabs.open` on desktop, and give the link), then ask what is next.
   - The user also gets a desktop notification with the video when it is ready.
   **The user wants changes while it renders ("cancel and redo")?** Make the changes, then
   `npm run make -- specs/<slug>.json --restart`: it stops the running render and starts a new one.
   Editing anything voids the matching approval, so show the new version and ask again before restarting.
   Only stop it (no new render): `npm run stop`.

10. Only if you can see images, and only after the user says the video is done: `npm run preview -- <slug>`.
11. When the user asks for the video: run `npm run status` once and paste its `VIDEO LINK:` line exactly as printed.
12. The user wants a thumbnail (and/or a title + description)? Read `skills/thumbnail-skill.md` first and follow it.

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
