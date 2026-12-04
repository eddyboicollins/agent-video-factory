#!/usr/bin/env node
/**
 * qwen3-tts.js — zero-dependency client for the Qwen/Qwen3-TTS Hugging Face Space
 *
 * Reverse-engineered from the live app (see README.md for the evidence chain):
 *
 *   GET  /config                                   Gradio 5.33 graph: api_names, fn_index, trigger_id
 *   GET  /gradio_api/queue/data?session_hash=<h>   SSE stream for a session
 *   POST /gradio_api/queue/join                    {data, event_data, fn_index, trigger_id, session_hash}
 *        -> {"event_id":"..."}
 *   SSE  msg: estimation -> process_starts -> process_completed {output:{data:[audio,status]}}
 *   POST /gradio_api/upload?upload_id=<h>          multipart "files" -> ["/tmp/gradio/..."]  (voice clone)
 *   GET  /gradio_api/file=<path>                   the produced audio bytes
 *
 * NOT /gradio_api/call/<api>/<event> — that shortcut answers "404: Session not found"
 * unless a session was registered on this replica through /queue/data.
 *
 * ZeroGPU: anonymous quota is per IP and tiny/exhaustable. Pass --token (or set
 * HF_TOKEN) so generations run on your account's quota.
 *
 * Usage:
 *   node qwen3-tts.js speak  "Hello there." --speaker Ryan --instruct "cheerful"
 *   node qwen3-tts.js design "I told you it was empty!" --voice "panicked whisper"
 *   node qwen3-tts.js clone  "Read this in my voice." --ref me.wav --ref-text "exact words"
 *   node qwen3-tts.js config | list | attach <event_id>
 */

