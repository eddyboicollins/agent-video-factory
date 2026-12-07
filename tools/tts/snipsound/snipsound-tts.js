#!/usr/bin/env node
/**
 * snipsound-tts.js — drive snipsound.com's in-browser TTS from Node
 *
 * Why a driver? Reverse-engineering https://snipsound.com/tools/text-to-speech
 * (see README.md) showed there is no server-side TTS endpoint at all:
 *
 *   - voices are a static catalog inline in the page: 123 objects
 *     {id, nm, ds, cat, lang?, engine?, url?, config?, mb, sr}
 *   - synthesis happens in Web Workers: piper-worker.js (onnxruntime-web +
 *     espeak-ng IPA -> phoneme_id_map -> ORT VITS), supertonic-worker.js,
 *     xlit-worker.js, and a Kokoro path loaded through /kokoro/ts/config.json
 *   - models stream from https://media.snipsound.com/{kokoro,piper,phonon,supertonic3}/
 *   - export goes through window.snipEncoder.encode(audioBuffer, 'mp3-192'|'wav'|...)
 *   - share links are ?lang=<lang>#v=<voiceId>&fx=..&speed=..
 *   - the page deliberately exposes QA seams we can reuse:
 *       window.__ttsOutSec()            -> current output length in seconds
 *       window.__ttsProduceBlob(cb,onP) -> (blob, ext) of the finished render
 *
 * So the script boots the real page in headless Chrome/Brave, sets the text,
 * deep-links the voice, presses Generate, waits for the audio, and pulls the
 * encoded file out of the page. Same engine, same voices, same encoders as a
 * human clicking Download — no model reimplementation, no npm install.
 *
 * Usage:
 *   node snipsound-tts.js voices                 # the real catalog from the page
 *   node snipsound-tts.js voices --lang es       # filter by language/category
 *   node snipsound-tts.js speak "Hello there." --voice af_heart
 *   node snipsound-tts.js speak "..." --voice af_heart --format mp3-192 -o hi.mp3
 *
 * Node >= 22 (global WebSocket + fetch). No dependencies.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PAGE = "https://snipsound.com/tools/text-to-speech/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CACHE = join(dirname(fileURLToPath(import.meta.url)), ".cache");

const FORMATS = ["wav", "mp3-128", "mp3-192", "mp3-256", "mp3-320", "ogg", "flac", "aac", "m4a"];

const HELP = `
snipsound-tts — programmatic TTS from snipsound.com (headless, no deps)

USAGE
  node snipsound-tts.js <command> [options]

COMMANDS
  voices                 List the voice catalog scraped from the page
  speak <text>           Generate speech (default voice: af_heart)
  batch <jobs.json>      Many lines in ONE browser: [{"text","out","voice","speed"}]
  probe                  Open the page headless and report what it exposes (debug)

VOICES OPTIONS (voices only)
  --lang CODE            Filter by language (en, es, fr, de, is, kk, ca, ...)
  --engine NAME          Filter by engine: kokoro | piper | phonon
  --query TEXT           Substring match on id / name / category / descriptor
  --refresh              Re-scrape the page instead of using .cache/voices.json

VOICE OPTIONS (speak only)
  --voice ID             Voice id from \`voices\` (e.g. af_heart, bm_george, ph_zoey)
  --lang CODE            Language code for the deep link (auto from the catalog)
  --speed 1.0            Talking speed 0.5-2.0
  --format FMT           wav | mp3-128 | mp3-192 | mp3-256 | mp3-320 | ogg | flac | aac | m4a
                         (default: wav; mp3-192 is what the site ships by default)

RUNTIME OPTIONS (speak + probe)
  -o, --out FILE         Output path (default snipsound-<voice>-<stamp>.<ext>)
  --timeout SECONDS      Wait for generation (default 180; first run downloads the model)
  --browser PATH         Chrome/Edge/Brave executable (auto-detected otherwise)
  --profile DIR          Browser profile dir (default .cache/browser; keeps the model cached)
  --verbose              Stream the page's console + progress
  --json                 Print a JSON report (voices: the array; speak: a result object)
  -h, --help             This text

EXIT CODES
  0 success · 1 error (bad args, unknown voice, page error, timeout)

AGENT USAGE
  Everything is stdout-only for data (stderr carries progress). Prefer:
    node snipsound-tts.js speak "text" --voice af_heart --format mp3-192 --json
  and read .file from the JSON. No API key, no server, no login.

NOTES
  First run per voice downloads its model (Kokoro ~80MB, Piper voices 20-120MB) into
  the browser profile — later runs reuse it. Headless Chrome needs WASM; no GPU needed.
`;

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = { _: [] };
  const bools = new Set(["verbose", "json", "help", "refresh"]);
  const alias = { o: "out", v: "voice" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") { out.help = true; continue; }
    if (!a.startsWith("-") || a === "-") { out._.push(a); continue; }
    let body = a.replace(/^--?/, "");
    let val;
    const eq = body.indexOf("=");
    if (eq !== -1) { val = body.slice(eq + 1); body = body.slice(0, eq); }
    const key = body.length === 1 ? alias[body] || body : body.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (val === undefined) {
      const next = argv[i + 1];
      if (bools.has(key) || next === undefined || next.startsWith("--")) val = true;
      else { val = next; i++; }
    }
    if (key in out) out[key] = [].concat(out[key], val);
    else out[key] = val;
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

// ---------------------------------------------------------------------------
// Catalog (scraped from the page, same data the UI renders)
// ---------------------------------------------------------------------------

/** Pull every `{id:'...'}` voice literal out of the page's inline JS.
 *  Field order varies (`id, nm, …` vs `id, g, nm, …`), so anchor on id only. */
