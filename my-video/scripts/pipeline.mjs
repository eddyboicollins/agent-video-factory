#!/usr/bin/env node
/**
 * pipeline.mjs - one command to make a video from a JSON spec.
 *
 *   node scripts/pipeline.mjs specs/my-video.json
 *
 * What it does, in order:
 *   1. voiceover  (snipsound) for every scene with a `say` line
 *   2. tighten    (python) cuts dead air, writes durations.json
 *   3. verify     (python, optional --verify) transcribes the lines
 *   4. captions   (python/Whisper, with a Node fallback) -> src/captions.ts
 *   5. stock      (pexels) downloads `query` / `stockId` clips into public/stock/<slug>
 *   6. build      writes src/generated/spec.ts with measured durations
 *   7. package    copies audio/assets/credits into outputs/<slug>
 *   8. render     remotion-cli render Video outputs/<slug>/video/<slug>.mp4
 *
 * Flags:
 *   --no-tts --no-stock --no-captions --no-render --verify --force-tts
 *   --allow-multi-sentence   legacy escape hatch for old specs
 *   --out <path>      custom mp4 path
 *   --python <path>   python executable (default: python/python3/py on PATH)
 */

import { spawn } from "node:child_process";
import { readFile, writeFile, mkdir, readdir, copyFile, stat, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKSPACE = path.resolve(ROOT, "..");
const TOOLS = path.join(WORKSPACE, "tools");
const TTS = path.join(TOOLS, "tts", "snipsound", "snipsound-tts.js");
const PEXELS = path.join(TOOLS, "pexels", "pexels-scraper.js");

const DEFAULT_THEME = {
  bg: "#0B0D12",
  fg: "#F4F6F8",
  muted: "#98A2B3",
  accent: "#E4572E",
  surface: "#151922",
  hairline: "rgba(255,255,255,0.10)",
};

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const positional = argv.filter((a) => !a.startsWith("--"));
const specArg = positional[0];

if (!specArg || flags.has("--help")) {
  console.log(
    "usage: node scripts/pipeline.mjs <spec.json> [--no-tts] [--no-stock] [--no-render] [--verify] [--force-tts] [--allow-multi-sentence] [--out path] [--python path]",
  );
  process.exit(specArg ? 0 : 1);
}

const optValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const PYTHON = optValue("--python") || process.env.PYTHON || "";

const log = (...a) => console.log("\x1b[36m▸\x1b[0m", ...a);
const warn = (...a) => console.log("\x1b[33m!\x1b[0m", ...a);

// ---------------------------------------------------------------- helpers
const run = (cmd, args, { capture = false, allowFail = false, env, cwd = ROOT } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
      windowsHide: true,
    });
    let out = "";
    let err = "";
    if (capture) {
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
    }
    child.on("error", (e) => (allowFail ? resolve({ code: 1, out, err }) : reject(e)));
    child.on("close", (code) => {
      if (code === 0 || allowFail) resolve({ code, out, err });
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}${err ? `\n${err}` : ""}`));
    });
  });

const exists = async (p) => {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
};

const REMOTION_CLI = path.join(ROOT, "node_modules", "@remotion", "cli", "remotion-cli.js");

async function probeWav(file) {
  // Minimal RIFF/WAVE reader: duration = data bytes / byte rate.
  try {
    const buf = await readFile(file);
    if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
    let pos = 12;
    let byteRate = 0;
    while (pos + 8 <= buf.length) {
      const id = buf.toString("ascii", pos, pos + 4);
      const size = buf.readUInt32LE(pos + 4);
      if (id === "fmt ") byteRate = buf.readUInt32LE(pos + 16);
      if (id === "data") return byteRate ? size / byteRate : null;
      pos += 8 + size + (size % 2);
    }
    return null;
  } catch {
    return null;
  }
}

async function probeDuration(file) {
  const wav = await probeWav(file);
  if (wav) return wav;
  const r = await run(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
    { capture: true, allowFail: true },
  );
  const n = Number.parseFloat(r.out.trim().split(/\s+/).pop());
  return Number.isFinite(n) ? n : null;
}

async function findFile(dir, needle, exts = [".mp4"]) {
  const files = await readdir(dir).catch(() => []);
  return (
    files.find(
      (f) =>
        (f.includes(`-${needle}-`) || f.includes(`-${needle}.`)) &&
        exts.some((e) => f.toLowerCase().endsWith(e)),
    ) ?? null
  );
}

async function findPython() {
  if (PYTHON && (await exists(PYTHON))) return PYTHON;
  for (const candidate of ["python", "python3", "py"]) {
    const r = await run(candidate, ["--version"], { capture: true, allowFail: true });
    if (r.code === 0) return candidate;
  }
  return null;
}

// ---------------------------------------------------------------- load spec
const SPECS_DIR = path.join(WORKSPACE, "specs");
const candidates = [
  path.resolve(process.cwd(), specArg),
  path.resolve(WORKSPACE, specArg),
  path.resolve(ROOT, specArg),
];
let specPath = candidates[0];
for (const candidate of candidates) {
  if (await exists(candidate)) {
    specPath = candidate;
    break;
  }
}
const rawSpec = JSON.parse((await readFile(specPath, "utf-8")).replace(/^\uFEFF/, ""));

const spec = {
  slug: rawSpec.slug || path.basename(specPath, ".json"),
  title: rawSpec.title || rawSpec.slug || "Untitled",
  width: rawSpec.width || 1080,
  height: rawSpec.height || 1920,
  fps: rawSpec.fps || 30,
  voice: rawSpec.voice || "af_heart",
  speed: rawSpec.speed ?? 0.97,
  theme: { ...DEFAULT_THEME, ...(rawSpec.theme || {}) },
  scenes: (rawSpec.scenes || []).map((s, i) => ({
    ...s,
    id: s.id || `${String(i + 1).padStart(2, "0")}-${s.type || "scene"}`,
  })),
};

if (!spec.scenes.length) {
  console.error("spec has no scenes");
  process.exit(1);
}

// ---------------------------------------------------------------- sanitize spec
// Cheap agents guess field types. Never let an optional field crash the build:
// drop/coerce invalid values with a precise warning instead.
const PATH_FIELDS = ["logo", "src", "voFile", "query"];
const TEXT_FIELDS = [
  "say", "caption", "kicker", "headline", "sub", "panelTitle", "badge",
  "label", "value", "cta", "title", "pageUrl", "align", "captionPos",
  "bg", "fg", "muted", "accent",
];
const specIssues = [];
for (const scene of spec.scenes) {
  if (typeof scene.type !== "string" || !scene.type.trim()) {
    specIssues.push(`scene "${scene.id}" has no valid type - using "text"`);
    scene.type = "text";
  }
  for (const key of PATH_FIELDS) {
    const v = scene[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") {
      const hint =
        key === "logo"
          ? `logo must be a path string (e.g. "brand/logo-dark.png"), not ${JSON.stringify(v)} - ignoring it`
          : `${key} must be a string, not ${JSON.stringify(v)} - ignoring it`;
      specIssues.push(`scene "${scene.id}": ${hint}`);
      delete scene[key];
    }
  }
  for (const key of TEXT_FIELDS) {
    const v = scene[key];
    if (v === undefined || v === null) continue;
    if (typeof v === "string") continue;
    if (typeof v === "number") {
      scene[key] = String(v);
      specIssues.push(`scene "${scene.id}": ${key} was a number - coerced to "${v}"`);
    } else {
      specIssues.push(`scene "${scene.id}": ${key} must be text, not ${JSON.stringify(v)} - ignoring it`);
      delete scene[key];
    }
  }
  if (scene.stockId !== undefined && scene.stockId !== null) {
    const ok = typeof scene.stockId === "number" || (typeof scene.stockId === "string" && scene.stockId.trim());
    if (!ok) {
      specIssues.push(`scene "${scene.id}": stockId must be a number or string - ignoring it`);
      delete scene.stockId;
    }
  }
  if (scene.rows !== undefined && !Array.isArray(scene.rows)) {
    specIssues.push(`scene "${scene.id}": rows must be an array - ignoring it`);
    delete scene.rows;
  }
  if (scene.duration !== undefined && typeof scene.duration !== "number") {
    specIssues.push(`scene "${scene.id}": duration must be a number - ignoring it`);
    delete scene.duration;
  }
}
if (spec.music && typeof spec.music.src !== "string") {
  specIssues.push(`music.src must be a path string - ignoring the music bed`);
  delete spec.music;
}
for (const key of ["bg", "fg", "muted", "accent", "surface", "hairline"]) {
  if (spec.theme[key] !== undefined && typeof spec.theme[key] !== "string") {
    specIssues.push(`theme.${key} must be a string - using the default`);
    spec.theme[key] = DEFAULT_THEME[key];
  }
}
if (specIssues.length) {
  warn(`spec fixes applied (${specIssues.length}):`);
  for (const msg of specIssues) warn(`  - ${msg}`);
  warn(`  edit the spec to silence these; the build continues.`);
}

// One sentence = one scene. This is what keeps the edit moving: every spoken
// sentence gets its own shot, caption timing, and (for stock) its own clip.
const segmenter = new Intl.Segmenter(rawSpec.lang || "en", { granularity: "sentence" });
const sentenceCount = (text) =>
  [...segmenter.segment(text)].filter((s) => s.segment.trim()).length;

const sceneLine = (scene) => scene.say || scene.caption || "";
const missingCaption = spec.scenes.filter(
  (scene) => !sceneLine(scene) && !scene.headline && !scene.panelTitle && !scene.value && !scene.cta,
);
if (missingCaption.length) {
  console.error(
    `scenes need a spoken line or caption text so captions are always on:\n` +
      missingCaption.map((s) => `  - ${s.id}`).join("\n"),
  );
  process.exit(1);
}

if (!flags.has("--allow-multi-sentence")) {
  const multi = spec.scenes.filter((scene) => sentenceCount(sceneLine(scene)) > 1);
  if (multi.length) {
    console.error(
      "one sentence per scene is required. Split these scenes into one scene per sentence:\n" +
        multi
          .map((s) => `  - ${s.id}: ${sentenceCount(sceneLine(s))} sentences - ${sceneLine(s).slice(0, 90)}...`)
          .join("\n") +
        "\n(legacy specs can pass --allow-multi-sentence, but new work should not.)",
    );
    process.exit(1);
  }
}

const slug = spec.slug;

if (rawSpec.music?.src) {
  if (path.isAbsolute(rawSpec.music.src)) {
    const musicDir = path.join(ROOT, "public", "audio", slug);
    await mkdir(musicDir, { recursive: true });
    const base = path.basename(rawSpec.music.src);
    await copyFile(rawSpec.music.src, path.join(musicDir, base));
    spec.music = { ...rawSpec.music, src: `audio/${slug}/${base}` };
  } else {
    spec.music = rawSpec.music;
  }
}

const voDir = path.join(ROOT, "public", "vo", slug);
const stockDir = path.join(ROOT, "public", "stock", slug);
const outDir = path.join(WORKSPACE, "outputs", slug);
const videoDir = path.join(outDir, "video");
await mkdir(voDir, { recursive: true });
await mkdir(stockDir, { recursive: true });
await mkdir(videoDir, { recursive: true });
await mkdir(SPECS_DIR, { recursive: true });

console.log(`\n\x1b[1m${spec.title}\x1b[0m  -  ${spec.width}x${spec.height}  -  ${spec.fps}fps  -  ${slug}\n`);

const python = await findPython();
const durations = {};

// ---------------------------------------------------------------- 1. TTS
const scriptMap = {};
for (const scene of spec.scenes) {
  if (scene.say || scene.caption) scriptMap[scene.id] = scene.caption || scene.say;
}

if (!flags.has("--no-tts")) {
  if (!(await exists(TTS))) {
    warn(`TTS tool missing at ${TTS}`);
  } else {
    for (const scene of spec.scenes) {
      if (!scene.say) continue;
      const raw = path.join(voDir, `${scene.id}.raw.wav`);
      const final = path.join(voDir, `${scene.id}.wav`);
      scriptMap[scene.id] = scene.caption || scene.say;

      if (!flags.has("--force-tts") && (await exists(final))) {
        log(`tts ${scene.id} - reuse`);
        continue;
      }
      log(`tts ${scene.id} - ${scene.say.slice(0, 60)}...`);
      await run(process.execPath, [
        TTS,
        "speak",
        scene.say,
        "--voice",
        scene.voice || spec.voice,
        "--speed",
        String(scene.speed ?? spec.speed),
        "--format",
        "wav",
        "-o",
        raw,
        "--timeout",
        "240",
      ], { cwd: path.dirname(TTS) });
      if (!(await exists(raw))) throw new Error(`TTS produced no file for ${scene.id}`);
    }
  }
}

// Scenes that point at an existing audio file: copy it in and caption it.
for (const scene of spec.scenes) {
  if (!scene.voFile) continue;
  const src = path.isAbsolute(scene.voFile) ? scene.voFile : path.resolve(ROOT, scene.voFile);
  const dest = path.join(voDir, `${scene.id}.wav`);
  if (!(await exists(dest))) await copyFile(src, dest);
  scene.captionId = scene.captionId || scene.id;
  scriptMap[scene.id] = scene.caption || scene.say || "";
  if (!durations[scene.id]) {
    const d = await probeDuration(dest);
    if (d) durations[scene.id] = d;
  }
}

// ---------------------------------------------------------------- 2. tighten
if (python) {
  if (!flags.has("--no-tts")) {
    const hasRaw = (await readdir(voDir).catch(() => [])).some((f) => f.endsWith(".raw.wav"));
    if (hasRaw) {
      log("tighten voiceover");
      await run(python, [path.join(ROOT, "scripts", "audio", "tighten_vo.py"), voDir]);
    }
  }
  const durPath = path.join(voDir, "durations.json");
  if (await exists(durPath)) {
    for (const row of JSON.parse(await readFile(durPath, "utf-8"))) {
      durations[row.id] = row.duration;
    }
  }
} else {
  warn("python not found - skipping tighten/captions (audio will not be trimmed)");
}

// ---------------------------------------------------------------- 3. verify
if (flags.has("--verify") && python) {
  log("verify voiceover");
  const wavs = (await readdir(voDir)).filter((f) => f.endsWith(".wav") && !f.endsWith(".raw.wav"));
  if (wavs.length) {
    await run(python, [
      path.join(ROOT, "scripts", "audio", "verify_vo.py"),
      ...wavs.map((f) => path.join(voDir, f)),
    ]);
  }
}

// ---------------------------------------------------------------- 4. captions
async function nodeCaptionsFallback() {
  const chunks = {};
  for (const scene of spec.scenes) {
    const text = scriptMap[scene.id] || scene.captionText || scene.headline || scene.panelTitle || scene.value;
    if (!text) continue;
    let dur = durations[scene.id];
    if (!dur && (await exists(path.join(voDir, `${scene.id}.wav`)))) {
      dur = (await probeDuration(path.join(voDir, `${scene.id}.wav`))) || 3;
    }
    if (!dur) dur = (scene.durationInFrames || Math.round((scene.duration || 3) * spec.fps)) / spec.fps;
    if (!dur) continue;
    const words = text.split(/\s+/).filter(Boolean);
    const total = words.reduce((n, w) => n + w.length + 1, 0);
    let cursor = 0;
    chunks[scene.id] = words.map((word) => {
      const span = ((word.length + 1) / total) * dur;
      const row = {
        text: word,
        start: Number(cursor.toFixed(2)),
        end: Number((cursor + span).toFixed(2)),
      };
      cursor += span;
      return row;
    });
  }
  const ts =
    "// Generated by scripts/pipeline.mjs (fallback) - do not edit by hand.\n" +
    "export type CaptionChunk = { text: string; start: number; end: number };\n\n" +
    `export const captions: Record<string, CaptionChunk[]> = ${JSON.stringify(chunks, null, 2)};\n`;
  await writeFile(path.join(ROOT, "src", "captions.ts"), ts);
  return Object.keys(chunks).length;
}

const emptyCaptionsTs =
  "// No captions for this build (no audio, or --no-captions).\n" +
  "export type CaptionChunk = { text: string; start: number; end: number };\n\n" +
  "export const captions: Record<string, CaptionChunk[]> = {};\n";

if (!flags.has("--no-captions")) {
  const scriptsPath = path.join(voDir, "scripts.json");
  await writeFile(scriptsPath, JSON.stringify(scriptMap, null, 2));
  const hasAudio = (await readdir(voDir).catch(() => [])).some((f) => f.endsWith(".wav") && !f.endsWith(".raw.wav"));
  if (hasAudio && python) {
    log("captions (Whisper)");
    const r = await run(
      python,
      [path.join(ROOT, "scripts", "audio", "captions.py"), voDir, scriptsPath, path.join(ROOT, "src", "captions.ts")],
      { allowFail: true },
    );
    if (r.code !== 0) {
      warn("Whisper captions failed - using proportional fallback");
      const n = await nodeCaptionsFallback();
      log(`captions fallback - ${n} scenes`);
    }
  } else if (hasAudio) {
    const n = await nodeCaptionsFallback();
    log(`captions fallback - ${n} scenes`);
  } else {
    await writeFile(path.join(ROOT, "src", "captions.ts"), emptyCaptionsTs);
  }
} else {
  await writeFile(path.join(ROOT, "src", "captions.ts"), emptyCaptionsTs);
}

// ---------------------------------------------------------------- 5. stock
const credits = [];
const usedAssets = [];
const usedClipIds = new Set();

async function searchPexels(query, type, orientation) {
  const tmp = path.join(ROOT, ".tmp");
  await mkdir(tmp, { recursive: true });
  const out = path.join(tmp, `search-${Date.now()}.jsonl`);
  await run(process.execPath, [
    PEXELS,
    "search",
    "-q",
    query,
    "--type",
    type,
    "--orientation",
    orientation,
    "--resolution",
    "1080p",
    "--limit",
    "10",
    "--head",
    "--out",
    out,
  ]);
  const text = await readFile(out, "utf-8");
  await rm(out, { force: true });
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith("{"))
    .map((l) => JSON.parse(l));
}

function pickBest(results, spec) {
  if (!results.length) return null;
  const exact = results.filter((r) => r.width === spec.width && r.height === spec.height);
  if (exact.length) return exact[0];
  const target = spec.width / spec.height;
  return [...results].sort(
    (a, b) => Math.abs(a.width / a.height - target) - Math.abs(b.width / b.height - target),
  )[0];
}

async function download(record) {
  const out = await run(process.execPath, [PEXELS, "ids", String(record.id), "--download", stockDir], {
    capture: true,
  });
  const exts =
    record.type === "photo"
      ? [".jpg", ".jpeg", ".png", ".webp"]
      : [".mp4", ".mov", ".webm", ".m4v"];
  const file = await findFile(stockDir, String(record.id), exts);
  if (!file) {
    throw new Error(`download for ${record.id} not found in ${stockDir}\n${out.out}${out.err}`);
  }
  return file;
}

if (!flags.has("--no-stock")) {
  const orientation = spec.width >= spec.height ? "landscape" : "portrait";
  for (const scene of spec.scenes) {
    const wantsStock =
      Boolean(scene.query) ||
      Boolean(scene.stockId) ||
      Boolean(scene.src && path.isAbsolute(scene.src));
    if (!wantsStock) continue;
    if (scene.src) {
      if (!path.isAbsolute(scene.src)) continue; // already a public path
      const base = path.basename(scene.src);
      await copyFile(scene.src, path.join(stockDir, base));
      scene.src = `stock/${slug}/${base}`;
      usedAssets.push(path.join(stockDir, base));
      continue;
    }
    const wantedType = scene.type === "image" || scene.media === "photo" ? "photo" : "video";

    if (scene.stockId) {
      log(`stock ${scene.id} - id ${scene.stockId}`);
      const rec = {
        id: scene.stockId,
        type: wantedType,
        title: scene.title || `Pexels ${scene.stockId}`,
        creator: { name: scene.creator || "" },
        pageUrl: scene.pageUrl || `https://www.pexels.com/video/${scene.stockId}/`,
      };
      const file = await download(rec);
      scene.src = `stock/${slug}/${file}`;
      usedAssets.push(path.join(stockDir, file));
      usedClipIds.add(String(rec.id));
      credits.push(rec);
      continue;
    }

    if (!scene.query) {
      warn(`stock ${scene.id} - no query or stockId, leaving background empty`);
      continue;
    }

    log(`stock ${scene.id} - “${scene.query}”`);
    const results = await searchPexels(scene.query, wantedType, orientation).catch((e) => {
      warn(`pexels search failed: ${e.message}`);
      return [];
    });
    const fresh = results.filter((r) => !usedClipIds.has(String(r.id)));
    const rec = pickBest(fresh.length ? fresh : results, spec);
    if (!rec) {
      warn(`no stock found for “${scene.query}”`);
      continue;
    }
    const file = await download(rec);
    scene.src = `stock/${slug}/${file}`;
    usedAssets.push(path.join(stockDir, file));
    usedClipIds.add(String(rec.id));
    credits.push({
      id: rec.id,
      type: rec.type,
      title: rec.title,
      creator: rec.creator,
      pageUrl: rec.pageUrl,
    });
    log(`  → ${rec.id} ${rec.title}`);
  }
}

