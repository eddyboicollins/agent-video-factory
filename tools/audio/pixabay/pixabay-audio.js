#!/usr/bin/env node
/**
 * pixabay-audio.js — scrape pixabay.com sound effects / music
 *
 * Why a browser: pixabay.com serves its HTML behind Cloudflare, and their
 * official API (pixabay.com/api) covers images and videos only — there is no
 * audio endpoint. So the data has to come from the pages themselves, fetched
 * from a CF-cleared context.
 *
 * What a page gives us (verified against the live DOM):
 *   /sound-effects/search/<query>/          result cards
 *     <a href="/sound-effects/<slug>-<id>/" class="title--…">Title</a>
 *     <a href="/users/<name>-<id>/">Author</a>
 *     <img src="https://cdn.pixabay.com/audio/<yy>/<mm>/<dd>/<file>_200x200.png">
 *     tag links: /sound-effects/search/<tag>/
 *   /sound-effects/<slug>-<id>/             item page
 *     https://cdn.pixabay.com/download/audio/<yy>/<mm>/<dd>/audio_<hash>.mp3?filename=…
 *     duration as m:ss, tags, author
 *   /sound-effects/<id>/waveform.json       SVG peaks (not needed for metadata)
 *
 * Usage:
 *   node pixabay-audio.js search "rain" --limit 12
 *   node pixabay-audio.js search "whoosh" --limit 20 --details --out whoosh.jsonl
 *   node pixabay-audio.js search "birds" --limit 5 --download ./sfx
 *   node pixabay-audio.js item https://pixabay.com/sound-effects/nature-calming-rain-257596/
 *
 * Node >= 22 (built-in WebSocket). No npm install.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile, rm, rename, readdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const CACHE = resolve(".cache");
const ORIGIN = "https://pixabay.com";

const HELP = `
pixabay-audio — scrape Pixabay sound effects + music (no API key, no official audio API)

USAGE
  node pixabay-audio.js <command> [options]

COMMANDS
  search <query>        Search sound effects (default) or music
  item <url|id>         Full metadata for one asset

OPTIONS
  --type sfx|music      Sound effects (default) or music
  --limit N             Stop after N assets (default 20)
  --max-pages N         Page cap (default 10)
  --order VALUE         most-relevant (default) | latest | most-downloaded
  --details             Fetch each item page for duration, download URL, tags (slower)
  --min-duration SEC    Filter by duration (needs --details)
  --max-duration SEC
  --download DIR        Download the mp3s into DIR
  -o, --out FILE        Write .jsonl / .json / .csv
  --json                Print JSON to stdout
  --interval MS         Pause between item requests (default 400)
  --browser PATH        Chrome/Edge/Brave (auto-detected)
  --profile DIR         Browser profile (default .cache/browser)
  --headless            Try headless (Cloudflare usually blocks it)
  --verbose             Show progress

EXIT CODES
  0 success · 1 error

NOTE
  Pixabay's own API has no audio endpoint and their terms ask for no systematic
  mass downloads — keep --limit sane and cache what you fetch.
`;

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = { _: [] };
  const bools = new Set(["json", "verbose", "help", "details", "headless"]);
  const alias = { o: "out" };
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
const first = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

// ---------------------------------------------------------------------------
// Browser + CDP
// ---------------------------------------------------------------------------

const BROWSER_CANDIDATES = [
  process.env.PIXABAY_BROWSER,
  "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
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
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString()); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else res(msg.result);
      }
    };
    ws.onerror = () => {};
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await Promise.race([
      new Promise((res, rej) => {
        ws.onopen = res;
        ws.onerror = (e) => rej(new Error(`cannot connect to DevTools: ${e?.message || "ws error"}`));
      }),
      sleep(15_000).then(() => { throw new Error("DevTools handshake timed out"); }),
    ]);
    return new CDP(ws);
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve_, reject) => {
      this.pending.set(id, { resolve: resolve_, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, { awaitPromise = true, timeoutMs = 180_000 } = {}) {
    const call = this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (!timeoutMs) return call;
    return Promise.race([call, sleep(timeoutMs).then(() => { throw new Error(`page eval timed out (${timeoutMs / 1000}s)`); })]);
  }

  close() { try { this.ws.close(); } catch {} }
}

async function launchBrowser({ browserPath, profileDir, headless, verbose }) {
  const bin = findBrowser(browserPath);
  await mkdir(profileDir, { recursive: true });
  const portFile = join(profileDir, "DevToolsActivePort");
  try {
    const [port] = (await readFile(portFile, "utf8")).split("\n");
    const probe = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (!probe?.ok) await rm(portFile, { force: true });
  } catch {}

  const args = [
    ...(headless ? ["--headless=new"] : []),
    "--remote-debugging-port=0",
    "--remote-allow-origins=*",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-blink-features=AutomationControlled",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--window-size=1400,1000",
    `${ORIGIN}/sound-effects/`,
  ];
  const child = spawn(bin, args, { stdio: verbose ? ["ignore", "pipe", "pipe"] : "ignore", windowsHide: headless });
  if (verbose) {
    child.stderr?.on("data", (d) => {
      const s = String(d);
      if (!/DevTools listening|Fontconfig|GPU|Vulkan|dbus/i.test(s)) process.stderr.write(`[browser] ${s}`);
    });
  }

  let port = null;
  for (let i = 0; i < 300; i++) {
    try {
      const p = (await readFile(portFile, "utf8")).split("\n")[0].trim();
      if (p) { port = Number(p); break; }
    } catch {}
    await sleep(100);
  }
  if (!port) { child.kill(); throw new Error("browser did not expose a DevTools port"); }
  return { child, port };
}

async function waitForPage(port, { timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
      // prefer the page we launched with; fall back to any page
      const page =
        list.find((t) => t.type === "page" && /pixabay\.com/.test(t.url || "")) ||
        list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(200);
  }
  throw new Error("no page target appeared");
}

/** Wait until Cloudflare lets the document through. */
async function waitForClearance(cdp, { verbose, timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { result } = await cdp.eval(
      `({ title: document.title, cf: /Just a moment|Attention Required/i.test(document.title), ready: document.readyState })`,
      { awaitPromise: false, timeoutMs: 8000 }
    );
    const v = result?.value || {};
    if (!v.cf && v.ready !== "loading") return v;
    if (verbose) process.stderr.write(`  waiting for Cloudflare… (${v.title})\n`);
    await sleep(1000);
  }
  throw new Error("Cloudflare never cleared — retry, or delete .cache/browser and run again");
}