function parseVoices(html) {
  const out = [];
  const re = /\{id:'([^']+)'/g;
  let m;
  while ((m = re.exec(html))) {
    // walk to the matching brace so nested objects don't truncate us
    let depth = 0, i = m.index;
    for (; i < html.length; i++) {
      const c = html[i];
      if (c === "{") depth++;
      else if (c === "}") { depth--; if (depth === 0) break; }
    }
    const body = html.slice(m.index + 1, i);
    const str = (k) => {
      const mm = body.match(new RegExp(`\\b${k}:'((?:[^'\\\\]|\\\\.)*)'`));
      return mm ? mm[1] : null;
    };
    const num = (k) => {
      const mm = body.match(new RegExp(`\\b${k}:([-\\d.]+)`));
      return mm ? Number(mm[1]) : null;
    };
    const id = str("id");
    if (!id || out.some((v) => v.id === id)) continue;
    out.push({
      id,
      name: str("nm"),
      descriptor: str("ds") || "",
      category: str("cat"),
      language: str("lang"),
      engine: str("engine") || "kokoro",
      flag: str("flag"),
      url: str("url"),
      config: str("config"),
      mb: num("mb"),
      sampleRate: num("sr"),
      gender: str("g"),
      retired: /retired:/.test(body),
    });
  }
  return out;
}