// ---------------------------------------------------------------- 6. build spec
let totalFrames = 0;
for (const scene of spec.scenes) {
  let frames;
  if (scene.say || scene.voFile) {
    let dur = durations[scene.id];
    if (!dur) {
      const wavPath = path.join(voDir, `${scene.id}.wav`);
      if (await exists(wavPath)) dur = await probeDuration(wavPath);
    }
    if (!dur) {
      warn(`no measured duration for ${scene.id}; using ${scene.duration ?? 3}s`);
    }
    const seconds = dur ?? scene.duration ?? 3;
    frames = Math.round(seconds * spec.fps) + (scene.seamFrames ?? 3);
  } else {
    frames =
      scene.durationInFrames ??
      Math.round((scene.duration ?? 3) * spec.fps);
  }
  scene.durationInFrames = Math.max(1, Math.round(frames));
  scene.captionId = scene.captionId || scene.id;
  scene.captionText =
    scene.caption ||
    scene.say ||
    scene.captionText ||
    scene.headline ||
    scene.panelTitle ||
    scene.value ||
    scene.cta ||
    "";
  const seconds = scene.durationInFrames / spec.fps;
  if (seconds > 9) {
    warn(`long shot ${scene.id} - ${seconds.toFixed(1)}s; split the line or add a cut`);
  }
  const wav = path.join(voDir, `${scene.id}.wav`);
  if (await exists(wav)) scene.vo = `vo/${slug}/${scene.id}.wav`;
  else if (scene.say || scene.voFile) warn(`no audio for ${scene.id} - will render silent`);
  totalFrames += scene.durationInFrames;
}

