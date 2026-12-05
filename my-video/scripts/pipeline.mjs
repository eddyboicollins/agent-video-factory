#!/usr/bin/env node
/**
 * npm run make -- specs/<slug>.json
 *
 *   1. check     validate the spec (same rules as `npm run check`)
 *   2. pexels    find + download one Pexels VIDEO per "stock" scene
 *   3. voice     snipsound TTS for every scene, all lines in one browser
 *   4. trim      cut leading/trailing silence with the npm FFmpeg (no Python)
 *   5. captions  word timings from the trimmed voice
 *   6. build     write the engine spec (shot length = voice length)
 *   7. render    Remotion -> outputs/<slug>/video/<slug>-<w>x<h>.mp4
 *   8. verify    duration, audio, loudness, captions, Pexels coverage
 *
 * Flags: --force-tts (re-record every line)  --no-render  --out <file.mp4>
 * Re-running is cheap: unchanged lines and downloaded clips are reused.
 */
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { loadSpec, printReport } from "../../cli/lib/spec.mjs";
import {
  ENGINE as ROOT,
  OUTPUTS,
  PEXELS,
  TTS,
  WORKSPACE,
  ffmpegPath,
  findBrowser,
  remotionCli,
} from "../../cli/lib/paths.mjs";
import { run } from "../../cli/lib/run.mjs";
import { printVerify, verifyVideo } from "../../cli/lib/verify.mjs";
import { probeWav } from "../../cli/lib/wav.mjs";
import { createProgress, fileLink } from "../../cli/lib/progress.mjs";
import { fetchPhoto } from "../../cli/lib/photos.mjs";

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const optValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const specArg = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--out");

if (!specArg || flags.has("--help")) {
  console.log("usage: npm run make -- specs/<slug>.json   [--force-tts] [--no-render] [--out file.mp4]");
  console.log('no spec yet? create one: npm run new -- "your topic" --aspect 9:16 --seconds 60');
  process.exit(specArg ? 0 : 1);
}

const TOTAL = 8;
const step = (n, msg) => console.log(`\n[${n}/${TOTAL}] ${msg}`);
let progress = null;
const fail = (msg) => {
  progress?.fail(msg);
  console.log(`\nFAILED: ${msg}`);
  process.exit(1);
};
const exists = (p) => existsSync(p);

// ---------------------------------------------------------------- 1. check
step(1, "check spec");
const loaded = loadSpec(specArg);
if (!printReport(loaded, { okLine: "spec OK" })) fail("fix the SPEC ERRORS above, then run the same command again");
const spec = loaded.spec;
const slug = spec.slug;
console.log(`${spec.title} - ${spec.width}x${spec.height} - ${spec.scenes.length} scenes - voice ${spec.voice}`);

const voDir = path.join(ROOT, "public", "vo", slug);
const stockDir = path.join(ROOT, "public", "stock", slug);
const outDir = path.join(OUTPUTS, slug);
const videoDir = path.join(outDir, "video");
for (const d of [voDir, stockDir, videoDir, path.join(ROOT, "src", "generated"), path.join(ROOT, ".tmp")]) {
  await mkdir(d, { recursive: true });
}
const ffmpeg = ffmpegPath();

// rough time budget per stage (seconds) -> % done + time left (npm run status)
{
  const stockN = spec.scenes.filter((s) => s.type === "stock" || s.type === "photo").length;
  const newLines = spec.scenes.filter((s) => flags.has("--force-tts") || !exists(path.join(voDir, `${s.id}.wav`))).length;
  const modelCached = exists(path.join(path.dirname(TTS), ".cache", "browser"));
  const words = spec.scenes.reduce((n, s) => n + s.say.split(/\s+/).length, 0);
  const videoSec = words / 2.6 + spec.scenes.length * 0.4;
  progress = createProgress(outDir, slug, {
    pexels: stockN * 4,
    voice: newLines ? newLines * 5 + (modelCached ? 8 : 180) : 0,
    trim: newLines * 0.3,
    build: 2,
    render: flags.has("--no-render") ? 0 : videoSec * 3 + 15,
    verify: flags.has("--no-render") ? 0 : 6,
  });
  progress.set("pexels", 0, "starting");
}

