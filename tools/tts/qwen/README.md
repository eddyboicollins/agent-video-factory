# qwen-tts — programmatic client for `Qwen/Qwen3-TTS`

Zero-dependency Node client that drives the **Qwen3-TTS Hugging Face Space** the
same way its web UI does. Three modes: predefined speaker (`speak`), voice from a
description (`design`), voice cloning (`clone`).

```bash
node qwen3-tts.js speak "Hello from Node." --speaker Serena
node qwen3-tts.js design "It was empty!" --voice "manic whisper, panicking"
node qwen3-tts.js clone "Read this in my voice." --ref me.wav --ref-text "the words in the clip"
```

Node 18+. No `npm install`.

---

## How it was found (REA-style recon)

The task was to talk to the Space *programmatically*, so the work was: read the
app, not the docs. Evidence chain, in order:

**1. The Space is a Gradio 5.33 app.**
`GET https://qwen-qwen3-tts.hf.space/config` returns the whole app graph:
`api_prefix: /gradio_api`, `protocol: sse_v3`, every component (with the exact
labels and ids), and every dependency with its `api_name`, numeric `id`
(= `fn_index`) and `targets` (= the button that triggers it).

```
generate_voice_design  fn_index 0  trigger_id 10
  in : text, language, voice_description            -> out: audio, status
generate_voice_clone   fn_index 1  trigger_id 30
  in : ref_audio, ref_text, target_text, language, xvector_only, model_size -> out: audio, status
generate_custom_voice  fn_index 2  trigger_id 49
  in : text, language, speaker, instruct, model_size -> out: audio, status
```

**2. The app source confirms the semantics.**
`https://huggingface.co/spaces/Qwen/Qwen3-TTS/raw/main/app.py` shows the handler
signatures (`generate_custom_voice(text, language, speaker, instruct, model_size)`),
the speaker list, the language list, `model_size ∈ {0.6B, 1.7B}`, and that the
audio output is `(sr, wav)` — i.e. a numpy tuple Gradio turns into a WAV file.

**3. The browser's own traffic gives the wire protocol.**
Opening the Space in the in-app browser and clicking *Generate* produced exactly
two calls (read from the network log):

```
POST /gradio_api/queue/join
{"data":[...], "event_data":null, "fn_index":0, "trigger_id":10,
 "session_hash":"7luzdbugdzl"}
-> {"event_id":"f80230a5..."}

GET  /gradio_api/queue/data?session_hash=7luzdbugdzl
data: {"msg":"estimation","event_id":"...","rank":0,"queue_size":1,"rank_eta":17.7}
data: {"msg":"process_starts","event_id":"...","eta":17.7}
data: {"msg":"process_completed","event_id":"...",
       "output":{"data":[{"path":"/tmp/gradio/.../audio.wav","url":"..."},"status text"],
                 "success":true},"success":true}
data: {"msg":"close_stream","event_id":null}
```

**4. Two traps, both confirmed by experiment.**

* `POST /gradio_api/call/<api_name>` + `GET /gradio_api/call/<api>/<event_id>`
  (the shortcut in Gradio's own docs) answers **`404: Session not found.`** on
  this Space. The session only exists once `/queue/data` has been registered on
  the serving replica. So the script uses `queue/join` + `queue/data`.
* Order matters the other way than you would guess: **join first, then open the
  stream**. Opening the stream first makes it close immediately with no events.
  The server buffers a queued job's events until a client connects, so
  join-then-connect loses nothing.

**5. ZeroGPU is the real gate.**
Every generation runs under `@spaces.GPU(duration=60)`. The Space charges that
against a per-identity quota, and an exhausted quota arrives as an *in-stream
error*, not an HTTP error:

```
msg: process_completed, success:false,
title: "ZeroGPU quota exceeded",
output.error: "You have exceeded your ZeroGPU quota (90s requested vs. 0s left).
              Authenticate with a Hugging Face token for more quota"
```

Hence `--token` / `HF_TOKEN`. Without a token, an IP with no quota left cannot
generate at all — the client surfaces the message and the hint instead of hanging.

---

## Usage

```
node qwen3-tts.js speak  <text>   [--speaker NAME] [--instruct TEXT] [--language L] [--model 1.7B|0.6B]
node qwen3-tts.js design <text>   --voice "description" [--language L]
node qwen3-tts.js clone  <text>   --ref FILE [--ref-text TEXT] [--xvector] [--model ...]
node qwen3-tts.js config          # endpoints, fn_index/trigger_id, protocol
node qwen3-tts.js list            # speakers / languages / models
node qwen3-tts.js attach <event_id>
```

| Flag | Meaning |
|---|---|
| `--speaker` | `Aiden, Dylan, Eric, Ono_anna, Ryan, Serena, Sohee, Uncle_fu, Vivian` |
| `--language` | `Auto, Chinese, English, Japanese, Korean, French, German, Spanish, Portuguese, Russian` |
| `--instruct` | free-text style direction (`speak`) |
| `--voice` | free-text voice description (`design`) |
| `--ref`, `--ref-text` | reference clip + its transcript (`clone`) |
| `--xvector` | skip the transcript, lower quality (`clone`) |
| `--model` | `1.7B` (default) or `0.6B` |
| `-o, --out` | output path (default `qwen3-tts-<mode>-<time>.wav`) |
| `--timeout` | seconds to wait in the queue (default 300) |
| `--token` | HF token for ZeroGPU quota (or set `HF_TOKEN`) |
| `--json`, `--quiet` | machine-readable report / print only the path |
| `--session HASH` | reuse a queue session hash |

Output is resolved from the Gradio file descriptor (`/gradio_api/file=...`),
saved to disk, then its WAV header is parsed to report sample rate, channels,
bit depth and duration.

## Voice cloning flow

1. `POST /gradio_api/upload?upload_id=<rand>` — multipart field `files` → `["/tmp/gradio/.../me.wav"]`
2. pass the returned path back as
   `{"path": "/tmp/gradio/.../me.wav", "orig_name": "me.wav", "meta": {"_type": "gradio.FileData"}}`
3. `fn_index 1`, `trigger_id 30`, then the usual join + stream.

## Files

| File | Purpose |
|---|---|
| `qwen3-tts.js` | the client |
| `probe.mjs` | raw protocol dump (`node probe.mjs join-first\|stream-first`), for when the Space changes |
| `package.json` | marks the folder ESM |

## Notes

* The Space can sleep. The first `join` then takes longer; `--timeout 600` helps.
* `90s requested` is the Space's own accounting, not your text length.
* Speaker/语言 lists can change upstream — run `config` / `list`, or re-read
  `/config`, before trusting them in automation.
* Model sizes are `0.6B`/`1.7B`; `design` is 1.7B only (the app ignores other values).
* Be a good citizen: the Space is free infrastructure with a hard GPU budget.