const resolved = {
  slug: spec.slug,
  title: spec.title,
  width: spec.width,
  height: spec.height,
  fps: spec.fps,
  theme: spec.theme,
  ...(spec.music ? { music: spec.music } : {}),
  scenes: spec.scenes.map((s) => {
    const keep = [
      "id", "type", "durationInFrames", "vo", "captionId", "captionText", "captionPos",
      "src", "startFrom", "overlay", "kicker", "headline", "sub", "align",
      "panelTitle", "rows", "badge", "left", "right", "value", "label",
      "cta", "logo", "bg", "fg", "muted", "accent", "top",
    ];
    return Object.fromEntries(
      keep.filter((k) => s[k] !== undefined && s[k] !== null).map((k) => [k, s[k]]),
    );
  }),
};

const specTs =
  "// Generated by scripts/pipeline.mjs - do not edit by hand.\n" +
  'import type { VideoSpec } from "../engine/types";\n\n' +
  `export const videoSpec: VideoSpec = ${JSON.stringify(resolved, null, 2)};\n`;
await mkdir(path.join(ROOT, "src", "generated"), { recursive: true });
await writeFile(path.join(ROOT, "src", "generated", "spec.ts"), specTs);
await writeFile(path.join(SPECS_DIR, `${slug}.resolved.json`), JSON.stringify(resolved, null, 2));