// ---------------------------------------------------------------- 2. pexels
step(2, "pexels videos + photos");
const readJson = async (p, fallback) => {
  try {
    return JSON.parse(await readFile(p, "utf8"));
  } catch {
    return fallback;
  }
};
const rejected = new Set((await readJson(path.join(stockDir, "rejected.json"), [])).map(String));
const stockMap = {};
const usedIds = new Set();
const maxH = spec.height; // never download larger than the canvas
// 16:9 videos: landscape clips only. 9:16 videos: any clip - portrait ones fill the
// frame, landscape ones are shown centred over a blurred copy of themselves (engine).
const vertical = spec.height > spec.width;
const orientationArgs = vertical ? [] : ["--orientation", "landscape"];

async function searchPexels(query) {
  const out = path.join(ROOT, ".tmp", `search-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
  const r = await run(
    process.execPath,
    [PEXELS, "search", "-q", query, "--type", "video", ...orientationArgs, "--max-rendition-height", String(maxH), "--limit", "15", "--out", out],
    { capture: true, allowFail: true },
  );
  const text = exists(out) ? await readFile(out, "utf8") : "";
  await rm(out, { force: true });
  if (r.code !== 0 && !text) throw new Error((r.err || r.out).trim().split("\n").pop() || "search failed");
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith("{"))
    .map((l) => JSON.parse(l))
    .filter((rec) => rec.type === "video");
}

const ratio = spec.width / spec.height;
const pickBest = (results) =>
  [...results].sort((a, b) => Math.abs(a.width / a.height - ratio) - Math.abs(b.width / b.height - ratio))[0] || null;

async function findClip(id) {
  const files = await readdir(stockDir).catch(() => []);
  return files.find((f) => (f.includes(`-${id}-`) || f.includes(`-${id}.`) || f.startsWith(`${id}`)) && /\.(mp4|mov|webm|m4v)$/i.test(f)) || null;
}

async function download(id, maxHeight = maxH) {
  const have = await findClip(id);
  if (have) return have;
  const r = await run(
    process.execPath,
    [PEXELS, "ids", String(id), "--max-rendition-height", String(maxHeight), "--download", stockDir],
    { capture: true, allowFail: true },
  );
  const file = await findClip(id);
  if (!file) throw new Error(`download of Pexels video ${id} failed${r.err ? `: ${r.err.trim().split("\n").pop()}` : ""}`);
  return file;
}

// Pexels keeps the exact words first; if they find nothing we fetch a real photo of
// exactly that (Wikimedia/Openverse/Archive/web) before ever falling back to one generic word.
const words = (q) => q.split(/\s+/).filter(Boolean);
const exactQueries = (q) => [...new Set([q, words(q).slice(0, 3).join(" ")])];
const looseQueries = (q) => [...new Set(words(q).length > 1 ? [words(q).slice(-1)[0], words(q)[0]] : [])];

const photoMapPath = path.join(stockDir, "photo-map.json");
const photoCache = await readJson(photoMapPath, {});
const usedImages = new Set();

async function usePhoto(scene, query) {
  const cached = photoCache[scene.id];
  if (cached && cached.query === query && !rejected.has(cached.image) && exists(path.join(stockDir, cached.file))) {
    usedImages.add(cached.image);
    return cached;
  }
  const avoid = new Set([...rejected, ...usedImages]);
  const p = await fetchPhoto(query, { dir: stockDir, name: `photo-${scene.id}`, width: spec.width, height: spec.height, avoid, log: console.log });
  const rec = { query, file: p.file, width: p.width, height: p.height, source: p.source, title: p.title, license: p.license, free: p.free, author: p.author, page: p.page, image: p.image };
  photoCache[scene.id] = rec;
  usedImages.add(p.image);
  await writeFile(photoMapPath, JSON.stringify(photoCache, null, 2));
  return rec;
}

const SOURCE_NAME = { commons: "Wikimedia Commons", openverse: "Openverse", archive: "Internet Archive", ddg: "Web", bing: "Web" };
function applyPhoto(scene, p, label, why) {
  scene.type = "photo";
  scene.src = `stock/${slug}/${p.file}`;
  scene.mediaAspect = Number((p.width / p.height).toFixed(3));
  scene.credit = `${SOURCE_NAME[p.source] || p.source}${p.free ? ` · ${p.license}` : ""}`;
  stockMap[scene.id] = {
    clipId: p.image,
    kind: "photo",
    query: p.query,
    title: p.title || "",
    creator: p.author || "",
    license: p.license,
    free: p.free,
    pageUrl: p.page,
    file: p.file,
  };
  console.log(`${label} ok photo ${p.width}x${p.height} from ${p.source}${p.free ? ` (${p.license})` : " (licence unknown - check before publishing)"}${why ? ` - ${why}` : ""}`);
}

const pexelsErrors = [];
const stockScenes = spec.scenes.filter((s) => s.type === "stock" || s.type === "photo");
for (const [i, scene] of stockScenes.entries()) {
  const label = `media ${i + 1}/${stockScenes.length} ${scene.id}`;
  const tick = () => progress.set("pexels", (i + 1) / stockScenes.length, `pexels/photos ${i + 1}/${stockScenes.length}`);
  try {
    if (scene.type === "photo") {
      applyPhoto(scene, await usePhoto(scene, scene.photo), label);
      tick();
      continue;
    }
    let rec = null;
    let usedQuery = scene.query;
    if (scene.stockId) {
      rec = { id: String(scene.stockId), title: `Pexels ${scene.stockId}`, pageUrl: `https://www.pexels.com/video/${scene.stockId}/`, creator: {} };
    } else {
      const tryPexels = async (queries) => {
        for (const q of queries) {
          const results = (await searchPexels(q)).filter((r) => !rejected.has(String(r.id)));
          const fresh = results.filter((r) => !usedIds.has(String(r.id)));
          const best = pickBest(fresh.length ? fresh : results);
          if (best) {
            usedQuery = q;
            return best;
          }
        }
        return null;
      };
      rec = await tryPexels(exactQueries(scene.query));
      // Names and years (Eisenhower, 1944, GTA) must show up in the clip's title/description/tags,
      // otherwise Pexels gave a generic look-alike: use a real photo of the exact thing instead.
      let missing = [];
      if (rec) {
        const hay = `${rec.title} ${rec.description || ""} ${(rec.tags || []).join(" ")}`.toLowerCase();
        missing = scene.query.split(/\s+/).filter((w) => /^\d{4}s?$/.test(w) || /^[A-Z][A-Za-z0-9]/.test(w)).filter((w) => !hay.includes(w.toLowerCase()));
      }
      if (rec && missing.length) {
        try {
          applyPhoto(scene, await usePhoto(scene, scene.query), label, `Pexels clip didn't show ${missing.join(", ")}`);
          tick();
          continue;
        } catch {
          console.log(`${label} no photo for "${scene.query}" - keeping the closest Pexels clip`);
        }
      }
      if (!rec) {
        try {
          applyPhoto(scene, await usePhoto(scene, scene.query), label, "no Pexels video for these words");
          tick();
          continue;
        } catch (e) {
          console.log(`${label} no photo either (${e.message.split("\n")[0]})`);
        }
        rec = await tryPexels(looseQueries(scene.query));
      }
    }
    if (!rec) {
      pexelsErrors.push(`${scene.id}: no Pexels video or photo for "${scene.query}" - use simpler, common words (e.g. "city street night")`);
      console.log(`${label} NONE for "${scene.query}"`);
      continue;
    }
    const landscapeClip = rec.width && rec.height && rec.width > rec.height;
    // a landscape clip in a 9:16 frame is shown ~1080 px wide, so 1080p is plenty
    const file = await download(rec.id, vertical && landscapeClip ? 1080 : maxH);
    scene.src = `stock/${slug}/${file}`;
    if (rec.width && rec.height) scene.mediaAspect = Number((rec.width / rec.height).toFixed(3));
    usedIds.add(String(rec.id));
    stockMap[scene.id] = {
      clipId: String(rec.id),
      query: usedQuery,
      title: rec.title || "",
      creator: rec.creator?.name || "",
      pageUrl: rec.pageUrl || `https://www.pexels.com/video/${rec.id}/`,
      file,
    };
    console.log(`${label} ok Pexels clip ${rec.id}${usedQuery !== scene.query ? ` (searched "${usedQuery}")` : ""}`);
    tick();
  } catch (e) {
    pexelsErrors.push(`${scene.id}: ${e.message.split("\n")[0]}`);
    console.log(`${label} FAIL ${e.message.split("\n")[0]}`);
  }
}
await writeFile(path.join(stockDir, "stock-map.json"), JSON.stringify(stockMap, null, 2));
if (pexelsErrors.length) {
  console.log("\nPEXELS ERRORS:");
  pexelsErrors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
  fail('edit the "query" of the scenes above (or check your internet), then run the same command again');
}

