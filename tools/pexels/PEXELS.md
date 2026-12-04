# pexels-scraper

A **zero-dependency Node.js scraper for pexels.com** that returns photos and
videos with the metadata you actually want: **aspect ratio, resolution, quality
label, fps, duration, file size in bytes, every available rendition, EXIF,
creator, tags, colours and stats**.

```bash
node pexels-scraper.js search -q "ocean waves" --limit 24 --head --out ocean.jsonl
```

No API key, no browser, no headless Chrome, no proxy, no `npm install`.

---

## How it works (and why this beats scraping HTML)

pexels.com is a Next.js app, but its front end does **not** parse HTML for media
— it calls its own JSON API. We call the same endpoints:

| Endpoint | Purpose |
|---|---|
| `GET /en-us/api/v3/search/videos?query=…&page=…` | video search (24/page, 20 pages max) |
| `GET /en-us/api/v3/search/photos?query=…&page=…` | photo search |
| `GET /en-us/api/v3/media/<id>` | one medium (photo **or** video, shared id space) |
| `GET /en-us/api/v3/media/<id>/details` | photo EXIF + `size` in bytes, video source fps |
| `GET /en-us/api/v3/media/<id>/stats` | views / downloads / likes |
| `GET /en-us/api/v3/media/<id>/similar` | similar media |
| `GET /en-us/api/v3/users/<id\|slug>/media/<recent\|popular>` | a creator's uploads |
| `GET /en-us/api/v3/collections/<id>/media` | collection contents |
| `GET /en-us/api/v3/search/trending` | trending search terms |