log(`spec built - ${totalFrames} frames (${(totalFrames / spec.fps).toFixed(2)}s)`);

// ---------------------------------------------------------------- 7. package
await mkdir(path.join(outDir, "audio"), { recursive: true });
await mkdir(path.join(outDir, "assets"), { recursive: true });

const wavs = (await readdir(voDir).catch(() => [])).filter((f) => f.endsWith(".wav") && !f.endsWith(".raw.wav"));
for (const f of wavs) await copyFile(path.join(voDir, f), path.join(outDir, "audio", f));

if (python && wavs.length) {
  await mkdir(path.join(ROOT, "out"), { recursive: true });
  const preview = path.join(ROOT, "out", "vo-preview.wav");
  const r = await run(
    python,
    [path.join(ROOT, "scripts", "audio", "preview.py"), voDir, preview],
    { allowFail: true },
  );
  if (r.code === 0) await copyFile(preview, path.join(outDir, "audio", "vo-preview.wav"));
}

if (spec.music?.src) {
  const musicAbs = path.join(ROOT, "public", spec.music.src);
  if (await exists(musicAbs)) {
    await copyFile(musicAbs, path.join(outDir, "audio", path.basename(spec.music.src)));
  }
}

for (const asset of usedAssets) {
  const dest = path.join(outDir, "assets", path.basename(asset));
  if (await exists(asset)) await copyFile(asset, dest);
}

