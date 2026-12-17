# Thumbnail skill — craft a YouTube thumbnail from the video's own footage

Use this after a video is rendered, when the user asks for a thumbnail (often together with a title and description).
Output: `outputs/<slug>/thumbnail.jpg`, 1280x720 (16:9). For a vertical video, also make 1080x1920 if asked.

The engine (`my-video/`, `tools/`, `cli/`) is not touched. A thumbnail is one ffmpeg command run on the clips
the video already uses — no new downloads, no AI images, no stock (unless the user asks for them).

---

## Philosophy

1. **One idea, readable in one second.** A thumbnail is seen at ~250 px wide next to ten others. One concept,
   max ~4 big words, one or two faces. If you need to explain it, it's too complex.
2. **Faces + emotion win.** Close-ups of a face showing a clear feeling (pain, shock, anger) beat wide shots.
   Crop tight: the face should fill most of its panel.
3. **Contrast tells the story.** Before/after, then/now, good/bad side by side, split by a coloured bar.
   The thumbnail asks a question the video answers ("WHAT HAPPENED TO MAX?").
4. **Thumbnail and title work together — don't repeat.** Title states the claim ("Max Payne 3 Betrayed Everything
   Max Payne Was"), thumbnail teases it ("WHAT HAPPENED TO MAX?").
5. **Truthful.** Every label must be accurate. Example mistake caught: labelling a frame "2003" when it actually came
   from the 2012 game's intro → changed to BEFORE / AFTER. Never show something the video doesn't contain.
6. **Clean frames.** No game UI ("SKIP", HUD, subtitles), no channel watermarks, no credits text, no black or blurry
   transition frames. Crop or pick another frame.
7. **Brighter than the video.** Thumbnails need a little more contrast, saturation and brightness than the footage.

## Tools available here

| what | where / how |
|---|---|
| ffmpeg (does everything: frame grab, crop, scale, colour, boxes, text) | on PATH (`ffmpeg`), e.g. `C:/Users/PC/AppData/Local/ffmpeg/ffmpeg-*/bin/ffmpeg` |
| the video's clips (silent mp4, 1920x1080 for 16:9) | `my-video/public/clips/<CODE>.mp4` — clip codes are the `"clip"` fields in `specs/<slug>.json` |
| watch a whole source video as a timed contact sheet | `npm run shots -- <V-code or C-code> --from 0:28 --to 2:00` → prints `SHEET: file:///...jpg` |
| per-scene footage sheets of the finished spec | `npm run preview-scenes -- specs/<slug>.json --watch` → `outputs/<slug>/preview/footage-N.jpg` |
| fonts (Windows) | `C:/Windows/Fonts/impact.ttf` (classic thumbnail), `ariblk.ttf` (Arial Black), `bahnschrift.ttf`, `segoeuib.ttf` |
| Node image lib (alternative to ffmpeg for compositing) | `sharp` is in `node_modules` (resize/crop/composite SVG text) |
| look at the result | your image-reading tool (Read on the .jpg) — **only if you passed the vision test**; blind models must rely on the checklist and say the thumbnail was not visually checked |

Python/Pillow is NOT installed — don't depend on it.

**Show every picture, not its path.** For each sheet or thumbnail you make, open it for the user with
`browser.tabs.open({ path })` and keep the picture in your reply (see AGENTS.md, "Show the user the real thing"):
`file:///` links open nothing on a phone.

## Workflow

### 1. Pick the concept from the video's angle
Read the spec's `title` and the `say` lines. Ask: what's the single contrast or question? Examples:
- "X ruined Y" → before/after split.
- "The truth about X" → one shocked face + 2-3 word claim.
- "Top 5 X" → the best moment + big number.

Use the spec to find candidate scenes and their clips:
```bash
node -e "const s=require('./specs/<slug>.json');s.scenes.forEach((x,i)=>console.log(i+1,x.clip,x.say.slice(0,60)))"
```

### 2. Pull candidate frames and compare them on one grid
Look at the footage sheets first to know roughly where the good faces are, then grab exact frames:
```bash
D=<scratchpad>/thumb; mkdir -p $D; C=my-video/public/clips
for x in "C3XD3 5.5" "CAAJM 2.0" "CGB2S 4.3" "CXI13 6.0"; do set -- $x
  ffmpeg -loglevel error -y -ss $2 -i $C/$1.mp4 -frames:v 1 -vf scale=640:-1 "$D/$1_$2.jpg"; done
cd $D && ffmpeg -loglevel error -y -i a.jpg -i b.jpg -i c.jpg -i d.jpg \
  -filter_complex "[0][1]hstack[t];[2][3]hstack[b];[t][b]vstack" grid.jpg
```
Choose frames with: a sharp, well-lit face; eyes visible; clear emotion; no UI/subtitles/credits in the area you'll keep.
Put temporary files in the scratchpad, never in the project.