// ---------------------------------------------------------------- 3. voice (TTS)
step(3, "voiceover (snipsound TTS)");
const linesPath = path.join(voDir, "lines.json");
const lines = await readJson(linesPath, {});
const lineKey = (s) => JSON.stringify([s.say, spec.voice, spec.speed]);
const finalWav = (s) => path.join(voDir, `${s.id}.wav`);
const rawWav = (s) => path.join(voDir, `${s.id}.raw.wav`);
const todo = spec.scenes.filter((s) => flags.has("--force-tts") || !exists(finalWav(s)) || lines[s.id] !== lineKey(s));
console.log(`${spec.scenes.length - todo.length} lines reused, ${todo.length} to record`);

if (todo.length) {
  const browser = findBrowser();
  if (!browser) fail("no browser for TTS. Run: npm install   (it downloads one automatically), then run the same command again");
  for (let attempt = 1; attempt <= 2; attempt++) {
    const pending = todo.filter((s) => !exists(rawWav(s)) || attempt === 1);
    if (!pending.length) break;
    if (attempt === 2) console.log(`retrying ${pending.length} failed line(s)...`);
    for (const s of pending) await rm(rawWav(s), { force: true });
    const jobsFile = path.join(ROOT, ".tmp", `tts-${slug}.json`);
    await writeFile(jobsFile, JSON.stringify(pending.map((s) => ({ text: s.say, out: rawWav(s), voice: spec.voice, speed: spec.speed, lang: spec.lang }))));
    await run(process.execPath, [TTS, "batch", jobsFile, "--browser", browser, "--timeout", "240"], {
      cwd: path.dirname(TTS),
      allowFail: true,
      onLine: (l) => {
        if (!l.trim()) return;
        console.log(l.replace(/ -> .*$/, ""));
        const m = l.match(/^TTS (\d+)\/(\d+)/);
        if (m) progress.set("voice", Number(m[1]) / Number(m[2]), `voice ${m[1]}/${m[2]}`);
      },
    });
    if (todo.every((s) => exists(rawWav(s)))) break;
  }
  const missing = todo.filter((s) => !exists(rawWav(s)));
  if (missing.length) {
    fail(`TTS failed for: ${missing.map((s) => s.id).join(", ")}. Check internet, then run the same command again (finished lines are kept)`);
  }

  // ---------------------------------------------------------------- 4. trim
  step(4, "trim silence");
  const AF =
    "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.06," +
    "areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.12,areverse";
  for (const s of todo) {
    const raw = rawWav(s);
    const out = finalWav(s);
    let ok = false;
    if (ffmpeg) {
      const r = await run(ffmpeg, ["-y", "-v", "error", "-i", raw, "-af", AF, "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", out], {
        capture: true,
        allowFail: true,
      });
      const d = r.code === 0 ? await probeWav(out) : null;
      ok = Boolean(d && d > 0.3);
    }
    if (!ok) await copyFile(raw, out); // never lose the voice: fall back to the untrimmed take
    lines[s.id] = lineKey(s);
    await rm(raw, { force: true });
    progress.set("trim", (todo.indexOf(s) + 1) / todo.length, "trimming silence");
  }
  await writeFile(linesPath, JSON.stringify(lines, null, 2));
  console.log(ffmpeg ? `trimmed ${todo.length} line(s)` : "FFmpeg missing - kept untrimmed audio (run npm install to fix)");
} else {
  step(4, "trim silence - nothing new");
}