const usedLogos = [...new Set(spec.scenes.map((s) => s.logo).filter(Boolean))];
for (const logo of usedLogos) {
  if (!logo) continue;
  const src = path.isAbsolute(logo) ? logo : path.join(ROOT, "public", logo);
  if (await exists(src)) await copyFile(src, path.join(outDir, "assets", path.basename(logo)));
}

const lines = [
  `# ${spec.title}`,
  "",
  `Slug: \`${slug}\` - ${spec.width}x${spec.height} - ${spec.fps}fps - ${totalFrames} frames (${(totalFrames / spec.fps).toFixed(2)}s)`,
  "",
  "## Shot list",
  "",
  "| # | id | type | frames | VO |",
  "|---|----|------|--------|----|",
  ...spec.scenes.map((s, i) => `| ${i + 1} | \`${s.id}\` | ${s.type} | ${s.durationInFrames} | ${s.say ? s.say.replace(/\|/g, "\\|") : "-"} |`),
  "",
  "## Theme",
  "",
  "```json",
  JSON.stringify(spec.theme, null, 2),
  "```",
  "",
  "## Assets",
  "",
  ...credits.map((c) => `- Pexels ${c.id} - ${c.title} - ${c.pageUrl}`),
  ...usedLogos.map((l) => `- Logo - \`${path.basename(l)}\``),
  "",
];
await writeFile(path.join(outDir, "script.txt"), lines.join("\n"));