async function loadCatalog({ refresh = false } = {}) {
  await mkdir(CACHE, { recursive: true });
  const cacheFile = join(CACHE, "voices.json");
  if (!refresh && existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(await readFile(cacheFile, "utf8"));
      if (Array.isArray(cached.voices) && cached.voices.length) return cached.voices;
    } catch {}
  }
  const res = await fetch(PAGE, { headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" } });
  if (!res.ok) throw new Error(`cannot read the page: HTTP ${res.status}`);
  const html = await res.text();
  const voices = parseVoices(html);
  if (!voices.length) throw new Error("no voices found in the page — the catalog layout changed");
  await writeFile(cacheFile, JSON.stringify({ fetchedAt: new Date().toISOString(), voices }, null, 2));
  return voices;
}

// ---------------------------------------------------------------------------
// Browser control (Chrome DevTools Protocol over the built-in WebSocket)
// ---------------------------------------------------------------------------

const BROWSER_CANDIDATES = [
  process.env.SNIPSOUND_BROWSER,
  "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

function findBrowser(explicit) {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`browser not found: ${explicit}`);
    return explicit;
  }
  for (const p of BROWSER_CANDIDATES) if (existsSync(p)) return p;
  throw new Error("no Chrome/Edge/Brave found — pass --browser <path>");
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString()); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    };
    ws.onerror = () => {};
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await Promise.race([
      new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = (e) => rej(new Error(`cannot connect to DevTools: ${e?.message || "websocket error"}`));
      }),
      sleep(15_000).then(() => { throw new Error("DevTools websocket handshake timed out (needs --remote-allow-origins=*)"); }),
    ]);
    return new CDP(ws);
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Evaluate an expression in the page and return its value. */
  async eval(expression, { awaitPromise = true, timeoutMs = 600_000 } = {}) {
    const call = this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (!timeoutMs) return call;
    return Promise.race([
      call,
      sleep(timeoutMs).then(() => { throw new Error(`page evaluation timed out after ${timeoutMs / 1000}s`); }),
    ]);
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchBrowser({ browserPath, profileDir, url, verbose }) {
  const bin = findBrowser(browserPath);
  await mkdir(profileDir, { recursive: true });
  const portFile = join(profileDir, "DevToolsActivePort");

  // a stale file from a killed run points at a dead port
  try {
    const [port] = (await readFile(portFile, "utf8")).split("\n");
    const probe = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (!probe?.ok) await rm(portFile, { force: true });
  } catch {}

  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    "--remote-allow-origins=*",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--window-size=1400,1000",
    url,
  ];

  const child = spawn(bin, args, { stdio: verbose ? ["ignore", "pipe", "pipe"] : "ignore", windowsHide: true });
  if (verbose) {
    child.stdout?.on("data", (d) => process.stderr.write(`[browser] ${d}`));
    child.stderr?.on("data", (d) => {
      const s = String(d);
      if (!/DevTools listening|Fontconfig|GPU|Vulkan|dbus/i.test(s)) process.stderr.write(`[browser] ${s}`);
    });
  }

  let port = null;
  for (let i = 0; i < 300; i++) {
    try {
      const txt = await readFile(portFile, "utf8");
      const first = txt.split("\n")[0].trim();
      if (first) { port = Number(first); break; }
    } catch {}
    await sleep(100);
  }
  if (!port) {
    child.kill();
    throw new Error("browser did not expose a DevTools port (headless mode unsupported?)");
  }
  return { child, port, bin };
}

async function waitForPage(port, { timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(200);
  }
  throw new Error("no page target appeared");
}

/** Poll until the app module has actually booted (grid rendered / seams defined). */
async function waitForBoot(cdp, { verbose = false, limit = 600 } = {}) {
  for (let i = 0; i < limit; i++) {
    const { result } = await cdp.eval(
      `({ go: !!document.getElementById('go'), voices: document.querySelectorAll('#vgrid .voice').length, outSec: typeof window.__ttsOutSec })`,
      { awaitPromise: false, timeoutMs: 8000 }
    );
    const v = result?.value || {};
    if (v.voices > 0 || v.outSec === "function") return v;
    if (verbose && i % 25 === 0) process.stderr.write(`[boot] voices=${v.voices ?? "?"} outSec=${v.outSec ?? "?"}\n`);
    await sleep(200);
  }
  return { go: true, voices: 0, outSec: "undefined" };
}

// ---------------------------------------------------------------------------
// The in-page driver
// ---------------------------------------------------------------------------