const durations = {};
for (const s of spec.scenes) {
  const d = await probeWav(finalWav(s));
  if (!d || d < 0.2) fail(`audio for ${s.id} is empty. Run: npm run make -- ${specArg} --force-tts`);
  durations[s.id] = d;
}

// ---------------------------------------------------------------- 5. captions
step(5, "captions");
const LEAD = 0.04;
function timeWords(text, dur) {
  const words = text.split(/\s+/).filter(Boolean);
  // weight = letters (vowel groups count extra) + pause after punctuation
  const weight = (w, last) => {
    const letters = w.replace(/[^\p{L}\p{N}]/gu, "").length || 1;
    const syl = (w.toLowerCase().match(/[aeiouy]+/g) || []).length;
    let pause = 0;
    if (!last) {
      if (/[,;:]$/.test(w)) pause = 3;
      if (/[—–-]$/.test(w)) pause = 4;
      if (/[.!?]$/.test(w)) pause = 5;
    }
    return { talk: letters * 0.6 + syl * 1.4 + 1, pause };
  };
  const ws = words.map((w, i) => weight(w, i === words.length - 1));
  const total = ws.reduce((n, x) => n + x.talk + x.pause, 0);
  const span = Math.max(0.1, dur - LEAD - 0.05);
  let t = LEAD;
  return words.map((w, i) => {
    const talk = (ws[i].talk / total) * span;
    const row = { text: w, start: Number(t.toFixed(3)), end: Number((t + talk).toFixed(3)) };
    t += talk + (ws[i].pause / total) * span;
    return row;
  });
}
const captions = {};
for (const s of spec.scenes) captions[s.id] = timeWords(s.caption || s.say, durations[s.id]);
await writeFile(
  path.join(ROOT, "src", "captions.ts"),
  "// Generated by scripts/pipeline.mjs - do not edit by hand.\n" +
    "export type CaptionChunk = { text: string; start: number; end: number };\n\n" +
    `export const captions: Record<string, CaptionChunk[]> = ${JSON.stringify(captions, null, 2)};\n`,
);
console.log(`${Object.values(captions).reduce((n, c) => n + c.length, 0)} caption words`);