const creditLines = [
  "# Credits",
  "",
  "Stock from Pexels (https://www.pexels.com), free for commercial use under the Pexels License.",
  "",
  "| ID | Title | Creator | URL |",
  "|----|-------|---------|-----|",
  ...credits.map((c) => `| ${c.id} | ${c.title.replace(/\|/g, "\\|")} | ${c.creator?.name || ""} | ${c.pageUrl} |`),
  "",
  "## Other assets",
  "",
  ...usedLogos.map((l) => `- \`${path.basename(l)}\``),
  "- Voiceover: snipsound `af_heart`, 0.97",
  "",
];
await writeFile(path.join(outDir, "assets", "CREDITS.md"), creditLines.join("\n"));

// ---------------------------------------------------------------- 7b. export build artifacts
// Everything that made the video, kept next to the render.
async function copyIfExists(src, dest) {
  if (await exists(src)) {
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(src, dest);
  }
}

// the exact resolved spec that produced this render
await writeFile(path.join(outDir, "spec.json"), JSON.stringify(resolved, null, 2));

// engine sources (reproducible build)
await mkdir(path.join(outDir, "build"), { recursive: true });
await copyIfExists(path.join(ROOT, "src", "generated", "spec.ts"), path.join(outDir, "build", "spec.ts"));
await copyIfExists(path.join(ROOT, "src", "captions.ts"), path.join(outDir, "build", "captions.ts"));

