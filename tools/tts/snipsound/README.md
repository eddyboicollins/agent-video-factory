# snipsound-tts — programmatic TTS from snipsound.com

```bash
node snipsound-tts.js voices                                  # 123 voices, scraped from the page
node snipsound-tts.js speak "Hello there." --voice af_heart    # -> snipsound-af_heart-<ts>.wav
node snipsound-tts.js speak "..." --voice af_heart --format mp3-192 -o hi.mp3
```

Node 22+ (needs the built-in `WebSocket`). **No npm install, no API key.**
Verified on all three engines the site ships: Kokoro (`af_heart`), Supertonic
(`ef_dora`), Phonon (`ph_zoey`).

---

## Why this is a browser driver and not an HTTP client

I went looking for an endpoint and there isn't one. Everything below came from
reading the page and its workers (the same recon loop REA teaches: read the
client, follow the data):

1. **No server-side TTS.** No `/api/` calls anywhere in the 841 KB page. The
   FAQ says it plainly: *"The voice model downloads to your browser once and all
   speech is generated locally on your device. Your text never leaves your
   browser."* The only network traffic after load is model files from
   `media.snipsound.com`.

2. **It's onnxruntime-web in Web Workers.** The page creates four module workers:

   | Worker | Engine |
   |---|---|
   | `piper-worker.js?v=13` | Piper VITS: text → espeak-ng IPA → `phoneme_id_map` → ORT (20 voices: is, ca, kk, cs, de, el, fr, nl, sl, sv, uk) |
   | `supertonic-worker.js?v=5` | Supertonic 3 (Open RAIL-M) — most non-English languages |
   | `xlit-worker.js?v=4` | transliteration before synthesis |
   | (Kokoro path) | `/kokoro/ts/config.json` → transformers.js-style Kokoro-82M |

   Models: `https://media.snipsound.com/{kokoro,piper,phonon,supertonic3}/…`,
   e.g. `piper/fr_FR-mls-medium.onnx` + `.onnx.json`.

3. **The catalog is inline.** 123 `{id, nm, ds, cat, lang?, engine?, url?,
   config?, mb, sr}` literals: 54 Kokoro, 36 Phonon, 33 Piper. `voices` parses
   them (brace-matched, not regex-chopped) and caches to `.cache/voices.json`.

4. **Share links are a real API.** `updateShareURL()` / `applyShareURL()` read
   `?lang=<lang>#v=<voiceId>&speed=<n>&fx=<effect>`. So a voice can be
   preselected without touching the UI — that is how `speak` picks voices.

5. **The page ships QA seams.** Left in for their own headless harnesses:
   `window.__ttsOutSec()` (unrounded output length), `window.__ttsProduceBlob(cb,
   onProg)` (runs the *download* path: effects → `snipEncoder.encode(buffer,
   fmt)` → `(blob, ext)`), `window.__ttsTestSetOutput(buf)`,
   `window.__ttsBuildShare()`. Reusing `__ttsProduceBlob` means the file we save
   is byte-for-byte what clicking **Download** produces, including MP3 ID3
   branding and the 48 kHz Stereo export.

So the client boots the real page headless, drives the same pipeline, and pulls
the encoded file out over CDP:

```
Brave/Chrome --headless=new --remote-debugging-port=0 --remote-allow-origins=*
  → http://127.0.0.1:<port>/json/list → websocket → Runtime.evaluate
  → navigate ?lang=…#v=<id> → set #txt → click #go → wait __ttsOutSec()
  → __ttsProduceBlob() → base64 → write file
```

Two things that bit while building it, in case you extend the script:

* **`--remote-allow-origins=*`** — Chrome ≥111 rejects DevTools WebSockets that
  carry an `Origin` header; without the flag the handshake just hangs.
* **`#go` exists before the app is ready.** It's static HTML; the module only
  renders `#vgrid .voice` and defines the seams after boot. Waiting for `#go`
  gives you a page with zero voices and `__ttsOutSec === undefined`. Wait for
  the grid instead.