// ---------------------------------------------------------------- 6. build
step(6, "build");
progress.set("build", 0.5, "building");
const TAIL = 0.18; // breathing room after each line
let totalFrames = 0;
const KEEP = [
  "id", "type", "durationInFrames", "vo", "captionId", "captionText", "captionPos", "src", "startFrom",
  "kicker", "headline", "sub", "align", "panelTitle", "rows", "badge", "left", "right", "value", "label", "cta",
  "bg", "fg", "muted", "accent", "top", "style", "motion", "credit", "mediaAspect",
];
const resolvedScenes = spec.scenes.map((s) => {
  const durationInFrames = Math.max(1, Math.round((durations[s.id] + TAIL) * spec.fps));
  totalFrames += durationInFrames;
  const full = { ...s, durationInFrames, vo: `vo/${slug}/${s.id}.wav`, captionId: s.id, captionText: s.caption || s.say };
  return Object.fromEntries(KEEP.filter((k) => full[k] !== undefined && full[k] !== null).map((k) => [k, full[k]]));
});
const resolved = { slug, title: spec.title, width: spec.width, height: spec.height, fps: spec.fps, theme: spec.theme, scenes: resolvedScenes };
await writeFile(
  path.join(ROOT, "src", "generated", "spec.ts"),
  "// Generated by scripts/pipeline.mjs - do not edit by hand.\n" +
    'import type { VideoSpec } from "../engine/types";\n\n' +
    `export const videoSpec: VideoSpec = ${JSON.stringify(resolved, null, 2)};\n`,
);
const seconds = totalFrames / spec.fps;
console.log(`${resolvedScenes.length} scenes, ${seconds.toFixed(1)}s (${stockScenes.filter((x) => x.type === "stock").length} Pexels videos, ${stockScenes.filter((x) => x.type === "photo").length} photos, ${resolvedScenes.length - stockScenes.length} CSS screens)`);