function driverSource({ text, voice, format, speed, timeoutMs }) {
  return `(async () => {
    const T = ${JSON.stringify(text)};
    const V = ${JSON.stringify(voice)};
    const F = ${JSON.stringify(format)};
    const SP = ${JSON.stringify(speed)};
    const LIMIT = ${Math.floor(timeoutMs / 1000)};
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const $ = (id) => document.getElementById(id);
    const log = [];
    const note = (m) => { log.push(m); };

    // 1. wait for the app to boot
    for (let i = 0; i < 300 && !$('go'); i++) await sleep(100);
    if (!$('go')) throw new Error('page never initialised (#go missing)');

    // 1b. wait for the engine wiring: the grid renders, the export seams appear
    for (let i = 0; i < 600 && document.querySelectorAll('#vgrid .voice').length === 0; i++) await sleep(100);
    note('grid ' + document.querySelectorAll('#vgrid .voice').length + ' voices, outSec=' + (typeof window.__ttsOutSec));

    // 2. text
    const txt = $('txt');
    txt.focus();
    txt.value = T;
    txt.dispatchEvent(new Event('input', { bubbles: true }));
    txt.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(120);
    note('text set (' + T.length + ' chars)');

    // 3. voice — the deep link (#v=<id>) already selected it; click the card if visible
    const card = document.querySelector('#vgrid .voice[data-v="' + V + '"]');
    if (card) { card.click(); note('clicked voice card ' + V); }
    else {
      const sel = document.querySelector('#vgrid .voice.sel');
      note('voice card not visible (selected=' + (sel && sel.getAttribute('data-v')) + ')');
    }
    await sleep(150);

    // 4. speed
    if (SP != null && $('speed')) {
      $('speed').value = String(SP);
      $('speed').dispatchEvent(new Event('input', { bubbles: true }));
      note('speed ' + SP);
    }

    // 5. output format (the download encoder)
    if (F && $('fmt')) {
      $('fmt').value = F;
      $('fmt').dispatchEvent(new Event('change', { bubbles: true }));
      note('format ' + F);
    }

    // 6. generate
    const go = $('go');
    if (go.disabled) {
      await sleep(500);
      if (go.disabled) throw new Error('Generate is disabled: ' + (($('err') && $('err').textContent) || 'unknown reason'));
    }
    go.click();
    note('clicked Generate');

    // 7. wait for the rendered buffer (QA seam first, #otime fallback)
    const outSeconds = () => {
      try { const d = window.__ttsOutSec && window.__ttsOutSec(); if (d && d > 0) return d; } catch (e) {}
      const t = (($('otime') && $('otime').textContent) || '').trim();
      const m = t.match(/(\\d+):(\\d+)/);
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    let seconds = null;
    for (let i = 0; i < LIMIT * 10; i++) {
      const d = outSeconds();
      if (d) { seconds = d; break; }
      const err = ($('err') && $('err').textContent || '').trim();
      if (err && /error|failed|could not|unsupported/i.test(err)) throw new Error(err.slice(0, 300));
      await sleep(100);
    }
    if (!seconds) {
      const err = ($('err') && $('err').textContent || '').trim();
      const st = ($('st') && $('st').textContent || '').trim();
      throw new Error('no audio after ' + LIMIT + 's' + (err ? ' — page error: ' + err.slice(0, 300) : '') + (st ? ' — status: ' + st.slice(0, 200) : ''));
    }
    note('rendered ' + Number(seconds).toFixed(2) + 's');

    // 8. encode exactly like the Download button does
    if (typeof window.__ttsProduceBlob !== 'function') throw new Error('export hook __ttsProduceBlob is gone (site changed)');
    const produce = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('encode timed out')), 180000);
      try {
        window.__ttsProduceBlob((blob, ext) => {
          clearTimeout(timer);
          if (!blob) return resolve(null);
          const fr = new FileReader();
          fr.onload = () => resolve({ b64: String(fr.result).split(',')[1] || '', ext: ext || 'wav', size: blob.size });
          fr.onerror = () => reject(new Error('cannot read blob'));
          fr.readAsDataURL(blob);
        }, () => {});
      } catch (e) { clearTimeout(timer); reject(e); }
    });
    let file = null;
    // the file normally comes within a second of "ready"; 15 s covers a slow page. A sentence that never
    // produces one would otherwise wait the whole line timeout (minutes) for nothing.
    for (let k = 0; k < Math.min(LIMIT * 2, 30) && !file; k++) {
      file = await produce();
      if (!file) { note('blob not ready yet, waiting'); await sleep(500); }
    }
    if (!file) throw new Error('no blob produced');

    const st = ($('statusCard') && $('statusCard').textContent || '').replace(/\\s+/g, ' ').trim();
    return { ...file, seconds, status: st.slice(0, 300), log };
  })()`;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function fmtVoice(v) {
  const bits = [
    v.id.padEnd(26).slice(0, 26),
    (v.name || "").padEnd(10).slice(0, 10),
    (v.category || v.language || "").padEnd(14).slice(0, 14),
    v.engine,
  ];
  if (v.descriptor) bits.push(v.descriptor);
  return "  " + bits.join(" ");
}

async function commandVoices(opts) {
  const voices = await loadCatalog({ refresh: Boolean(opts.refresh) });
  const lang = opts.lang && String(opts.lang).toLowerCase();
  const engine = opts.engine && String(opts.engine).toLowerCase();
  const q = opts.query && String(opts.query).toLowerCase();

  const rows = voices.filter((v) => {
    if (lang && (v.language || "en").toLowerCase() !== lang) return false;
    if (engine && v.engine !== engine) return false;
    if (q && !`${v.id} ${v.name} ${v.category} ${v.descriptor}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (opts.json) {
    process.stdout.write(JSON.stringify(rows, null, 2) + "\n");
    return;
  }
  if (!rows.length) {
    process.stdout.write("  no voices matched\n");
    return;
  }
  const byEngine = rows.reduce((a, v) => ((a[v.engine] = (a[v.engine] || 0) + 1), a), {});
  process.stdout.write(
    `  ${rows.length} voices  (${Object.entries(byEngine).map(([k, n]) => `${k}: ${n}`).join(", ")})\n\n`
  );
  process.stdout.write("  id                         name       category       engine     notes\n");
  for (const v of rows) process.stdout.write(fmtVoice(v) + "\n");
  process.stdout.write(`\n  usage: node snipsound-tts.js speak "text" --voice <id>\n`);
}

async function commandSpeak(opts) {
  const text = opts._.slice(1).join(" ").trim();
  if (!text) throw new Error('speak needs text: node snipsound-tts.js speak "hello there"');

  const voices = await loadCatalog({ refresh: Boolean(opts.refresh) });
  const wantId = opts.voice ? String(opts.voice) : "af_heart";
  const voice =
    voices.find((v) => v.id === wantId) ||
    voices.find((v) => (v.name || "").toLowerCase() === String(wantId).toLowerCase());
  if (!voice) throw new Error(`unknown voice "${wantId}" (run: node snipsound-tts.js voices)`);

  const format = opts.format ? String(opts.format) : "wav";
  if (!FORMATS.includes(format)) throw new Error(`--format must be one of ${FORMATS.join(", ")}`);

  const timeoutMs = Number(opts.timeout ?? 180) * 1000;
  const speed = opts.speed != null ? Number(opts.speed) : null;
  const lang = opts.lang ? String(opts.lang) : voice.language || "en";

  const hash = new URLSearchParams();
  hash.set("v", voice.id);
  if (speed != null) hash.set("speed", String(speed));
  const url = `${PAGE}?lang=${encodeURIComponent(lang)}#${hash.toString()}`;

  const profileDir = resolve(String(opts.profile || join(CACHE, "browser")));
  if (opts.verbose) process.stderr.write(`  voice   ${voice.id} (${voice.engine}, ${voice.category || lang})\n  url     ${url}\n`);

  const { child, port } = await launchBrowser({
    browserPath: opts.browser ? String(opts.browser) : null,
    profileDir,
    url,
    verbose: Boolean(opts.verbose),
  });

  const started = Date.now();
  let cdp;
  let pump = null;
  try {
    const page = await waitForPage(port);
    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable").catch(() => {});

    if (opts.verbose) {
      pump = setInterval(() => {
        for (const e of cdp.events.splice(0)) {
          if (e.method === "Runtime.consoleAPICalled") {
            const args = (e.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
            if (args) process.stderr.write(`[page] ${args}\n`);
          } else if (e.method === "Runtime.exceptionThrown") {
            process.stderr.write(`[page] EXCEPTION ${e.params.exceptionDetails?.text}\n`);
          }
        }
      }, 400);
      pump.unref?.();
    }

    const boot = await waitForBoot(cdp, { verbose: Boolean(opts.verbose) });
    if (!boot.voices && opts.verbose) process.stderr.write("  warning: voice grid never rendered; trying anyway\n");

    if (opts.verbose) process.stderr.write("  generating (first run downloads the voice model)…\n");
    const { result, exceptionDetails } = await cdp.eval(
      driverSource({ text, voice: voice.id, format, speed, timeoutMs }),
      { timeoutMs: timeoutMs + 240_000 }
    );
    if (exceptionDetails) {
      const msg = exceptionDetails.exception?.description || exceptionDetails.text;
      throw new Error(String(msg).split("\n")[0]);
    }
    const value = result?.value;
    if (!value || !value.b64) throw new Error("the page returned no audio data");

    const outPath = resolve(opts.out ? String(opts.out) : `snipsound-${voice.id}-${stamp()}.${value.ext}`);
    await writeFile(outPath, Buffer.from(value.b64, "base64"));
    const info = await stat(outPath);
    const elapsed = (Date.now() - started) / 1000;

    if (opts.json) {
      process.stdout.write(JSON.stringify({
        voice: { id: voice.id, name: voice.name, engine: voice.engine, category: voice.category },
        language: lang,
        format: value.ext,
        file: outPath,
        bytes: info.size,
        audioSeconds: value.seconds ? Number(value.seconds.toFixed(2)) : null,
        elapsedSeconds: Number(elapsed.toFixed(1)),
        status: value.status,
        log: value.log,
      }, null, 2) + "\n");
      return;
    }
    process.stdout.write([
      `  voice    ${voice.name || voice.id} (${voice.engine}, ${voice.category || lang})`,
      `  file     ${outPath}`,
      `  audio    ${value.seconds ? Number(value.seconds).toFixed(2) + "s" : "?"} · ${(info.size / 1024).toFixed(0)} KB · ${value.ext}`,
      `  elapsed  ${elapsed.toFixed(1)}s (browser boot + model + synth + encode)`,
      "",
    ].join("\n"));
  } finally {
    if (pump) clearInterval(pump);
    try { cdp?.close(); } catch {}
    try { child.kill(); } catch {}
  }
}

/**
 * batch <jobs.json> — many lines, ONE browser. jobs.json is
 *   [{ "text": "...", "out": "path.wav", "voice": "af_heart", "speed": 1 }, ...]
 * Prints one line per job: "TTS 3/12 ok 2.41s -> file" (or "TTS 3/12 FAIL <reason>").
 * The page is reloaded per job (cache-busting query) so each take starts clean;
 * the browser, profile and downloaded voice model are reused.
 */
async function commandBatch(opts) {
  const jobsFile = opts._[1];
  if (!jobsFile) throw new Error("batch needs a jobs file: node snipsound-tts.js batch jobs.json");
  const jobs = JSON.parse((await readFile(resolve(String(jobsFile)), "utf8")).replace(/^﻿/, ""));
  if (!Array.isArray(jobs) || !jobs.length) throw new Error("jobs file must be a non-empty JSON array");

  const voices = await loadCatalog({ refresh: Boolean(opts.refresh) });
  const timeoutMs = Number(opts.timeout ?? 180) * 1000;
  const profileDir = resolve(String(opts.profile || join(CACHE, "browser")));
  const urlFor = (job, i) => {
    const voice = voices.find((v) => v.id === (job.voice || "af_heart"));
    if (!voice) throw new Error(`unknown voice "${job.voice}" (run: node snipsound-tts.js voices)`);
    const hash = new URLSearchParams();
    hash.set("v", voice.id);
    if (job.speed != null) hash.set("speed", String(job.speed));
    return { voice, url: `${PAGE}?lang=${encodeURIComponent(job.lang || voice.language || "en")}&take=${i}-${Date.now()}#${hash}` };
  };

  const first = urlFor(jobs[0], 0);
  const { child, port } = await launchBrowser({
    browserPath: opts.browser ? String(opts.browser) : null,
    profileDir,
    url: first.url,
    verbose: Boolean(opts.verbose),
  });

  let cdp;
  let failed = 0;
  try {
    const page = await waitForPage(port);
    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable").catch(() => {});

    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      const label = `TTS ${i + 1}/${jobs.length}`;
      const started = Date.now();
      try {
        const { voice, url } = urlFor(job, i);
        if (i > 0) {
          await cdp.eval("window.__snipStale = true", { awaitPromise: false, timeoutMs: 8000 }).catch(() => {});
          await cdp.send("Page.navigate", { url });
          for (let k = 0; k < 300; k++) {
            const { result } = await cdp
              .eval("window.__snipStale === true", { awaitPromise: false, timeoutMs: 5000 })
              .catch(() => ({ result: { value: true } }));
            if (result?.value === false) break;
            await sleep(100);
          }
        }
        await waitForBoot(cdp, { verbose: Boolean(opts.verbose) });
        const { result, exceptionDetails } = await cdp.eval(
          driverSource({ text: String(job.text), voice: voice.id, format: "wav", speed: job.speed ?? null, timeoutMs }),
          { timeoutMs: timeoutMs + 240_000 }
        );
        if (exceptionDetails) throw new Error(String(exceptionDetails.exception?.description || exceptionDetails.text).split("\n")[0]);
        const value = result?.value;
        if (!value || !value.b64) throw new Error("the page returned no audio data");
        const outPath = resolve(String(job.out));
        await mkdir(dirname(outPath), { recursive: true });
        await writeFile(outPath, Buffer.from(value.b64, "base64"));
        process.stdout.write(`${label} ok ${Number(value.seconds || 0).toFixed(2)}s audio, ${((Date.now() - started) / 1000).toFixed(1)}s -> ${outPath}\n`);
      } catch (err) {
        failed++;
        process.stdout.write(`${label} FAIL ${String(err.message).slice(0, 300)}\n`);
      }
    }
  } finally {
    try { cdp?.close(); } catch {}
    try { child.kill(); } catch {}
  }
  if (failed) process.exitCode = 1;
}

/** Open the page and dump what the seams expose — for when the site changes. */
async function commandProbe(opts) {
  const profileDir = resolve(String(opts.profile || join(CACHE, "browser")));
  const { child, port } = await launchBrowser({
    browserPath: opts.browser ? String(opts.browser) : null,
    profileDir,
    url: PAGE,
    verbose: Boolean(opts.verbose),
  });
  let cdp;
  try {
    const page = await waitForPage(port);
    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    const boot = await waitForBoot(cdp, { verbose: Boolean(opts.verbose) });
    const { result } = await cdp.eval(`(() => ({
      title: document.title,
      hasGo: !!document.getElementById('go'),
      bootReport: ${JSON.stringify(boot)},
      voicesRendered: document.querySelectorAll('#vgrid .voice').length,
      formats: Array.from(document.querySelectorAll('#fmt option')).map(o => o.value),
      seams: Object.keys(window).filter(k => /^__(tts|snip)/.test(k)).sort(),
      produceBlob: typeof window.__ttsProduceBlob,
      outSec: typeof window.__ttsOutSec,
      encoder: typeof window.snipEncoder,
    }))()`, { awaitPromise: false });
    process.stdout.write(JSON.stringify(result?.value ?? result, null, 2) + "\n");
  } finally {
    try { cdp?.close(); } catch {}
    try { child.kill(); } catch {}
  }
}

// ---------------------------------------------------------------------------

const opts = parseArgs(process.argv.slice(2));
const command = opts._[0];

try {
  if (!command || opts.help || command === "help") {
    process.stdout.write(HELP);
  } else if (command === "voices") {
    await commandVoices(opts);
  } else if (command === "speak") {
    await commandSpeak(opts);
  } else if (command === "batch") {
    await commandBatch(opts);
  } else if (command === "probe") {
    await commandProbe(opts);
  } else {
    process.stderr.write(`  unknown command "${command}"\n${HELP}`);
    process.exitCode = 1;
  }
} catch (err) {
  process.stderr.write(`\n  error: ${err.message}\n`);
  process.exitCode = 1;
}

// a spawned browser or an open websocket can keep the loop alive; exit once done
setTimeout(() => process.exit(process.exitCode || 0), 100).unref?.();