---

## Commands

### `voices`

```bash
node snipsound-tts.js voices                  # everything
node snipsound-tts.js voices --lang es        # one language
node snipsound-tts.js voices --engine piper   # kokoro | piper | phonon
node snipsound-tts.js voices --query warm     # search id/name/descriptor
node snipsound-tts.js voices --json
node snipsound-tts.js voices --refresh        # re-scrape instead of using the cache
```

| Flag | Meaning |
|---|---|
| `--lang CODE` | exact language match (`en`, `es`, `fr`, `de`, `is`, `kk`, `ca`, …). Voices without a `lang` field are English. |
| `--engine NAME` | `kokoro` (54), `piper` (33), `phonon` (36) |
| `--query TEXT` | case-insensitive substring over id / name / category / descriptor |
| `--json` | emit the filtered array (id, name, descriptor, category, language, engine, flag, url, config, mb, sampleRate) |
| `--refresh` | re-download the page and rebuild `.cache/voices.json` |

The catalog is scraped from the page's inline JS and cached in
`.cache/voices.json` (`fetchedAt` + `voices`). If the site redesigns, `--refresh`
plus a look at `probe` will show what changed.

**18 languages / 123 voices** as shipped by the page (its `LANGS` menu):

| Code | Language | Voices | Engine(s) |
|---|---|---|---|
| `en` | English | 64 | kokoro 28 (US/UK × F/M), phonon 36 |
| `zh` | Chinese | 8 | kokoro |
| `fr` | French | 7 | kokoro 1, piper 6 |
| `de` | German | 7 | piper |
| `ja` | Japanese | 5 | kokoro |
| `hi` | Hindi | 4 | kokoro |
| `nl` | Dutch | 4 | piper |
| `is` | Icelandic | 4 | piper |
| `es` | Spanish | 3 | kokoro |
| `pt` | Portuguese | 3 | kokoro |
| `uk` | Ukrainian | 3 | piper |
| `kk` | Kazakh | 3 | piper |
| `it` | Italian | 2 | kokoro |
| `ca` | Catalan | 2 | piper |
| `sv` | Swedish | 1 | piper |
| `cs` | Czech | 1 | piper |
| `sl` | Slovenian | 1 | piper |
| `el` | Greek | 1 | piper |

Non-English voices are reached by deep link `?lang=<code>#v=<voiceId>`; English
defaults to `en` and its category chips (`US Female`, `UK Female`, `US Male`,
`UK Male`, `Characters`).

> Parser trap, fixed once already: not every entry is `{id:'…', nm:'…'}` —
> 24 of them start `{id:'…', g:'M', nm:'…'}` (gender first). Anchoring the regex
> on `nm` silently dropped German, Dutch, Swedish, Ukrainian, Greek, Czech,
> Slovenian and 3 French voices.

### `speak`

```bash
node snipsound-tts.js speak "text" [--voice ID] [--lang CODE] [--speed 1.0]
                                   [--format wav|mp3-128|mp3-192|mp3-256|mp3-320|ogg|flac|aac|m4a]
                                   [-o FILE] [--timeout 180] [--json] [--verbose]
```

| Flag | Default | Notes |
|---|---|---|
| `--voice` | `af_heart` | any id from `voices` |
| `--lang` | from catalog | deep-link language (`es`, `fr`, `de`…) |
| `--speed` | site default | 0.5–2.0 |
| `--format` | `wav` | `mp3-192` matches the site's default download |
| `--timeout` | 180 | seconds; first run also downloads the voice model |
| `--browser` | auto | Chrome / Edge / Brave path |
| `--profile` | `.cache/browser` | keeps the downloaded models between runs |

Output name: `snipsound-<voice>-<timestamp>.<ext>` unless `-o` is given.

### `probe`

```bash
node snipsound-tts.js probe --verbose
```