// package: everything about this video next to the render
await mkdir(path.join(outDir, "audio"), { recursive: true });
for (const s of spec.scenes) await copyFile(finalWav(s), path.join(outDir, "audio", `${s.id}.wav`));
await writeFile(path.join(outDir, "spec.json"), JSON.stringify(resolved, null, 2));
await writeFile(path.join(outDir, "captions.json"), JSON.stringify(captions, null, 2));
const srtTime = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
};
const srt = [];
let cursor = 0;
for (const s of resolvedScenes) {
  const t0 = cursor / spec.fps;
  for (const c of captions[s.id]) srt.push(`${srt.length + 1}\n${srtTime(t0 + c.start)} --> ${srtTime(t0 + c.end)}\n${c.text}\n`);
  cursor += s.durationInFrames;
}
await writeFile(path.join(outDir, "captions.srt"), srt.join("\n"));
await writeFile(
  path.join(outDir, "script.txt"),
  [
    spec.title,
    "",
    ...resolvedScenes.map((s, i) => {
      const src = spec.scenes[i];
      const vis = s.type === "stock" ? `Pexels ${stockMap[s.id]?.clipId} "${stockMap[s.id]?.query}"` : s.type === "photo" ? `photo "${stockMap[s.id]?.query}" ${stockMap[s.id]?.pageUrl}` : `CSS ${s.type}`;
      return `${String(i + 1).padStart(2, "0")} ${s.id} [${vis}] ${(s.durationInFrames / spec.fps).toFixed(1)}s: ${src.say}`;
    }),
    "",
  ].join("\n"),
);
await writeFile(
  path.join(outDir, "CREDITS.md"),
  [
    "# Credits",
    "",
    "Videos from Pexels (https://www.pexels.com), free to use under the Pexels License.",
    "Photos: licence per line below. \"unknown\" = web image, check its page before publishing.",
    "",
    ...Object.values(stockMap).map((c) => `- ${c.kind === "photo" ? "Photo" : "Video"}: ${c.title || `Pexels ${c.clipId}`}${c.creator ? ` by ${c.creator}` : ""}${c.kind === "photo" ? ` (licence: ${c.free ? c.license : "unknown"})` : ""} - ${c.pageUrl}`),
    "",
    `Voiceover: snipsound (${spec.voice}, speed ${spec.speed})`,
    "",
  ].join("\n"),
);
await writeFile(
  path.join(outDir, "metadata.json"),
  JSON.stringify(
    {
      slug,
      title: spec.title,
      specFile: path.relative(WORKSPACE, loaded.path),
      width: spec.width,
      height: spec.height,
      fps: spec.fps,
      frames: totalFrames,
      durationSeconds: Number(seconds.toFixed(3)),
      voice: spec.voice,
      speed: spec.speed,
      stockMap,
      generatedAt: new Date().toISOString(),
    },
    null,
    2,
  ),
);

// ---------------------------------------------------------------- 7. render
const outFile = optValue("--out") ? path.resolve(optValue("--out")) : path.join(videoDir, `${slug}-${spec.width}x${spec.height}.mp4`);
if (flags.has("--no-render")) {
  step(7, "render skipped (--no-render)");
  console.log(`\nREADY (not rendered): ${outDir}`);
  process.exit(0);
}
step(7, `render (${seconds.toFixed(0)}s of video - this takes a few minutes)`);
const cli = remotionCli();
if (!cli) fail("video engine not installed. Run: npm install   then run the same command again");
let lastPct = -10;
const r = await run(process.execPath, [cli, "render", "Video", outFile, "--port=3123", "--log=info"], {
  cwd: ROOT,
  allowFail: true,
  onLine: (l) => {
    const m = l.match(/Rendered (\d+)\/(\d+)/) || l.match(/(\d+)\/(\d+)/);
    if (m) {
      const pct = Math.floor((Number(m[1]) / Number(m[2])) * 100);
      if (pct >= lastPct + 5) {
        lastPct = pct - (pct % 5);
        console.log(`render ${lastPct}%`);
        progress.set("render", pct / 100, `render ${lastPct}%`);
      }
    } else if (/error|Error|failed/.test(l)) console.log(l);
  },
});
if (r.code !== 0 || !exists(outFile)) {
  console.log((r.err || "").trim().split("\n").slice(-15).join("\n"));
  fail("render failed - the error is above. Run: npm run doctor");
}
console.log(`rendered ${((await stat(outFile)).size / 1024 / 1024).toFixed(1)} MB`);

// ---------------------------------------------------------------- 8. verify
step(8, "verify");
progress.set("verify", 0.5, "verifying");
const report = await verifyVideo(slug);
printVerify(report);
progress.done(outFile, report.pass);
if (!report.pass) fail("verify found problems (listed above)");
console.log(`\nDONE: ${outFile}`);
console.log(`VIDEO LINK: [Open the video](${fileLink(outFile)})`);
console.log("(agent: paste the VIDEO LINK line above to the user exactly as printed, so they can click it)");