The only thing needed is one public static header, `pexels-client-id` (the web
client id baked into pexels.com's own JS bundle), and a browser `User-Agent` /
`Referer`. Without it every call answers `401 {"error_messages":["Bad API
credentials."]}`.

What you get for free from the JSON, versus parsing the rendered page:

| Field | Source |
|---|---|
| `width`, `height` (original) | `attributes.width/height` |
| `aspectRatio` | `attributes.aspect_ratio` (fallback `w/h`) |
| `orientation` | derived (`landscape` / `portrait` / `square`) |
| `quality` | derived short-edge label (`360p … 1080p, 1440p, 4K, 8K`; photos by long edge + MP) |
| `duration`, `fps` | `attributes.duration/fps` |
| `renditions[]` | `attributes.video.video_files[]` — **every** MP4 with its own `width/height/fps/quality/fileType` |
| `best` | the largest rendition (or the largest under `--max-rendition-height`) |
| `bytes` | photo: `/details.attributes.size`; video: CDN `Content-Length` via `--head` |
| `exif` | `/details` (camera, aperture, focal length, ISO, shutter, shot date) |
| `tags`, `colors`, `license`, `publishedAt` | `attributes.*` |
| `stats` | `/stats` with `--stats` |

Things the HTML page has that the JSON does not: nothing relevant. Things the
JSON has that the HTML does not: the full rendition ladder.

> Legal note: Pexels media is free to use under the Pexels licence, but the site
> itself is not yours to hammer. Keep `--delay` sane, don't run huge parallel
> crawls, and credit photographers when you publish.

---

## Requirements

Node.js **18+** (uses global `fetch`). Tested on Node 24 / Windows.

```bash
node --version
```

There is nothing to install — the folder only needs `pexels-scraper.js` and
`package.json` (which just marks the file as ESM).

---

## Commands

```bash
node pexels-scraper.js <command> [options]
```

| Command | What it does |
|---|---|
| `search <query>` | Search videos and/or photos |
| `ids <id…>` | Fetch exact media by numeric id **or** any pexels.com URL |
| `user <handle\|id>` | Every upload by a creator (`@pixabay`, `pixabay`, `2659`) |
| `similar <id>` | Lookalike media |
| `collection <id\|slug>` | Media inside a curated collection |
| `trending` | Trending search terms (useful to seed queries) |
| `version` / `--help` | Version / full flag list |

### Examples

```bash
# 24 videos about ocean waves, with real byte sizes, as JSONL
node pexels-scraper.js search -q "ocean waves" --limit 24 --head --out ocean.jsonl

# photos that are 16:9 (within 2%), with EXIF + file size + stats, as CSV
node pexels-scraper.js search -q office --type photo --aspect 16:9 \
  --details --stats --out office.csv

# 4K / 60fps vertical clips, best rendition capped at 1080p, downloaded
node pexels-scraper.js search -q skyline --type video --resolution 4K --fps 60 \
  --orientation portrait --max-rendition-height 1080 --download ./media

# exact media by id or URL
node pexels-scraper.js ids 855986 691668 https://www.pexels.com/video/beach-huts-855986/ --details

# a creator's videos
node pexels-scraper.js user @pixabay --type videos --limit 40 --out pixabay.jsonl

# everything in a collection
node pexels-scraper.js collection cwgidat --limit 50 --out collection.jsonl
```

---

## Options

### Common

| Flag | Meaning |
|---|---|
| `-q, --query "text"` | Search query (or pass it positionally) |
| `--type photo\|video\|all` | Media type (default `video`) |
| `-n, --limit N` | Stop after N records (default 24; unlimited for `ids`) |
| `--max-pages N` | Page cap (search is capped at 20 by Pexels) |
| `--page N` | Start page |
| `-o, --out FILE` | `.jsonl` / `.json` / `.csv` — extension chooses the format |
| `--format jsonl\|json\|csv` | Force a format |
| `--pretty` | Indent JSONL records |
| `--delay MS` | Base delay between pages (default 400 ms + jitter) |
| `--locale de-de` | Localise titles/tags (28 locales) |

### Server-side filters (Pexels applies them, so pages are not wasted)

| Flag | Values |
|---|---|
| `--orientation` | `landscape`, `portrait`, `square` |
| `--size` | `small`, `medium`, `large` (photos 4/12/24 MP · videos SD/HD/4K) |
| `--date` | `last_24_hours`, `last_week`, `last_month`, `last_year` |
| `--people` | `0`, `1`, `2`, `3` |
| `--min-width`, `--max-width` | pixels |
| `--min-height`, `--max-height` | pixels |
| `--min-duration`, `--max-duration` | seconds (videos) |
| `--fps` | `24`, `25`, `30`, `50`, `60` (60 means 60+) |
| `--resolution` | `1080p`, `4K`, `8K` (videos) |
| `--userId N` | only this creator |

### Exact local filters (applied to the JSON, after download)

| Flag | Meaning |
|---|---|
| `--aspect 16:9` | match the aspect ratio (`--aspect 1.778` also works) |
| `--aspect-tolerance 0.02` | relative tolerance for `--aspect` (default 2%) |
| `--min-aspect`, `--max-aspect` | ratio range |
| `--min-megapixels N` | photos |
| `--min-fps`, `--max-fps` | exact numeric fps (so `--min-fps 59` accepts 59.94) |
| `--require-fps N` | at least one rendition must be N fps (±0.51) |
| `--min-rendition-height N` | must offer a rendition ≥ N px tall |
| `--max-rendition-height N` | `best` becomes the largest rendition ≤ N px tall |
| `--min-bytes`, `--max-bytes` | file-size range (needs `--head` or `--details`) |

### Enrichment / download

| Flag | Meaning |
|---|---|
| `--head` | HEAD each best file for real `bytes` + `Content-Type` |
| `--details` | `/details` per item: photo EXIF + exact byte size, video source fps |
| `--stats` | `/stats` per item: `views`, `downloads`, `likes` |
| `--details-concurrency N` | parallel enrichment calls (default 3) |
| `--download DIR` | download the chosen rendition into DIR |
| `--overwrite` | re-download existing files |

---

## Output shape

One JSON object per line (JSONL) or array (`.json`) — same fields:

```json
{
  "id": 855986,
  "type": "video",
  "title": "Beach Huts",
  "slug": "beach-huts",
  "pageUrl": "https://www.pexels.com/video/beach-huts-855986/",
  "width": 1920,
  "height": 1080,
  "aspectRatio": 1.778,
  "orientation": "landscape",
  "megapixels": 2.07,
  "duration": 10,
  "fps": 50,
  "quality": "1080p",
  "license": "CC0",
  "publishedAt": "2018-02-05T16:00:09.855Z",
  "creator": { "id": 2659, "name": "Pixabay", "username": "pixabay", "profileUrl": "https://www.pexels.com/@pixabay/" },
  "tags": ["beach", "huts", "sea"],
  "colors": ["#2f4f4f"],
  "thumbnail": "https://images.pexels.com/videos/855986/free-video-855986.jpg?auto=compress&cs=tinysrgb&w=1440",
  "best": {
    "kind": "video",
    "url": "https://videos.pexels.com/video-files/855986/855986-hd_1920_1080_25fps.mp4",
    "downloadUrl": "https://www.pexels.com/download/video/855986/?fps=25.0&h=1080&w=1920",
    "width": 1920, "height": 1080, "fps": 25,
    "quality": "hd", "fileType": "video/mp4", "bytes": 5485134
  },
  "renditions": [
    { "height": 1080, "fps": 25, "quality": "hd", "url": "…" },
    { "height": 720,  "fps": 50, "quality": "hd", "url": "…" },
    { "height": 540,  "fps": 25, "quality": "sd", "url": "…" },
    { "height": 360,  "fps": 25, "quality": "sd", "url": "…" }
  ],
  "downloadUrl": "https://www.pexels.com/download/video/855986/",
  "downloadPage": "https://www.pexels.com/video/855986/download/",
  "stats": { "views": 242465, "downloads": 1200, "likes": 10 },
  "exif": null,
  "bytes": 5485134
}
```

Photos replace `renditions` with `original` + `large`/`medium`/`small` thumbnail
renditions and carry the exact original `bytes` from `--details`.

CSV columns: `id,type,title,pageUrl,creator,creatorId,width,height,aspectRatio,
orientation,megapixels,duration,fps,quality,license,publishedAt,bestQuality,
bestWidth,bestHeight,bestFps,bestBytes,bestFileType,bestUrl,downloadUrl,
thumbnail,tags,views,downloads,likes`

---

## Files downloaded

`pexels-<type>-<id>-<slug>.<ext>`, e.g.
`pexels-video-855986-beach-huts.mp4`. Existing files are skipped unless
`--overwrite`.

---

## Notes, limits, troubleshooting

* **Search depth**: Pexels clamps `per_page` to 24 and serves at most 20 pages
  per query (~480 results), even though `pagination.total_pages` claims more.
  Use `--limit`/`--max-pages` accordingly; for deeper coverage, walk multiple
  queries, `similar` and `user` endpoints.
* **`--type all` shares one `--limit`** across photos then videos, so a small
  limit returns only photos.
* **401 "Bad API credentials"** → Pexels rotated its public web key. Open
  pexels.com in a browser, find the `pexels-client-id` header on any
  `/api/v3/` request (DevTools → Network), then
  `PEXELS_WEB_KEY=<new key> node pexels-scraper.js …`.
* **429 / 403** → back off. Raise `--delay`, lower `--details-concurrency`.
* **Byte sizes**: `--details` is exact and cheap for photos; for videos use
  `--head` (one HEAD per chosen file).
* **Which header is used**: both `pexels-client-id` and `secret-key` are sent —
  either alone works today. Keep `pexels-client-id` as the documented one.

---

## Prior art / related repos reviewed

* [`morluto/rea`](https://github.com/morluto/rea) — REA (Reverse Engineer
  Anything) MCP. Not a scraper, but the right tool if you ever need to reverse
  a site's private signing/GraphQL layer: it inspects JS bundles, Electron apps
  and runtime network traffic through an MCP server. Here it was only useful as
  a methodology: find the JSON the page itself calls. Pexels' front end needs no
  signing, so no reversing was necessary.
* [`omkarcloud/pexels-scraper`](https://github.com/omkarcloud/pexels-scraper) —
  Python/FastAPI, 17 endpoints, the best map of pexels.com's internal API
  (endpoint list, filter vocabularies, failure modes). This script is a
  dependency-free JS port of the parts you need for media + params.
* [`apify/pexels-stock-media-scraper`](https://apify.com/automation-lab/pexels-stock-media-scraper)
  — hosted, paid; useful as a **field reference** for what a good record looks
  like (`aspectRatio`, `renditions`, `fps`, `fileSizeBytes`, EXIF).
* Official Pexels API (`https://www.pexels.com/api/`) — free key, 200 req/hour,
  but it only returns `video_files` with `quality: hd|sd` and no `aspect_ratio`,
  no EXIF, no byte sizes, and no `similar`/`collection` breadth. The internal API
  used here is richer; keep the official API if you need a supported SLA.