Boots the page and prints what it currently exposes (`#go`, rendered voices,
`#fmt` options, the `__tts*` seams, `snipEncoder`). Run this first whenever the
site ships a redesign — it tells you which assumption broke.

| Flag | Meaning |
|---|---|
| `--browser PATH` | override the auto-detected Chrome/Edge/Brave |
| `--profile DIR` | reuse a profile (keeps model cache warm) |
| `--verbose` | log the boot loop and browser stderr |

---

## For agents / automation

* Data goes to **stdout**, progress to **stderr** → safe to pipe.
* Exit codes: `0` ok, `1` any failure (bad args, unknown voice, page error,
  timeout). The error text is on stderr as `  error: …`.
* Deterministic entry point for a single clip:

```bash
node snipsound-tts.js speak "<text>" --voice af_heart --format mp3-192 --json
```

`--json` shape (speak):

```json
{
  "voice": { "id": "af_heart", "name": "Heart", "engine": "kokoro", "category": "US Female" },
  "language": "en",
  "format": "wav",
  "file": "C:\\...\\snipsound-af_heart-2026-12-01T12-48-56.wav",
  "bytes": 50349,
  "audioSeconds": 1.8,
  "elapsedSeconds": 5.3,
  "status": "Ready …",
  "log": ["grid 11 voices, outSec=function", "text set (33 chars)", "clicked voice card af_heart", "format wav", "clicked Generate", "rendered 1.80s"]
}
```

Use `log` for debugging a failure: it records every driver step up to the point
it stopped. `status` is the site's own status card text.

`--json` shape (voices): a flat array of catalog entries (see the table above).


---

## Real runs

```
$ node snipsound-tts.js speak "Hello from Node. This is SnipSound speaking through a script." --voice af_heart --verbose
  voice   af_heart (kokoro, US Female)
  url     https://snipsound.com/tools/text-to-speech/?lang=en#v=af_heart
  generating (first run downloads the voice model)…
  voice    Heart (kokoro, US Female)
  file     snipsound-af_heart-2026-12-01T12-47-17.wav
  audio    3.25s · 656 KB · wav
  elapsed  86.6s (browser boot + model + synth + encode)
```

| Run | Voice / engine | Format | Audio | Elapsed |
|---|---|---|---|---|
| 1 (cold, model download) | `af_heart` (Kokoro) | wav | 3.25 s | 86.6 s |
| 2 (warm cache) | `af_heart` (Kokoro) | mp3-192 | 3.65 s | 3.8 s |
| 3 | `ef_dora` (Kokoro es) | wav | 1.90 s | 9.8 s |
| 4 | `ph_zoey` (Phonon) | wav | 1.99 s | 21.6 s |

WAV output is 48 kHz, 16-bit, stereo (the site's own export settings). MP3 is
LAME-encoded in-page with the "Made with SnipSound" ID3 tag, exactly like a
manual download.

## Layout

```
snipsound-tts/
├─ snipsound-tts.js     the client (voices / speak / probe)
├─ package.json         marks the folder ESM
└─ .cache/
   ├─ voices.json       scraped catalog (refresh with `voices --refresh`)
   └─ browser/          Chrome profile: keeps Kokoro/Piper/Phonon models cached
```

`.cache/browser` grows to a few hundred MB once several engines are used —
delete it any time; the next run re-downloads.

## Caveats

* Long text is synthesised sentence-by-sentence in the page; the driver waits for
  the whole buffer before encoding, so duration scales with text length.
* Headless uses the WASM path. On very slow machines the first Kokoro load can
  take a minute or two — raise `--timeout`.
* Voices are third-party licensed (Kokoro Apache-2.0, Supertonic 3 Open RAIL-M
  which asks you to disclose AI generation, Piper voices under their dataset
  licenses). The page's **Voice credits** section has the exact credit lines; the
  script does not add them to your output.
* This drives a free, ad/support-funded site in a real browser. Don't turn it
  into a bulk farm; the polite path for volume is downloading the models and
  running Kokoro/Piper locally.