// word timings -> portable JSON + SRT
let captionsObj = {};
try {
  const ts = await readFile(path.join(ROOT, "src", "captions.ts"), "utf-8");
  const m = ts.match(/export\s+const\s+captions\s*:[^=]*=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (m) captionsObj = JSON.parse(m[1]);
} catch {
  captionsObj = {};
}
await writeFile(path.join(outDir, "captions.json"), JSON.stringify(captionsObj, null, 2));

const srtTime = (s) => {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, "0");
  const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
  const mm = String(ms % 1000).padStart(3, "0");
  return `${h}:${m}:${sec},${mm}`;
};
let cursorFrames = 0;
let srtIndex = 1;
const srt = [];
for (const scene of resolved.scenes) {
  const sceneStart = cursorFrames / spec.fps;
  for (const c of captionsObj[scene.id] || []) {
    srt.push(`${srtIndex++}\n${srtTime(sceneStart + c.start)} --> ${srtTime(sceneStart + c.end)}\n${c.text}\n`);
  }
  cursorFrames += scene.durationInFrames || 0;
}
await writeFile(path.join(outDir, "captions.srt"), srt.join("\n"));

// spoken script per scene (drives captions)
await copyIfExists(path.join(voDir, "scripts.json"), path.join(outDir, "audio", "scripts.json"));

