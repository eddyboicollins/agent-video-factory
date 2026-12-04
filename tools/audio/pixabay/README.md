# pixabay-audio — sound effects & music scraper

```bash
node pixabay-audio.js search "rain" --limit 12
node pixabay-audio.js search "whoosh" --limit 20 --details --out whoosh.jsonl
node pixabay-audio.js search "birds" --limit 5 --details --download ./sfx
node pixabay-audio.js item 257596 --details
```

Node 22+, no npm install. **No API key — because there is no audio API.**

---

## Why this isn't like the Pexels scraper

| | Pexels | Pixabay |
|---|---|---|
| Audio in public API | n/a (photos/videos) | **no audio endpoint at all** — images + videos only |
| HTML behind Cloudflare | no | **yes**, every page |
| API host reachable | yes | yes (`/api/`) but key-gated and audio-less |
| Data source | JSON API | the rendered **pages**, fetched from a CF-cleared browser |

Checked live:

```
GET https://pixabay.com/api/?key=test          -> 400 Invalid or missing API key   (reachable)
GET https://pixabay.com/api/audio/?key=test    -> 400 Invalid or missing API key   (no audio route)
GET https://pixabay.com/sound-effects/         -> 403 Cloudflare "Just a moment…"
GET https://cdn.pixabay.com/                   -> 403 Cloudflare
```

So the tool drives a real browser (same approach as `snipsound-tts` / `perchance-photo`),
then fetches pages **from inside that page** so the requests carry the CF clearance.

## What it extracts

From `/<section>/search/<query>/?page=N` (server-rendered cards):

```html
<a href="/sound-effects/nature-calming-rain-257596/" class="title--…">CALMING RAIN</a>
<a href="/users/liecio-3298866/" class="name--…">Liecio</a>
<img src="https://cdn.pixabay.com/audio/2024/10/30/20-20-24-580_200x200.png">
<a href="/sound-effects/search/calm%20rain/">calm rain</a>
```

From `/sound-effects/<slug>-<id>/` (`--details`):

```
https://cdn.pixabay.com/download/audio/2024/10/30/audio_42e6870f29.mp3?filename=…
duration 1:49 → 109 s
tags, author, cover
```

Per-item record:

```json
{
  "id": 620360,
  "title": "Whoosh Bright Panning 6",
  "slug": "film-special-effects-whoosh-bright-panning-6",
  "type": "sound_effect",
  "pageUrl": "https://pixabay.com/sound-effects/film-special-effects-whoosh-bright-panning-6-620360/",
  "author": { "id": 31074404, "username": "soundreality", "name": "SoundReality" },
  "tags": ["whoosh", "cinematic whoosh", "swoosh", "transition"],
  "duration": 10,
  "downloadUrl": "https://cdn.pixabay.com/download/audio/2026/10/14/audio_775054915a.mp3?filename=…",
  "format": "mp3",
  "file": "C:\\…\\sfx\\pixabay-sfx-620360-film-special-effects-whoosh-bright-panni.mp3",
  "bytes": 321024
}
```

## Commands & options

```bash
node pixabay-audio.js search <query> [options]
node pixabay-audio.js item <url|id>  [options]
```

| Flag | Meaning |
|---|---|
| `--type sfx\|music` | section to search (default `sfx`) |
| `--limit N` | stop after N assets (default 20) |
| `--max-pages N` | page cap (default 10, 20 per page) |
| `--order most-relevant\|latest\|most-downloaded` | result ordering |
| `--details` | fetch each item page: duration, download URL, tags (slower) |
| `--min-duration` / `--max-duration` | seconds; implies `--details` |
| `--download DIR` | save the mp3s |
| `-o, --out FILE` | `.jsonl` / `.json` / `.csv` |
| `--json` | print to stdout |
| `--interval MS` | pause between item requests (default 400) |
| `--headless` | try headless (Cloudflare usually blocks it) |
| `--verbose` | progress |

Exit codes: `0` ok, `1` failure.

## How it works, step by step

1. Launch headed Chrome/Brave with a dedicated profile (`.cache/browser`), open `/sound-effects/`.
2. Wait for Cloudflare to clear (`document.title` stops being "Just a moment…").
3. For each search page: `fetch()` the HTML **inside the page** (same-origin → CF-clearance applies), parse cards in Node.
4. With `--details`: `fetch()` each item page the same way, pull duration / mp3 URL / tags.
5. With `--download`: in-page `fetch` is **blocked by CORS** on `cdn.pixabay.com`, so downloads go through a real browser download instead — `Browser.setDownloadBehavior` + a temporary target per file, then rename to `pixabay-<type>-<id>-<slug>.<ext>`.

That last point is the non-obvious one: the page can read pixabay.com but not the CDN, because the CDN sends no CORS headers. Navigating a target to the file is not subject to CORS.

## Caveats

* **Headless is detected** — `--headless` exists but Cloudflare will hold the session; default is a visible window (delete `.cache/browser` if a run wedges).
* Pixabay's terms ask for **no systematic mass downloads**. Keep `--limit` small, honour `--interval`, and cache what you fetch.
* Duration comes from the item page; without `--details` it is `null`.
* Music (`--type music`) uses the same card shape on `/music/search/…`; the parser accepts both.
* Attribution: Pixabay content is free to use, but the licence summary still applies — keep the `pageUrl` and `author` in your output.