/** Chrome must fetch the file itself: cdn.pixabay.com is cross-origin, so an
 *  in-page fetch hits CORS. A download target has no such restriction. */
async function downloadViaBrowser(cdp, url, dir, desiredName, { timeoutMs = 120_000, verbose } = {}) {
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dir, eventsEnabled: true }).catch(() => {});
  const before = new Set(await readdir(dir).catch(() => []));
  const { targetId } = await cdp.send("Target.createTarget", { url });

  const deadline = Date.now() + timeoutMs;
  let saved = null;
  while (Date.now() < deadline) {
    await sleep(700);
    const now = await readdir(dir).catch(() => []);
    const fresh = now.filter((f) => !before.has(f) && !f.endsWith(".crdownload"));
    if (fresh.length) { saved = fresh[0]; break; }
  }
  await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  if (!saved) throw new Error("download did not complete");

  const from = join(dir, saved);
  const to = join(dir, desiredName);
  if (from !== to) {
    await rename(from, to).catch(async () => {
      // some Windows AV locks; copy instead
      await writeFile(to, await readFile(from));
      await rm(from, { force: true });
    });
  }
  const { size } = await stat(to);
  if (verbose) process.stderr.write(`    saved ${desiredName} (${size} bytes)\n`);
  return { file: to, bytes: size };
}

// ---------------------------------------------------------------------------
// Parsing (done in Node on HTML fetched from inside the page)
// ---------------------------------------------------------------------------

function absolute(u) {
  if (!u) return null;
  if (/^https?:/i.test(u)) return u;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return ORIGIN + u;
  return ORIGIN + "/" + u;
}