### 3. Compose with one ffmpeg filter graph
The exact command used for the Max Payne 3 thumbnail (before/after split):
```bash
C=my-video/public/clips; OUT=outputs/<slug>/thumbnail.jpg; F="C\\:/Windows/Fonts/impact.ttf"
ffmpeg -loglevel error -y -ss 5.5 -i $C/C3XD3.mp4 -ss 2.0 -i $C/CAAJM.mp4 -filter_complex "\
[0:v]crop=960:1080:300:0,scale=640:720,eq=contrast=1.12:saturation=1.15:brightness=0.03[l];\
[1:v]crop=840:945:900:0,scale=640:720,eq=contrast=1.12:saturation=1.25:brightness=0.03[r];\
[l][r]hstack,format=yuv420p,\
drawbox=x=634:y=0:w=12:h=720:color=0xE01818:t=fill,\
drawbox=x=0:y=470:w=1280:h=250:color=black@0.55:t=fill,\
drawtext=fontfile='$F':text='BEFORE':fontsize=54:fontcolor=white:borderw=4:bordercolor=black:x=30:y=24,\
drawtext=fontfile='$F':text='AFTER':fontsize=54:fontcolor=white:borderw=4:bordercolor=black:x=w-tw-30:y=24,\
drawtext=fontfile='$F':text='WHAT HAPPENED':fontsize=118:fontcolor=white:borderw=7:bordercolor=black:x=(w-tw)/2:y=478,\
drawtext=fontfile='$F':text='TO MAX?':fontsize=118:fontcolor=0xFF2A2A:borderw=7:bordercolor=black:x=(w-tw)/2:y=590[o]" \
  -map "[o]" -frames:v 1 -q:v 2 $OUT
```
What each part does:
- `-ss <t>` before `-i` → seek to the exact frame in each clip.
- `crop=w:h:x:y` → choose the face area. **Keep the crop's aspect equal to the panel's** (640x720 panel = 0.889,
  so 960x1080, 840x945...) or faces get stretched. Shrinking/moving the crop is also how you cut out UI like "SKIP".
- `eq=contrast=1.1:saturation=1.2:brightness=0.03` → the "brighter than the video" punch. Don't overdo it (skin goes orange).
- `hstack` / `vstack` → split layouts. One full-frame image: just `crop` + `scale=1280:720`.
- `drawbox ... t=fill` → divider bar (accent colour) and a semi-transparent band (`black@0.55`) behind the headline
  so text is readable on any footage.
- `drawtext` → `borderw` 4-8 black outline = legible at tiny sizes. `x=(w-tw)/2` centres. One key word in the accent
  colour (red/yellow), the rest white.
- Font path on Windows must escape the drive colon: `C\\:/Windows/Fonts/impact.ttf` inside the double-quoted bash string.
- Apostrophes in text break `text='...'` — avoid them or use `textfile=` with a small .txt file.

Layout rules (1280x720):
- Headline: 100-130 px, 1-2 lines, max ~14 characters per line. Bottom third (over the band) or top, never over the eyes.
- Small labels (BEFORE/AFTER, a year, a number): 45-60 px in the corners.
- Leave the **bottom-right ~180x60 px** clear-ish: YouTube puts the video length there.
- Accent colours that work: red `0xE01818`/`0xFF2A2A`, yellow `0xFFD400`. Match the video's `look` if it has a strong colour.

### 4. Check it (look at it, then fix and re-render)
Open the jpg with your image-reading tool and go through the list:
- [ ] Labels and text are **true** for these exact frames.
- [ ] No UI, subtitles, credits, watermarks, black frames (check edges: a "SK" can still poke in from the right edge).
- [ ] Faces are not stretched or cut through the eyes, and the headline doesn't cover them.
- [ ] Readable when tiny: shrink it to check:
  `ffmpeg -y -i thumbnail.jpg -vf scale=320:-1 <scratchpad>/small.jpg`, then look at that.
- [ ] File is 1280x720 and under 2 MB (YouTube's limit). `-q:v 2` jpg is typically ~150 KB.
Re-run the command after each fix — it's instant. Two or three passes is normal.

### 5. Title + description (usually asked at the same time)
- **Title:** under ~60 characters, the claim or the question, the game/subject name early. Offer 3-4 options, best first.
- **Description:** a 2-sentence hook, then a paragraph of what the video covers (from the spec's facts and `say` lines only,
  no invented numbers), then a comment prompt, a footage credit (game/publisher + the YouTube uploaders the clips came
  from, "used for commentary and criticism"), then 3-5 hashtags.
- Source uploaders: the clip titles/channels appear in `npm run preview-scenes` output and the `CLIP ...` lines from `npm run cut`.
  If you don't know a channel name, say so. Don't make one up.

## Alternative: sharp (Node) for richer text
If you need gradients, rounded boxes or custom web fonts, render an SVG overlay and composite it with `sharp`:
```js
// node thumb.mjs  (put the script in the scratchpad, run from the repo root so node_modules resolves)
import sharp from "sharp";
const svg = `<svg width="1280" height="720"><style>.h{font:900 118px Impact;fill:#fff;stroke:#000;stroke-width:7px;paint-order:stroke}</style>
<text x="640" y="580" text-anchor="middle" class="h">WHAT HAPPENED</text></svg>`;
await sharp("frame.jpg").resize(1280, 720, { fit: "cover", position: "attention" })
  .modulate({ brightness: 1.05, saturation: 1.2 })
  .composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 92 }).toFile("outputs/<slug>/thumbnail.jpg");
```
`position: "attention"` makes sharp crop toward the most interesting area (often the face). Frames still come from ffmpeg (step 2).