// raw TTS audio (pre-trim) alongside the tightened take
const rawDir = path.join(outDir, "audio", "raw");
for (const f of (await readdir(voDir).catch(() => [])).filter((f) => f.endsWith(".raw.wav"))) {
  await copyIfExists(path.join(voDir, f), path.join(rawDir, f));
}

// build metadata
const buildMeta = {
  slug,
  title: spec.title,
  width: spec.width,
  height: spec.height,
  fps: spec.fps,
  frames: totalFrames,
  durationSeconds: Number((totalFrames / spec.fps).toFixed(3)),
  scenes: resolved.scenes.length,
  voice: spec.voice,
  speed: spec.speed,
  lang: spec.lang,
  generatedAt: new Date().toISOString(),
  node: process.version,
  python: python || null,
};
await writeFile(path.join(outDir, "metadata.json"), JSON.stringify(buildMeta, null, 2));

log("exported build artifacts -> spec.json, captions.json, captions.srt, metadata.json, audio/raw/, build/");

// ---------------------------------------------------------------- 8. render
if (!flags.has("--no-render")) {
  const out =
    optValue("--out") ||
    path.join(videoDir, `${slug}-${spec.width}x${spec.height}.mp4`);
  log("render");
  await run(process.execPath, [REMOTION_CLI, "render", "Video", out, "--log=info", "--port=3123"]);
  const s = await stat(out);
  log(`done - ${out} (${(s.size / 1024 / 1024).toFixed(1)} MB)`);
} else {
  log("render skipped - spec + assets are ready");
}

console.log(`\nOutput folder: ${outDir}\n`);