/** Result cards from a search page. */
function parseSearch(html, type = "sfx") {
  const items = [];
  const re = new RegExp(
    `href="(/${type === "music" ? "music" : "sound-effects"}/([a-z0-9-]+)-(\\d+)/)"[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)<`,
    "gi"
  );
  let m;
  while ((m = re.exec(html))) {
    const href = m[1];
    const slug = m[2];
    const id = m[3];
    const title = decodeHtml(m[4]).trim();
    if (items.some((i) => i.id === id)) continue;

    // look around the match for author + cover
    const windowHtml = html.slice(Math.max(0, m.index - 1500), m.index + 1500);
    const author = windowHtml.match(/href="\/users\/([a-z0-9-]+?)-(\d+)\/"[^>]*>([^<]+)</i);
    const cover = windowHtml.match(/https:\/\/cdn\.pixabay\.com\/audio\/[^"'\s]+_\d+x\d+\.png/i);
    const tags = [...windowHtml.matchAll(/href="\/(?:sound-effects|music)\/search\/([^"\/]+)\/"/gi)]
      .map((x) => decodeURIComponent(x[1]).replace(/\+/g, " "));
    items.push({
      id: Number(id),
      title,
      slug,
      type: type === "music" ? "music" : "sound_effect",
      pageUrl: absolute(href),
      author: author ? { id: Number(author[2]), username: author[1], name: decodeHtml(author[3]) } : null,
      cover: cover ? cover[0] : null,
      tags: [...new Set(tags)].slice(0, 10),
    });
  }
  return items;
}

function decodeHtml(s) {
  return String(s)
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/** Details from an item page. */
function parseItem(html, { id, type = "sfx" } = {}) {
  const text = decodeHtml(
    html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ");

  const dl = html.match(/https:\/\/cdn\.pixabay\.com\/download\/audio\/[^"'\\\s]+\.(?:mp3|wav|ogg|m4a)[^"'\\\s]*/i);
  const times = [...text.matchAll(/\b(\d{1,2}):(\d{2})\b/g)]
    .map((m) => Number(m[1]) * 60 + Number(m[2]))
    .filter((s) => s > 0);
  const title =
    (html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1]
      ?.replace(/\s*\|\s*Pixabay\s*$/i, "")
      .replace(/\s+by\s+.+$/i, "")
      .trim() ||
    (html.match(/class="[^"]*title[^"]*"[^>]*>([^<]+)</i) || [])[1] ||
    null;
  const tags = [...new Set([...html.matchAll(/href="\/(?:sound-effects|music)\/search\/([^"\/]+)\/"/gi)]
    .map((m) => decodeURIComponent(m[1]).replace(/\+/g, " ")))].slice(0, 15);
  const author = html.match(/href="\/users\/([a-z0-9-]+?)-(\d+)\/"[^>]*>([^<]+)</i);

  return {
    ...(id ? { id } : {}),
    title: title ? decodeHtml(title).trim() : null,
    duration: times.length ? times[0] : null,
    downloadUrl: dl ? absolute(dl[0]) : null,
    format: dl ? (dl[0].match(/\.(mp3|wav|ogg|m4a)/i) || [])[1]?.toLowerCase() : null,
    tags,
    author: author ? { id: Number(author[2]), username: author[1], name: decodeHtml(author[3]) } : null,
  };
}

// ---------------------------------------------------------------------------
// In-page fetching (CF-cleared), returning base64 for binaries
// ---------------------------------------------------------------------------

function fetchInPage(pathOrUrl) {
  return `(async () => {
    const r = await fetch(${JSON.stringify(pathOrUrl)}, { credentials: 'include', headers: { accept: '*/*' } });
    const ct = r.headers.get('content-type') || '';
    if (/text|json|html/i.test(ct)) {
      const t = await r.text();
      return { status: r.status, ct, text: t };
    }
    const buf = new Uint8Array(await r.arrayBuffer());
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode.apply(null, buf.subarray(i, i + CH));
    return { status: r.status, ct, b64: btoa(s), bytes: buf.length };
  })()`;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function withPage(opts, fn) {
  const profileDir = resolve(String(opts.profile || join(CACHE, "browser")));
  const { child, port } = await launchBrowser({
    browserPath: opts.browser ? String(opts.browser) : null,
    profileDir,
    headless: Boolean(opts.headless),
    verbose: Boolean(opts.verbose),
  });
  let cdp;
  try {
    const page = await waitForPage(port);
    cdp = await CDP.connect(page.webSocketDebuggerUrl);
    await cdp.send("Runtime.enable");
    // if we attached to about:blank, navigate to the site first (relative fetches need a base URL)
    const { result: where } = await cdp.eval(`location.href`, { awaitPromise: false, timeoutMs: 8000 });
    if (!/pixabay\.com/.test(where?.value || "")) {
      await cdp.send("Page.enable").catch(() => {});
      await cdp.send("Page.navigate", { url: `${ORIGIN}/sound-effects/` });
      await sleep(2500);
    }
    await waitForClearance(cdp, { verbose: Boolean(opts.verbose) });
    return await fn(cdp);
  } finally {
    try { cdp?.close(); } catch {}
    try { child.kill(); } catch {}
  }
}

async function commandSearch(opts) {
  const query = opts._.slice(1).join(" ").trim();
  if (!query) throw new Error('search needs a query: node pixabay-audio.js search "rain"');

  const type = String(opts.type || "sfx").toLowerCase() === "music" ? "music" : "sfx";
  const base = type === "music" ? "music" : "sound-effects";
  const limit = Number(first(opts.limit) ?? 20);
  const maxPages = Number(first(opts.maxPages) ?? 10);
  const order = first(opts.order) || "most-relevant";
  const interval = Number(first(opts.interval) ?? 400);

  const results = [];
  const seen = new Set();

  await withPage(opts, async (cdp) => {
    for (let pageNo = 1; pageNo <= maxPages && results.length < limit; pageNo++) {
      const url = `/${base}/search/${encodeURIComponent(query)}/?page=${pageNo}${
        order !== "most-relevant" ? `&order=${encodeURIComponent(order)}` : ""
      }`;
      if (opts.verbose) process.stderr.write(`  page ${pageNo}: ${url}\n`);
      const { result, exceptionDetails } = await cdp.eval(fetchInPage(url));
      const v = result?.value;
      if (exceptionDetails) {
        throw new Error(`page ${pageNo} fetch threw: ${String(exceptionDetails.exception?.description || exceptionDetails.text).split("\n")[0]}`);
      }
      if (!v || !v.text) throw new Error(`page ${pageNo} returned nothing (status ${v?.status ?? "?"}, ${v?.ct ?? "?"})`);
      if (/Just a moment/i.test(v.text)) throw new Error("Cloudflare challenge on the search page — retry");

      const cards = parseSearch(v.text, type);
      if (!cards.length) break;
      let added = 0;
      for (const c of cards) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        results.push(c);
        added++;
        if (results.length >= limit) break;
      }
      if (!added) break;
      await sleep(interval + Math.random() * 250);
    }
  });

  // details
  if (opts.details || opts.download || opts.minDuration || opts.maxDuration) {
    await withPage(opts, async (cdp) => {
      for (const [i, item] of results.entries()) {
        if (opts.verbose) process.stderr.write(`  details ${i + 1}/${results.length} (${item.id})\n`);
        try {
          const { result } = await cdp.eval(fetchInPage(new URL(item.pageUrl).pathname));
          const v = result?.value;
          if (v?.text) {
            const det = parseItem(v.text, { id: item.id, type });
            Object.assign(item, det, {
              title: item.title || det.title,
              tags: det.tags?.length ? det.tags : item.tags,
              author: det.author || item.author,
            });
          }
        } catch (err) {
          if (opts.verbose) process.stderr.write(`    failed: ${err.message}\n`);
        }
        await sleep(interval);
      }
    });
  }

  let out = results;
  const minD = opts.minDuration != null ? Number(first(opts.minDuration)) : null;
  const maxD = opts.maxDuration != null ? Number(first(opts.maxDuration)) : null;
  if (minD != null || maxD != null) {
    out = out.filter((r) => r.duration != null && (minD == null || r.duration >= minD) && (maxD == null || r.duration <= maxD));
  }

  // downloads (via the browser: cdn.pixabay.com is cross-origin for fetch)
  if (opts.download) {
    const dir = resolve(String(opts.download));
    await mkdir(dir, { recursive: true });
    await withPage(opts, async (cdp) => {
      for (const item of out) {
        if (!item.downloadUrl) continue;
        const name = `pixabay-${item.type === "music" ? "music" : "sfx"}-${item.id}-${(item.slug || "audio").slice(0, 40)}.${
          item.format || "mp3"
        }`;
        try {
          const got = await downloadViaBrowser(cdp, item.downloadUrl, dir, name, { verbose: Boolean(opts.verbose) });
          item.file = got.file;
          item.bytes = got.bytes;
        } catch (err) {
          if (opts.verbose) process.stderr.write(`    download failed ${item.id}: ${err.message}\n`);
        }
        await sleep(interval);
      }
    });
  }

  await emit(out, opts);
}

async function commandItem(opts) {
  const raw = opts._[1];
  if (!raw) throw new Error("item needs a URL or id");
  const idMatch = String(raw).match(/(\d{3,})/);
  const id = idMatch ? Number(idMatch[1]) : null;
  const path = /^https?:/i.test(raw) ? new URL(raw).pathname : raw;

  await withPage(opts, async (cdp) => {
    const { result } = await cdp.eval(fetchInPage(path));
    const v = result?.value;
    if (!v?.text) throw new Error("item page returned nothing");
    const item = { id, pageUrl: absolute(path), ...parseItem(v.text, { id }) };
    if (opts.download && item.downloadUrl) {
      const dir = resolve(String(opts.download));
      await mkdir(dir, { recursive: true });
      const name = `pixabay-${id}.${item.format || "mp3"}`;
      const got = await downloadViaBrowser(cdp, item.downloadUrl, dir, name, { verbose: Boolean(opts.verbose) });
      item.file = got.file;
      item.bytes = got.bytes;
    }
    await emit([item], opts);
  });
}

async function emit(items, opts) {
  const outPath = opts.out ? resolve(String(opts.out)) : null;
  if (opts.json || !outPath) {
    process.stdout.write(JSON.stringify(items, null, 2) + "\n");
  }
  if (outPath) {
    await mkdir(dirname(outPath), { recursive: true });
    const ext = outPath.toLowerCase().endsWith(".csv") ? "csv" : outPath.toLowerCase().endsWith(".json") ? "json" : "jsonl";
    if (ext === "csv") {
      const cols = ["id", "title", "type", "duration", "format", "author", "pageUrl", "downloadUrl", "bytes", "file", "tags"];
      const rows = items.map((i) =>
        cols.map((c) => {
          const v = c === "author" ? i.author?.name : c === "tags" ? (i.tags || []).join("; ") : i[c];
          const s = v == null ? "" : String(v);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        }).join(",")
      );
      await writeFile(outPath, cols.join(",") + "\n" + rows.join("\n") + "\n");
    } else if (ext === "json") {
      await writeFile(outPath, JSON.stringify(items, null, 2));
    } else {
      await writeFile(outPath, items.map((i) => JSON.stringify(i)).join("\n") + "\n");
    }
    if (!opts.verbose) process.stderr.write(`  ${items.length} items -> ${outPath}\n`);
  }
}

// ---------------------------------------------------------------------------

const opts = parseArgs(process.argv.slice(2));
const command = opts._[0];

try {
  if (!command || opts.help || command === "help") process.stdout.write(HELP);
  else if (command === "search") await commandSearch(opts);
  else if (command === "item") await commandItem(opts);
  else { process.stderr.write(`  unknown command "${command}"\n${HELP}`); process.exitCode = 1; }
} catch (err) {
  process.stderr.write(`\n  error: ${err.message}\n`);
  process.exitCode = 1;
}

setTimeout(() => process.exit(process.exitCode || 0), 100).unref?.();