import { writeFile, readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const SPACE = (process.env.QWEN_TTS_SPACE || "https://qwen-qwen3-tts.hf.space").replace(/\/+$/, "");
const API = `${SPACE}/gradio_api`;

const SPEAKERS = ["Aiden", "Dylan", "Eric", "Ono_anna", "Ryan", "Serena", "Sohee", "Uncle_fu", "Vivian"];
const LANGUAGES = ["Auto", "Chinese", "English", "Japanese", "Korean", "French", "German", "Spanish", "Portuguese", "Russian"];
const MODELS = ["1.7B", "0.6B"];

// fn_index / trigger_id as published by /config; refreshed at runtime when possible.
const FALLBACK_ENDPOINTS = {
  generate_voice_design: { fnIndex: 0, triggerId: 10 },
  generate_voice_clone: { fnIndex: 1, triggerId: 30 },
  generate_custom_voice: { fnIndex: 2, triggerId: 49 },
};

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `
qwen3-tts — talk to the Qwen/Qwen3-TTS Space programmatically (no deps)

USAGE
  node qwen3-tts.js <command> [options]

COMMANDS
  speak <text>       Predefined speaker (CustomVoice)
  design <text>      Voice from a natural-language description (VoiceDesign, 1.7B)
  clone <text>       Clone a voice from reference audio (Base)
  attach <id>        Re-attach to an event_id and read its result
  config             Show endpoints discovered from /config
  list               Show speakers, languages, model sizes

OPTIONS
  --speaker NAME          ${SPEAKERS.join(", ")}
  --language NAME         ${LANGUAGES.join(", ")}   (default: English / Auto)
  --instruct TEXT         Style instruction (speak), e.g. "speak slowly and warmly"
  --voice TEXT            Voice description (design), e.g. "breathy, nervous young man"
  --ref FILE              Reference audio to clone (clone)
  --ref-text TEXT         Transcript of the reference audio (clone)
  --xvector               Use x-vector only — no transcript needed, lower quality (clone)
  --model 1.7B|0.6B       Model size (default 1.7B)
  -o, --out FILE          Output path (default qwen3-tts-<mode>-<timestamp>.wav)
  --timeout SECONDS       Give up after N seconds (default 300; ZeroGPU queues)
  --token HF_TOKEN        Hugging Face token — needed for ZeroGPU quota
  --session HASH          Reuse a session hash
  --json                  Print the raw result instead of a report
  --quiet                 Only print the output path

EXAMPLES
  node qwen3-tts.js speak "Hello from Node." --speaker Serena
  HF_TOKEN=hf_xxx node qwen3-tts.js design "It was empty!" --voice "manic whisper"

NOTE
  The Space runs on ZeroGPU. Anonymous IPs get a small quota and, once it is
  gone, every call fails with "ZeroGPU quota exceeded". A token fixes that.
`;

function parseArgs(argv) {
  const out = { _: [] };
  const booleans = new Set(["xvector", "json", "quiet", "help"]);
  const aliases = { o: "out" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") { out.help = true; continue; }
    if (!a.startsWith("-") || a === "-") { out._.push(a); continue; }
    let body = a.replace(/^--?/, "");
    let val;
    const eq = body.indexOf("=");
    if (eq !== -1) { val = body.slice(eq + 1); body = body.slice(0, eq); }
    const key = body.length === 1 ? aliases[body] || body : body.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (val === undefined) {
      const next = argv[i + 1];
      if (booleans.has(key) || next === undefined || next.startsWith("--")) val = true;
      else { val = next; i++; }
    }
    if (key in out) out[key] = [].concat(out[key], val);
    else out[key] = val;
  }
  return out;
}

const first = (v) => (Array.isArray(v) ? v[v.length - 1] : v);

function tokenOf(opts) {
  return first(opts.token) || process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || process.env.QWEN_TTS_TOKEN || null;
}

function headers(opts, extra = {}) {
  const h = {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "accept-language": "en-US,en;q=0.9",
    origin: SPACE,
    referer: `${SPACE}/`,
    ...extra,
  };
  const token = tokenOf(opts);
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

// ---------------------------------------------------------------------------
// Config discovery
// ---------------------------------------------------------------------------

let cachedConfig = null;

async function getConfig(opts = {}) {
  if (cachedConfig) return cachedConfig;
  const res = await fetch(`${SPACE}/config`, { headers: headers(opts), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`cannot read /config: HTTP ${res.status}`);
  cachedConfig = await res.json();
  return cachedConfig;
}

/** Resolve an api_name to the numeric fn_index/trigger_id the queue expects. */
async function resolveEndpoint(apiName, opts = {}) {
  try {
    const cfg = await getConfig(opts);
    const dep = (cfg.dependencies || []).find((d) => d.api_name === apiName);
    if (dep && Array.isArray(dep.targets) && dep.targets.length) {
      return { fnIndex: dep.id, triggerId: dep.targets[0][0], queue: dep.queue, component: dep.targets[0][1] };
    }
    if (dep) return { fnIndex: dep.id, triggerId: FALLBACK_ENDPOINTS[apiName]?.triggerId, queue: dep.queue };
  } catch {
    /* fall through to the baked-in table */
  }
  const fb = FALLBACK_ENDPOINTS[apiName];
  if (!fb) throw new Error(`unknown api_name ${apiName}`);
  return { ...fb, queue: true };
}

// ---------------------------------------------------------------------------
// Queue transport
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randHash = () => Math.random().toString(36).slice(2, 13);

/**
 * Submit a job through the same queue the web client uses.
 * Opens the session SSE stream first, then joins, so no event can be missed.
 */
async function callJob(apiName, data, opts = {}) {
  const timeoutMs = Number(first(opts.timeout) ?? 300) * 1000;
  const started = Date.now();
  const deadline = started + timeoutMs;
  const quiet = Boolean(opts.quiet);
  const session = first(opts.session) || randHash();
  const { fnIndex, triggerId } = await resolveEndpoint(apiName, opts);

  // 1. Join the queue (the server buffers events until a stream connects, which
  //    is what the browser does: join -> queue/data).
  const join = await fetch(`${API}/queue/join`, {
    method: "POST",
    headers: headers(opts, { "content-type": "application/json" }),
    body: JSON.stringify({ data, event_data: null, fn_index: fnIndex, trigger_id: triggerId, session_hash: session }),
    signal: AbortSignal.timeout(60_000),
  });
  const joinText = await join.text();
  if (!join.ok) throw new Error(`queue join failed: HTTP ${join.status} ${joinText.slice(0, 300)}`);
  let eventId;
  try { eventId = JSON.parse(joinText).event_id; } catch {
    throw new Error(`unexpected join response: ${joinText.slice(0, 200)}`);
  }
  if (!quiet) process.stderr.write(`  queued ${apiName} (fn_index ${fnIndex}, event ${eventId})\n`);

  // 2. Open the session stream and read our event.
  const sse = await fetch(`${API}/queue/data?session_hash=${encodeURIComponent(session)}`, {
    headers: headers(opts, { accept: "text/event-stream", "cache-control": "no-cache" }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!sse.ok || !sse.body) throw new Error(`cannot open queue stream: HTTP ${sse.status} ${(await sse.text()).slice(0, 200)}`);

  // 3. Read events until ours completes.
  const reader = sse.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const seen = [];
  let result = null;
  let dots = 0;

  const tick = (label) => {
    if (quiet) return;
    const s = ((Date.now() - started) / 1000).toFixed(0);
    process.stderr.write(`\r  ${".".repeat((dots++ % 3) + 1).padEnd(3)} ${label} ${s}s   `);
  };
  tick("waiting");

  const finish = async () => { try { await reader.cancel(); } catch {} };

  try {
    for (;;) {
      if (Date.now() > deadline) {
        throw new Error(`timed out after ${timeoutMs / 1000}s — the job may still finish (attach ${eventId})`);
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let cut;
      while ((cut = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const dataLines = block
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).replace(/^ /, ""));
        if (!dataLines.length) continue;
        const payload = dataLines.join("\n");
        if (!payload || payload === "[DONE]") continue;

        let msg;
        try { msg = JSON.parse(payload); } catch { continue; }
        seen.push(msg.msg || "?");

        if (msg.event_id && msg.event_id !== eventId) continue; // another job in this session

        if (msg.msg === "estimation") {
          tick(`queued #${msg.rank ?? "?"} of ${msg.queue_size ?? "?"}, eta ${Math.round(msg.rank_eta ?? 0)}s`);
        } else if (msg.msg === "process_starts") {
          tick(`generating`);
        } else if (msg.msg === "process_generating") {
          tick("generating");
        } else if (msg.msg === "process_completed") {
          if (msg.success === false) {
            const detail = msg.output?.error || msg.title || "unknown error";
            throw new Error(`${msg.title || "generation failed"}: ${detail}`);
          }
          result = msg;
          break;
        } else if (msg.msg === "close_stream") {
          break;
        }
      }
      if (result) break;
    }
  } finally {
    if (!quiet) process.stderr.write(`\r${" ".repeat(30)}\r`);
    await finish();
  }

  if (!result) throw new Error(`stream closed with no result (event ${eventId}); try: attach ${eventId}`);
  return { eventId, output: result.output, data: result.output?.data ?? [], ms: Date.now() - started, events: seen };
}

/** Re-attach to an existing event in a fresh session stream (best effort). */
async function attachJob(eventId, opts = {}) {
  const session = first(opts.session) || randHash();
  const timeoutMs = Number(first(opts.timeout) ?? 300) * 1000;
  const started = Date.now();
  const res = await fetch(`${API}/queue/data?session_hash=${encodeURIComponent(session)}`, {
    headers: headers(opts, { accept: "text/event-stream" }),
    signal: AbortSignal.timeout(Math.min(timeoutMs, 30_000)),
  });
  const text = await res.text();
  for (const block of text.split("\n\n")) {
    const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("");
    if (!data?.startsWith("{")) continue;
    try {
      const msg = JSON.parse(data);
      if (msg.msg === "process_completed" && (!eventId || msg.event_id === eventId)) {
        return { eventId: msg.event_id, data: msg.output?.data ?? [], output: msg.output, ms: Date.now() - started };
      }
    } catch {}
  }
  throw new Error("no completed result seen on that event (it may belong to another session)");
}

/** Upload a local file (for voice cloning); returns the server-side path. */
async function uploadFile(file, opts = {}) {
  const abs = resolve(file);
  const buf = await readFile(abs);
  const form = new FormData();
  form.append("files", new Blob([buf]), basename(abs));
  const res = await fetch(`${API}/upload?upload_id=${randomUUID().replace(/-/g, "")}`, {
    method: "POST",
    headers: headers(opts),
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`upload failed: HTTP ${res.status} ${text.slice(0, 300)}`);
  const paths = JSON.parse(text);
  if (!Array.isArray(paths) || !paths.length) throw new Error(`upload returned no path: ${text.slice(0, 200)}`);
  return { path: paths[0], name: basename(abs), size: buf.length };
}

function fileUrl(value) {
  const raw = typeof value === "string" ? value : value?.url || value?.path;
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("/gradio_api/") || raw.startsWith("/file=")) return SPACE + raw;
  if (raw.startsWith("/")) return `${API}/file=${raw}`;
  return `${SPACE}/${raw}`;
}

async function downloadAudio(value, outPath, opts = {}) {
  const url = fileUrl(value);
  if (!url) throw new Error("result contained no audio file");
  const res = await fetch(url, { headers: headers(opts), signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status} ${url}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await writeFile(outPath, bytes);
  return { url, bytes: bytes.length, path: outPath };
}

function wavInfo(buf) {
  try {
    if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
    let off = 12;
    let fmt = null;
    while (off + 8 <= buf.length) {
      const id = buf.toString("ascii", off, off + 4);
      const size = buf.readUInt32LE(off + 4);
      if (id === "fmt ") {
        fmt = { channels: buf.readUInt16LE(off + 10), sampleRate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
      }
      if (id === "data") {
        const dataSize = Math.min(size, buf.length - off - 8);
        const frame = ((fmt?.bits || 16) / 8) * (fmt?.channels || 1);
        return { ...fmt, duration: fmt?.sampleRate ? dataSize / (frame * fmt.sampleRate) : null, dataBytes: dataSize };
      }
      off += 8 + size + (size % 2);
    }
  } catch {}
  return null;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const defaultOut = (mode, format = "wav") => `qwen3-tts-${mode}-${stamp()}.${format}`;

async function run(mode, opts) {
  const text = opts._.slice(1).join(" ").trim();
  if (!text) throw new Error(`${mode} needs text: node qwen3-tts.js ${mode} "hello there"`);

  const language = first(opts.language) || (mode === "speak" ? "English" : "Auto");
  const model = first(opts.model) || "1.7B";
  if (!MODELS.includes(model)) throw new Error(`--model must be one of ${MODELS.join(", ")}`);
  if (!LANGUAGES.includes(language)) throw new Error(`--language must be one of ${LANGUAGES.join(", ")}`);

  const outPath = resolve(first(opts.out) || defaultOut(mode));
  let apiName;
  let data;

  if (mode === "speak") {
    const speaker = first(opts.speaker) || "Ryan";
    if (!SPEAKERS.includes(speaker)) throw new Error(`--speaker must be one of ${SPEAKERS.join(", ")}`);
    apiName = "generate_custom_voice";
    data = [text, language, speaker, first(opts.instruct) || "", model];
  } else if (mode === "design") {
    const voice = first(opts.voice) || first(opts.instruct);
    if (!voice) throw new Error('design needs a description: --voice "a nervous young man, whispering"');
    apiName = "generate_voice_design";
    data = [text, language, voice];
  } else if (mode === "clone") {
    const ref = first(opts.ref);
    if (!ref) throw new Error("clone needs --ref path/to/audio.wav");
    const up = await uploadFile(ref, opts);
    if (!opts.quiet) process.stderr.write(`  uploaded ${up.name} (${up.size} bytes)\n`);
    apiName = "generate_voice_clone";
    data = [
      { path: up.path, orig_name: up.name, size: up.size, meta: { _type: "gradio.FileData" } },
      first(opts.refText) || "",
      text,
      language,
      Boolean(opts.xvector),
      model,
    ];
  } else {
    throw new Error(`unknown command "${mode}"`);
  }

  const job = await callJob(apiName, data, opts);
  const [audio, status] = job.data;
  if (!audio) throw new Error(`no audio returned. status: ${status ?? "(none)"}`);
  if (!first(opts.out) && audio?.orig_name?.match(/\.(flac|mp3|ogg|m4a)$/i)) {
    // keep the server's container if we picked the name ourselves
  }

  const saved = await downloadAudio(audio, outPath, opts);
  const buf = await readFile(outPath);
  const info = wavInfo(buf);

  if (opts.json) {
    process.stdout.write(JSON.stringify({
      api: apiName, status, eventId: job.eventId, elapsedMs: job.ms,
      file: saved.path, bytes: saved.bytes, audio: info, url: saved.url, mime: audio?.mime_type ?? null,
    }, null, 2) + "\n");
    return;
  }
  if (opts.quiet) {
    process.stdout.write(saved.path + "\n");
    return;
  }
  process.stdout.write([
    `  status   ${status ?? ""}`,
    `  file     ${saved.path}`,
    `  audio    ${info ? `${info.sampleRate} Hz · ${info.channels} ch · ${info.bits} bit · ${info.duration?.toFixed(2)}s` : `${(saved.bytes / 1024).toFixed(0)} KB`}`,
    `  size     ${(saved.bytes / 1024).toFixed(0)} KB`,
    `  elapsed  ${(job.ms / 1000).toFixed(1)}s (queue + synth)`,
    `  event    ${job.eventId}`,
  ].join("\n") + "\n");
}

async function showConfig() {
  const cfg = await getConfig({});
  const byId = new Map((cfg.components || []).map((c) => [c.id, c]));
  const label = (id) => byId.get(id)?.props?.label || byId.get(id)?.type || `#${id}`;
  const endpoints = (cfg.dependencies || [])
    .filter((d) => d.api_name)
    .map((d) => ({
      api_name: d.api_name,
      fn_index: d.id,
      trigger_id: d.targets?.[0]?.[0] ?? null,
      inputs: (d.inputs || []).map(label),
      outputs: (d.outputs || []).map(label),
    }));

  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify({ space: cfg.space_id, gradio: cfg.version, protocol: cfg.protocol, endpoints }, null, 2) + "\n");
    return;
  }
  process.stdout.write(`  space      ${cfg.space_id}\n  gradio     ${cfg.version}\n  protocol   ${cfg.protocol}\n  api        ${cfg.api_prefix}\n\n`);
  for (const e of endpoints) {
    process.stdout.write(`  ${e.api_name}   (fn_index ${e.fn_index}, trigger_id ${e.trigger_id})\n`);
    e.inputs.forEach((i, n) => process.stdout.write(`    ${n}: ${i}\n`));
    process.stdout.write(`    -> ${e.outputs.join(" + ")}\n\n`);
  }
  process.stdout.write(`  quota      ${tokenOf({}) ? "token provided" : "anonymous (ZeroGPU quota may be exhausted)"}\n`);
}

async function showList() {
  process.stdout.write([
    `  speakers  ${SPEAKERS.join(", ")}`,
    `  languages ${LANGUAGES.join(", ")}`,
    `  models    ${MODELS.join(", ")}`,
    "",
  ].join("\n") + "\n");
}

// ---------------------------------------------------------------------------

const opts = parseArgs(process.argv.slice(2));
const command = opts._[0];

try {
  if (!command || opts.help || command === "help") {
    process.stdout.write(HELP);
  } else if (command === "config") {
    await showConfig();
  } else if (command === "list") {
    await showList();
  } else if (command === "attach") {
    const id = opts._[1];
    if (!id) throw new Error("attach needs an event id");
    const job = await attachJob(id, opts);
    process.stdout.write(JSON.stringify(job.data, null, 2) + "\n");
  } else if (["speak", "design", "clone"].includes(command)) {
    await run(command, opts);
  } else {
    process.stderr.write(`  unknown command "${command}"\n${HELP}`);
    process.exitCode = 1;
  }
} catch (err) {
  const msg = String(err.message || err);
  process.stderr.write(`\n  error: ${msg}\n`);
  if (/ZeroGPU quota/i.test(msg)) {
    process.stderr.write(
      "  hint: anonymous quota is per IP. Pass --token hf_xxx or set HF_TOKEN\n" +
      "        (free account: https://huggingface.co/settings/tokens)\n"
    );
  }
  process.exitCode = 1;
}
