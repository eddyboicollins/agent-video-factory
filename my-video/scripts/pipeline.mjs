#!/usr/bin/env node
/**
 * npm run make -- specs/<slug>.json
 *
 *   1. check     validate the spec (same rules as `npm run check`)
 *   2. pexels    find + download one Pexels VIDEO per "stock" scene
 *   3. voice     Kokoro in Node for English + French voices (no browser); snipsound in a browser for other languages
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
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSpec, printReport } from "../../cli/lib/spec.mjs";
import {
  ENGINE as ROOT,
  OUTPUTS,
  PEXELS,
  TTS,
  KOKORO_TTS,
  isKokoroVoice,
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
import { lintHtmlScenes } from "../../cli/lib/layout-lint.mjs";
import { downloadImage, imageSize } from "../../tools/images/images.js";
import { notify } from "../../cli/lib/notify.mjs";
import { renderJob, stopRender } from "../../cli/lib/render-job.mjs";
import { resolveClip } from "../../cli/lib/webvideo.mjs";
import { aiCode, makeAiImage, resolveAi } from "../../cli/lib/aiimage.mjs";
import { markSeen, unseenScenes } from "../../cli/lib/vision.mjs";
import { approvalReport, approvalState } from "../../cli/lib/approvals.mjs";
// "ai": a CODE, or a prompt already made into an image earlier
const resolveAiFor = (scene) => resolveAi(scene.ai) || resolveAi(aiCode(scene.ai, spec.height > spec.width ? "9:16" : "16:9"));

const imageDims = async (file) => {
  try {
    return imageSize(await readFile(file));
  } catch {
    return null;
  }
};

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
/** true inside the background worker that does the real work */
const WORKER = flags.has("--worker");
/** npm run assets: find + check media for every scene, write the picks into the spec, stop (no voice, no render) */
const ASSETS = flags.has("--assets");
/** npm run preview-scenes: media + design, timed from the words (no voice), rendered as still pictures - nothing final */
const PREVIEW = flags.has("--preview");
/** npm run voice: record + merge the full narration and stop - the user hears it before any shot is made */
const VOICE = flags.has("--voice");
const optValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const specArg = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--out");

if (!specArg || flags.has("--help")) {
  console.log("usage: npm run make -- specs/<slug>.json   [--force-tts] [--no-render] [--out file.mp4]");
  console.log("       npm run voice -- specs/<slug>.json   (record + merge the full voiceover, stop before shots)");
  console.log('no spec yet? create one: npm run new -- "your topic" --aspect 9:16 --seconds 60');
  process.exit(specArg ? 0 : 1);
}

const TOTAL = 8;
const step = (n, msg) => console.log(`\n[${n}/${TOTAL}] ${msg}`);
let progress = null;
const fail = (msg) => {
  progress?.fail(msg);
  console.log(`\nFAILED: ${msg}`);
  if (WORKER) notify("Video failed", `${String(msg).slice(0, 200)} - ask your agent to run: npm run status`);
  process.exit(1);
};
const exists = (p) => existsSync(p);

// ---------------------------------------------------------------- 1. check
step(1, "check spec");
const loaded = loadSpec(specArg);
if (!printReport(loaded, { okLine: "spec OK" })) fail("fix the SPEC ERRORS above, then run the same command again");
if (!WORKER && !ASSETS && !PREVIEW && !VOICE && loaded.spec.scenes.some((s) => s.type === "html")) {
  const lint = await lintHtmlScenes(loaded.spec);
  for (const w of lint.warnings) console.log(`warn: ${w}`);
  if (lint.errors.length) {
    console.log("\nLAYOUT ERRORS:");
    lint.errors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
    fail("fix the html scenes above (npm run check shows the same list), then run the same command again");
  }
  console.log("layout OK");
}
const spec = loaded.spec;
const slug = spec.slug;
// the spec as written (scenes exactly as the agent left them) - the visual review tracks these
const rawSpec = (() => {
  try {
    return JSON.parse(readFileSync(loaded.path, "utf8").replace(/^﻿/, ""));
  } catch {
    return {};
  }
})();
const VISUAL = rawSpec.review === "visual";
// Approval workflow: script -> voice -> every scene. Nothing is rendered on the agent's word alone.
const WORKFLOW = rawSpec.workflow === "approve";
if (!WORKER && !ASSETS && !PREVIEW && !VOICE && WORKFLOW) {
  const state = approvalState(rawSpec);
  if (!state.allApproved) {
    const rel = path.relative(WORKSPACE, loaded.path).split(path.sep).join("/");
    console.log(`\nNOT STARTED - approval gate. The user has not approved every stage yet:\n`);
    console.log(approvalReport(state, { spec: rel }));
    console.log("\nShow the user the script / the voiceover link / the scene pictures. Ask. Record only their explicit yes: npm run approve -- " + rel + " --script | --voice | --scene <id>");
    process.exit(1);
  }
  // every scene must have been previewed after its last change - the user cannot approve a picture nobody made
  const unseen = unseenScenes(rawSpec.slug, rawSpec.scenes);
  if (unseen.length) {
    const rel = path.relative(WORKSPACE, loaded.path).split(path.sep).join("/");
    console.log(`\nNOT STARTED - ${unseen.length} scene(s) were never shown as a picture since they last changed:`);
    console.log(unseen.slice(0, 40).join(", ") + (unseen.length > 40 ? ", ..." : ""));
    console.log(`Run: npm run preview-scenes -- ${rel} --scenes ${unseen.slice(0, 40).join(",")}, then open every SHEET for the user (browser.tabs.open) and ask scene by scene.`);
    process.exit(1);
  }
}
console.log(`${spec.title} - ${spec.width}x${spec.height} - ${spec.scenes.length} scenes - voice ${spec.voice}`);

// every footage scene must have a checked pick (npm run assets) before rendering
const needsMedia = (s) => s.type === "stock" || s.type === "photo" || ((s.type === "html" || s.type === "block") && (s.query || s.photo || s.photoUrl || s.stockId || s.clip || s.ai));
const unpicked = spec.scenes.filter((s) => needsMedia(s) && !s.stockId && !s.photoUrl && !s.clip && !s.ai);
if (!WORKER && !ASSETS && !PREVIEW && !VOICE && !flags.has("--auto") && unpicked.length) {
  console.log(`\n${unpicked.length} scene(s) have no checked media yet: ${unpicked.map((s) => s.id).join(", ")}`);
  fail(`run: npm run assets -- ${path.relative(WORKSPACE, loaded.path).split(path.sep).join("/")}  - read its report, fix bad picks, then make again`);
}

const voDir = path.join(ROOT, "public", "vo", slug);
const stockDir = path.join(ROOT, "public", "stock", slug);
const outDir = path.join(OUTPUTS, slug);
const videoDir = path.join(outDir, "video");
for (const d of [voDir, stockDir, videoDir, path.join(ROOT, "src", "generated"), path.join(ROOT, ".tmp")]) {
  await mkdir(d, { recursive: true });
}
const ffmpeg = ffmpegPath();
// Kokoro voices (English, French ff_siwis) record in Node (no browser, no waiting for other videos); --snipsound forces the browser way
const useKokoro = isKokoroVoice(spec.voice) && exists(path.join(WORKSPACE, "node_modules", "kokoro-js")) && !flags.has("--snipsound");

// rough time budget per stage (seconds) -> % done + time left (npm run status)
{
  const stockN = spec.scenes.filter((s) => s.type === "stock" || s.type === "photo").length;
  const newLines = spec.scenes.filter((s) => flags.has("--force-tts") || !exists(path.join(voDir, `${s.id}.wav`))).length;
  const modelCached = useKokoro ? exists(path.join(path.dirname(KOKORO_TTS), ".cache", "onnx-community")) : exists(path.join(path.dirname(TTS), ".cache", "browser"));
  const words = spec.scenes.reduce((n, s) => n + s.say.split(/\s+/).length, 0);
  const videoSec = words / 2.6 + spec.scenes.length * 0.4;
  const budget = {
    pexels: stockN * 4,
    voice: newLines ? newLines * 5 + (modelCached ? 8 : 180) : 0,
    trim: newLines * 0.3,
    build: 2,
    render: flags.has("--no-render") ? 0 : videoSec * 3 + 15,
    verify: flags.has("--no-render") ? 0 : 6,
  };

  // ---- hand off to a background worker and return at once (default).
  // Agents that wait on a long-running shell keep polling it; with nothing left
  // running in their shell they reply and stop. A desktop notification brings the link.
  if (!WORKER && !ASSETS && !PREVIEW && !VOICE && !flags.has("--foreground") && !flags.has("--no-render")) {
    // the user chose a visual review: every scene must have been looked at (preview) since it last changed
    if (VISUAL) {
      const left = unseenScenes(slug, rawSpec.scenes || []);
      if (left.length) {
        const rel = path.relative(WORKSPACE, loaded.path).split(path.sep).join("/");
        console.log(`
NOT STARTED - the user chose to have every scene looked at before rendering, and ${left.length} scene(s) were not previewed since they last changed:`);
        console.log(left.slice(0, 40).join(", ") + (left.length > 40 ? ", ..." : ""));
        console.log(`Run: npm run preview-scenes -- ${rel} --scenes ${left.slice(0, 40).join(",")}`);
        console.log("Keep the SHEET/FOOTAGE pictures in your reply for the user and open the GALLERY page in the app, fix what is wrong, then make again.");
        process.exit(1);
      }
    }
    const progFile = path.join(outDir, "progress.json");
    const job = renderJob(outDir);
    if (job.running && flags.has("--restart")) {
      const r = stopRender(outDir);
      console.log(`RESTART: ${r.line}.`);
      if (!r.stopped) process.exit(1);
      await new Promise((res) => setTimeout(res, 1500)); // let the old job's files close
    } else if (job.running) {
      const p = job.progress;
      console.log(`\nALREADY RENDERING ${slug}: ${p.percent}% done (${p.detail}).`);
      console.log(`To throw it away and render again with the current spec: npm run make -- ${path.relative(WORKSPACE, loaded.path).split(path.sep).join("/")} --restart`);
      console.log("Only do that if the user wants it redone. Otherwise do nothing now: a notification with the video appears when it's done.");
      process.exit(0);
    }
    const minutes = Math.max(1, Math.ceil(Object.values(budget).reduce((a, b) => a + b, 0) / 60));
    const logFile = path.join(outDir, "make.log");
    const fd = openSync(logFile, "w");
    const passThrough = argv.filter((a) => a !== specArg && a !== "--restart");
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), loaded.path, "--worker", ...passThrough], {
      cwd: WORKSPACE,
      detached: true,
      stdio: ["ignore", fd, fd],
      windowsHide: true,
    });
    child.unref();
    writeFileSync(path.join(outDir, "worker.pid"), String(child.pid));
    // fresh progress file so the window never shows the previous run's result
    await writeFile(progFile, JSON.stringify({ slug, status: "running", percent: 0, etaSeconds: minutes * 60, step: "pexels", detail: "starting", startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, null, 2));
    // a live progress window for the person (bar, current step, time left) - the agent never reads it
    let windowOpened = false;
    // no window by default: the render is a job the agent follows (progress.json). --window / VIDEO_WINDOW=1 brings it back.
    if (process.platform === "win32" && !flags.has("--no-window") && (flags.has("--window") || process.env.VIDEO_WINDOW === "1")) {
      try {
        const watch = path.join(WORKSPACE, "cli", "watch.mjs");
        spawn("cmd.exe", ["/d", "/c", `start "Video render" "${process.execPath}" "${watch}" ${slug}`], {
          cwd: WORKSPACE,
          detached: true,
          stdio: "ignore",
          windowsHide: true,
          windowsVerbatimArguments: true,
        }).unref();
        windowOpened = true;
      } catch {
        /* the window is a nice-to-have */
      }
    }
    console.log(`\nRENDERING STARTED in the background: "${spec.title}", about ${minutes} min.`);
    if (windowOpened) console.log("A progress window opened for the user (current step, time left).");
    else console.log(`No window: progress is in outputs/${slug}/progress.json - the agent reads it with video_status / video_job (npm run watch opens a window if the user wants one).`);
    console.log(`A desktop notification will pop up when the video is ready (click it to open the video).`);
    console.log("");
    console.log(`AGENT: you are DONE starting it. Tell the user roughly: "Rendering in the background, about ${minutes} min${windowOpened ? " - progress is in the Video render window" : " - I can fetch the link when it is done"}. You'll get a notification when it is ready."`);
    console.log("Then stop: no polling loops, no sleeping. You can keep talking or do other work; get the result later with video_job (the render job) or run `npm run status` once when the user asks.");
    process.exit(0);
  }

  // assets / preview never touch the render's progress file (a render of this video may be running)
  progress = ASSETS || PREVIEW || VOICE ? { set() {}, done() {}, fail() {} } : createProgress(outDir, slug, budget);
  progress.set("pexels", 0, "starting");
}

// ---------------------------------------------------------------- 2. pexels
step(2, VOICE ? "pexels skipped (voice preview only)" : "pexels videos + photos");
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
    [PEXELS, "search", "-q", query, "--type", "video", ...orientationArgs, "--max-rendition-height", String(maxH), "--limit", ASSETS ? "24" : "15", "--out", out],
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

/** Full record (title, tags, size, duration) of one Pexels video the agent picked by id. */
async function pexelsById(id) {
  const out = path.join(ROOT, ".tmp", `id-${id}-${Date.now()}.jsonl`);
  await run(process.execPath, [PEXELS, "ids", String(id), "--max-rendition-height", String(maxH), "--out", out], { capture: true, allowFail: true });
  const text = exists(out) ? await readFile(out, "utf8") : "";
  await rm(out, { force: true });
  const rec = text.split(/\r?\n/).filter((l) => l.trim().startsWith("{")).map((l) => JSON.parse(l))[0];
  if (!rec) throw new Error(`Pexels video ${id} not found - check the id (npm run pexels -- "words" lists real ids)`);
  if (rec.type !== "video") throw new Error(`Pexels ${id} is a photo, not a video - pick a video id from npm run pexels`);
  return rec;
}

// ---- what npm run assets reports per scene (and writes back into the spec)
const mediaReport = {};
const STOPW = new Set(["the", "and", "for", "with", "from", "into", "that", "this", "they", "them", "their", "there", "what", "when", "which", "while", "about", "after", "before", "just", "than", "then", "were", "have", "has", "had", "will", "would", "could", "your", "you", "its", "it's", "our", "are", "was", "but", "not", "all", "can", "one", "more", "most", "very", "every", "into", "over"]);
const keyWords = (t) => [...new Set(String(t || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOPW.has(w)))];
const matchOf = (rec, scene) => {
  const hay = `${rec.title || ""} ${rec.description || ""} ${(rec.tags || []).join(" ")} ${rec.page || ""}`.toLowerCase();
  const want = keyWords(scene.query || scene.photo || "");
  const said = keyWords(scene.say).filter((w) => !want.includes(w));
  return { query: want.filter((w) => hay.includes(w)), queryAll: want, say: said.filter((w) => hay.includes(w)) };
};
const sceneSeconds = (s) => s.say.split(/\s+/).length / 2.6 + 0.4;

/** npm run assets: batch limits - each run finishes in about a minute, so agents never wait on it. */
const BATCH_MS = 55000;
const BATCH_MAX = 12;
const batchStart = Date.now();
const processed = [];
const deferred = [];

/** Write one scene's pick into the spec file right away (re-read first: never lose the agent's edits). */
function savePick(scene) {
  const r = mediaReport[scene.id];
  if (!r) return;
  try {
    const raw = JSON.parse(readFileSync(loaded.path, "utf8").replace(/^﻿/, ""));
    const idx = spec.scenes.indexOf(scene);
    const target = (raw.scenes || []).find((x) => x && x.id === scene.id) || raw.scenes?.[idx];
    if (!target || typeof target !== "object") return;
    delete target.stockId;
    delete target.photoUrl;
    Object.assign(target, r.pick);
    writeFileSync(loaded.path, JSON.stringify(raw, null, 2) + "\n");
  } catch (e) {
    console.log(`(could not save the pick for ${scene.id}: ${e.message})`);
  }
}

/** npm run assets: print what this batch got, flag doubtful picks. Picks are already saved. */
function assetsReport() {
  const rel = path.relative(WORKSPACE, loaded.path).split(path.sep).join("/");
  const footage = spec.scenes.filter(needsMedia);
  // media already used by scenes picked in earlier runs (for duplicate checks)
  const used = new Map();
  for (const s of footage) {
    if (processed.includes(s.id)) continue;
    if (s.stockId) used.set(JSON.stringify({ stockId: Number(s.stockId) }), s.id);
    if (s.photoUrl) used.set(JSON.stringify({ photoUrl: s.photoUrl }), s.id);
  }
  let checks = 0;
  let missing = 0;
  if (processed.length) console.log(`\nASSETS REPORT - ${processed.length} scene(s) this run. Lines with CHECK need your decision.\n`);
  for (const id of processed) {
    const s = spec.scenes.find((x) => x.id === id);
    const i = spec.scenes.indexOf(s);
    const r = mediaReport[id];
    const asked = s.query || s.photo || "";
    console.log(`#${i + 1} ${s.id}  say: "${s.say.slice(0, 110)}" (~${sceneSeconds(s).toFixed(1)}s)`);
    if (asked) console.log(`   asked for: "${asked}"`);
    if (!r) {
      missing++;
      console.log(`   NONE: ${(pexelsErrors.find((e) => e.startsWith(s.id + ":")) || "nothing found").replace(/^[^:]+:\s*/, "")}`);
      console.log(`   CHECK: use simpler words in "query", or search yourself: npm run pexels -- "words"  /  npm run images -- "words"\n`);
      continue;
    }
    console.log(`   got: ${r.line}`);
    const m = r.match;
    if (m.queryAll.length) console.log(`   matches your words: ${m.query.length}/${m.queryAll.length}${m.query.length ? ` (${m.query.join(", ")})` : ""}${m.say.length ? ` + from the sentence: ${m.say.join(", ")}` : ""}`);
    const notes = [];
    if (m.queryAll.length && !m.query.length && !m.say.length) notes.push("CHECK: its title/tags share none of your words - probably the wrong shot");
    if (r.kind === "pexels" && r.duration && r.duration + 0.5 < sceneSeconds(s)) notes.push(`CHECK: clip is ${r.duration}s but the scene is ~${sceneSeconds(s).toFixed(1)}s - pick a longer clip`);
    if (r.kind === "photo" && r.width && r.width < 1000) notes.push(`CHECK: photo is only ${r.width}px wide - will look soft`);
    const key = JSON.stringify(r.pick);
    if (used.has(key)) notes.push(`CHECK: same media as ${used.get(key)} - pick a different one`);
    used.set(key, s.id);
    if (r.why) notes.push(`note: ${r.why}, so a real photo was used`);
    if (r.searched) notes.push(`note: your words found nothing, it searched "${r.searched}"`);
    for (const n of notes) console.log(`   ${n}`);
    checks += notes.filter((n) => n.startsWith("CHECK")).length;
    if (r.alts?.length) console.log(`   other clips: ${r.alts.join(" | ")}  -> to swap set "stockId": <id>`);
    console.log("");
  }
  const done = footage.length - deferred.length - missing;
  console.log(`media: ${done} of ${footage.length} footage scenes have a pick (saved in ${rel}).`);
  if (missing || checks) {
    console.log(`\n${missing} scene(s) without media, ${checks} CHECK line(s) above. For each one, choose:`);
    console.log(`  - another clip from "other clips": set "stockId": <id>`);
    console.log(`  - search yourself: npm run pexels -- "words"  (videos)   or   npm run images -- "words"  (real photos, set "photoUrl")`);
    console.log(`  - new words: change "query" and delete "stockId"/"photoUrl" - the next assets run searches it again`);
    console.log(`  - or make it a design screen instead (text / metric / block / html)`);
    console.log(`  (a CHECK you judged fine can stay)`);
  }
  if (deferred.length || missing) {
    console.log(`\nASSETS NOT DONE: ${deferred.length + missing} scene(s) still need media. Run the same command again now: npm run assets -- ${rel}`);
    console.log("(each run handles the next scenes and takes about a minute - wait for it to finish, don't run it in the background)");
  } else {
    console.log(`\nASSETS DONE - every footage scene has media. Fix any CHECK you disagree with, then: npm run make -- ${rel}`);
  }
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

async function usePhoto(scene, rawQuery) {
  // a video about a named thing: "dog on jetski" -> "GTA 6 dog on jetski", so photos show the thing itself
  const query = spec.subject && rawQuery && !rawQuery.toLowerCase().includes(spec.subject.toLowerCase()) ? `${spec.subject} ${rawQuery}` : rawQuery;
  // the agent picked an exact image (url from npm run images): use exactly that one
  if (scene.photoUrl) {
    const cachedUrl = photoCache[scene.id];
    if (cachedUrl && cachedUrl.image === scene.photoUrl && exists(path.join(stockDir, cachedUrl.file))) return cachedUrl;
    let d = null;
    try {
      d = await downloadImage(scene.photoUrl, path.join(stockDir, `photo-${scene.id}`));
    } catch (e) {
      // a broken pick never kills the video: search by what the photo should show instead
      if (!query) throw new Error(`its photoUrl is not a working image (${e.message}) - pick another one with npm run images and set its code as "photoUrl"`);
      console.log(`  ${scene.id}: chosen photoUrl is broken (${e.message}) - searching real photos of "${query}" instead`);
    }
    if (d) {
    const host = new URL(scene.photoUrl).hostname.replace(/^www\./, "");
    const free = /wikimedia|wikipedia|openverse|archive\.org|flickr|pexels|unsplash|pixabay/.test(host);
    const rec = { query: query || scene.photoUrl, file: path.basename(d.file), width: d.width, height: d.height, source: host, title: scene.photo || host, license: free ? "free/CC (check page)" : "unknown", free, author: "", page: scene.photoUrl, image: scene.photoUrl };
    photoCache[scene.id] = rec;
    await writeFile(photoMapPath, JSON.stringify(photoCache, null, 2));
    return rec;
    }
  }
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
  if (scene.type === "stock") scene.type = "photo"; // html/block scenes keep their type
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
  mediaReport[scene.id] = {
    kind: "photo",
    pick: { photoUrl: p.image },
    line: `photo ${p.width}x${p.height} | ${p.source} | licence: ${p.free ? p.license : "unknown"} | "${String(p.title || "").slice(0, 90)}"\n   link: ${p.page || p.image}`,
    match: matchOf(p, scene),
    width: p.width,
    why,
  };
  console.log(`${label} ok photo ${p.width}x${p.height} from ${p.source}${p.free ? ` (${p.license})` : " (licence unknown - check before publishing)"}${why ? ` - ${why}` : ""}`);
}

const pexelsErrors = [];
// html/block scenes: "image" is a local file (e.g. a brand screenshot) used as-is
for (const s of spec.scenes) {
  if ((s.type === "html" || s.type === "block") && s.image && !s.photo && !s.query && !s.photoUrl && !s.stockId) {
    s.src = s.image;
    const dims = await imageDims(path.join(ROOT, "public", s.image));
    if (dims) s.mediaAspect = Number((dims.width / dims.height).toFixed(3));
  }
}
const stockScenes = VOICE ? [] : spec.scenes.filter((s) => s.type === "stock" || s.type === "photo" || ((s.type === "html" || s.type === "block") && (s.photo || s.query || s.photoUrl || s.stockId || s.clip || s.ai)));
// npm run assets: one run at a time per spec (a second one just says so and exits)
const assetsLock = path.join(outDir, "assets.lock");
if (ASSETS) {
  try {
    if (Date.now() - statSync(assetsLock).mtimeMs < 150000) {
      console.log("\nASSETS ALREADY RUNNING for this spec (started less than 2 min ago).");
      console.log("Do not start another one and do not read any files. Wait for that command's own output.");
      process.exit(0);
    }
  } catch {
    /* not running */
  }
  writeFileSync(assetsLock, String(process.pid));
  // media picked in earlier runs: never pick it again for another scene
  for (const s of stockScenes) {
    if (s.stockId) usedIds.add(String(s.stockId));
    if (s.photoUrl) usedImages.add(s.photoUrl);
  }
  process.on("exit", () => rmSync(assetsLock, { force: true }));
}
for (const [i, scene] of stockScenes.entries()) {
  if (ASSETS) {
    if (scene.stockId || scene.photoUrl || scene.clip || (scene.ai && resolveAiFor(scene))) continue; // picked in an earlier run (delete the pick to search again)
    if (processed.length >= BATCH_MAX || Date.now() - batchStart > BATCH_MS) {
      deferred.push(scene.id);
      continue;
    }
    processed.push(scene.id);
    console.log(`media ${processed.length} (scene ${spec.scenes.indexOf(scene) + 1}) ${scene.id}...`);
  }
  const label = `media ${i + 1}/${stockScenes.length} ${scene.id}`;
  const tick = () => progress.set("pexels", (i + 1) / stockScenes.length, `pexels/photos ${i + 1}/${stockScenes.length}`);
  try {
    if (scene.ai) {
      // an AI image (npm run ai-image code, or a prompt made into an image now)
      const a = resolveAiFor(scene) || (await makeAiImage(scene.ai, vertical ? "9:16" : "16:9", (m) => console.log(`${label} ${m}`)));
      scene.src = `ai/${a.file}`;
      if (a.width && a.height) scene.mediaAspect = Number((a.width / a.height).toFixed(3));
      stockMap[scene.id] = { kind: "photo", clipId: a.code, query: a.prompt, title: `AI image: ${a.prompt.slice(0, 80)}`, creator: a.source, pageUrl: "", license: "AI-generated", free: true, file: a.file };
      mediaReport[scene.id] = { kind: "ai", pick: {}, line: `AI image ${a.code} | ${a.source} | "${a.prompt.slice(0, 80)}"`, match: { queryAll: [], query: [], say: [] }, alts: [] };
      console.log(`${label} ok AI image ${a.code} (${a.source})`);
      tick();
      continue;
    }
    if (scene.clip) {
      // a clip the agent cut from a web video (npm run cut): already on disk in public/clips
      const c = resolveClip(scene.clip);
      if (!c) throw new Error(`clip "${scene.clip}" not found - cut it again (npm run cut)`);
      scene.src = `clips/${c.file}`;
      if (c.width && c.height) scene.mediaAspect = Number((c.width / c.height).toFixed(3));
      if (c.duration) scene.mediaSeconds = c.duration; // shorter than the sentence -> the engine slows it down
      stockMap[scene.id] = { kind: "web", clipId: c.code, query: c.title, title: c.title, creator: c.uploader || c.site || "", pageUrl: c.url, file: c.file };
      console.log(`${label} ok web clip ${c.code} (${c.duration}s of "${String(c.title).slice(0, 50)}")`);
      tick();
      continue;
    }
    if (scene.photoUrl || scene.type === "photo" || scene.photo) {
      applyPhoto(scene, await usePhoto(scene, scene.photo || scene.query), label);
      tick();
      continue;
    }
    let rec = null;
    let usedQuery = scene.query;
    let alts = [];
    if (scene.stockId) {
      rec = await pexelsById(scene.stockId);
    } else {
      const tryPexels = async (queries) => {
        for (const q of queries) {
          const results = (await searchPexels(q)).filter((r) => !rejected.has(String(r.id)));
          const fresh = results.filter((r) => !usedIds.has(String(r.id)));
          const best = pickBest(fresh.length ? fresh : results);
          if (best) {
            alts = fresh.filter((r) => r.id !== best.id).slice(0, 4);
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
    const m = matchOf(rec, scene);
    mediaReport[scene.id] = {
      kind: "pexels",
      pick: { stockId: Number(rec.id) },
      line: `Pexels video ${rec.id} | ${rec.duration ?? "?"}s | ${rec.width ?? "?"}x${rec.height ?? "?"} ${rec.orientation || ""} | "${String(rec.title || "").slice(0, 70)}" | tags: ${(rec.tags || []).slice(0, 8).join(", ")}\n   link: ${rec.pageUrl || `https://www.pexels.com/video/${rec.id}/`}`,
      match: m,
      duration: rec.duration,
      searched: usedQuery !== scene.query ? usedQuery : null,
      alts: alts.map((a) => `${a.id} (${a.duration ?? "?"}s, "${String(a.title || "").slice(0, 50)}")`),
    };
    console.log(`${label} ok Pexels clip ${rec.id}${usedQuery !== scene.query ? ` (searched "${usedQuery}")` : ""}`);
    tick();
  } catch (e) {
    pexelsErrors.push(`${scene.id}: ${e.message.split("\n")[0]}`);
    console.log(`${label} FAIL ${e.message.split("\n")[0]}`);
  } finally {
    if (ASSETS && processed.includes(scene.id)) savePick(scene);
  }
}
await writeFile(path.join(stockDir, "stock-map.json"), JSON.stringify(stockMap, null, 2));
if (ASSETS) {
  assetsReport();
  process.exit(0);
}
if (pexelsErrors.length && PREVIEW) {
  console.log("\nMEDIA PROBLEMS (these scenes show no footage in the preview):");
  pexelsErrors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
} else if (pexelsErrors.length) {
  console.log("\nPEXELS ERRORS:");
  pexelsErrors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
  fail('fix the scenes listed above: new words in "query"/"photo", or another "stockId"/"photoUrl" from npm run pexels / npm run images (or check your internet), then run the same command again');
}

// ---------------------------------------------------------------- 3. voice (TTS)
step(3, useKokoro ? "voiceover (Kokoro, no browser)" : "voiceover (snipsound TTS)");
const linesPath = path.join(voDir, "lines.json");
const lines = await readJson(linesPath, {});
const lineKey = (s) => JSON.stringify([s.say, spec.voice, spec.speed]);
const finalWav = (s) => path.join(voDir, `${s.id}.wav`);
const rawWav = (s) => path.join(voDir, `${s.id}.raw.wav`);
const todo = PREVIEW ? [] : spec.scenes.filter((s) => flags.has("--force-tts") || !exists(finalWav(s)) || lines[s.id] !== lineKey(s));
console.log(`${spec.scenes.length - todo.length} lines reused, ${todo.length} to record`);

if (todo.length) {
  const browser = useKokoro ? null : findBrowser();
  if (!useKokoro && !browser) fail("no browser for TTS. Run: npm install   (it downloads one automatically), then run the same command again");
  const ttsCall = (jobsFile) =>
    useKokoro
      ? { script: KOKORO_TTS, args: [KOKORO_TTS, "batch", jobsFile] }
      : { script: TTS, args: [TTS, "batch", jobsFile, "--browser", browser, "--timeout", "240"] };
  // One voice recorder at a time on this PC: every snipsound run uses the same browser profile (it holds the
  // downloaded voice model), and Chrome allows only one browser per profile - two at once both fail every line.
  // Videos made at the same time take turns here (a few seconds per line).
  const ttsLock = path.join(ROOT, ".tmp", "tts.lock");
  const lockOwner = () => {
    try {
      const [pid, at] = readFileSync(ttsLock, "utf8").split(/\s+/).map(Number);
      let alive = false;
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (e) {
        alive = e.code === "EPERM";
      }
      // a lock older than 20 min belongs to a stuck run: ignore it
      return alive && Date.now() - at < 20 * 60 * 1000 && pid !== process.pid ? pid : 0;
    } catch {
      return 0;
    }
  };
  // (Kokoro needs no browser profile, so it never waits)
  for (let waited = 0; !useKokoro && lockOwner(); waited++) {
    if (waited === 0) console.log("another video is recording its voice - waiting for it to finish (one at a time)");
    progress.set("voice", 0, "waiting for another video's voice to finish");
    await new Promise((r) => setTimeout(r, 3000));
  }
  mkdirSync(path.dirname(ttsLock), { recursive: true });
  if (!useKokoro) writeFileSync(ttsLock, `${process.pid} ${Date.now()}`);
  const releaseTts = () => {
    try {
      if (readFileSync(ttsLock, "utf8").startsWith(`${process.pid} `)) rmSync(ttsLock, { force: true });
    } catch {
      /* already gone */
    }
  };
  process.on("exit", releaseTts);
  // Lines recorded in an earlier run that stopped (crash, stop, restart) are kept: each recorded take is
  // remembered with its text/voice/speed, so a restart records only the missing or changed lines.
  const takesPath = path.join(voDir, "takes.json");
  const takes = await readJson(takesPath, {});
  const haveTake = (s) => exists(rawWav(s)) && takes[s.id] === lineKey(s);
  const kept = todo.filter(haveTake).length;
  if (kept) console.log(`${kept} line(s) already recorded in an earlier run - kept`);
  // "no blob produced" = snipsound can't export that exact sentence: a plain retry fails the same way,
  // so those lines skip the second try and go straight to the pieces fallback below
  const noBlob = new Set();
  progress.set("voice", kept / Math.max(1, todo.length), `voice ${kept}/${todo.length}`);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const pending = todo.filter((s) => !haveTake(s) && !(attempt === 2 && noBlob.has(s.id)));
    if (!pending.length) break;
    if (attempt === 2) console.log(`retrying ${pending.length} failed line(s)...`);
    for (const s of pending) await rm(rawWav(s), { force: true });
    const jobsFile = path.join(ROOT, ".tmp", `tts-${slug}.json`);
    await writeFile(jobsFile, JSON.stringify(pending.map((s) => ({ text: s.say, out: rawWav(s), voice: spec.voice, speed: spec.speed, lang: spec.lang }))));
    await run(process.execPath, ttsCall(jobsFile).args, {
      cwd: path.dirname(ttsCall(jobsFile).script),
      allowFail: true,
      onLine: (l) => {
        if (!l.trim()) return;
        console.log(l.replace(/ -> .*$/, ""));
        const m = l.match(/^TTS (\d+)\/(\d+)( ok)?/);
        if (m) {
          const done = kept + (todo.length - kept - pending.length) + Number(m[1]);
          progress.set("voice", done / todo.length, `voice ${done}/${todo.length}`);
          // remember this take at once, so a crash later doesn't throw it away
          const s = pending[Number(m[1]) - 1];
          if (s && /no blob produced/.test(l)) noBlob.add(s.id);
          if (m[3] && s && exists(rawWav(s))) {
            takes[s.id] = lineKey(s);
            try {
              writeFileSync(takesPath, JSON.stringify(takes, null, 1));
            } catch {
              /* best effort */
            }
          }
        }
      },
    });
    if (todo.every((s) => haveTake(s))) break;
  }
  // Some exact sentences make snipsound's export fail every time ("no blob produced"), while their parts work.
  // Last resort before failing, per stubborn line, in rounds (only the parts that still fail go to the next round):
  //   1. two halves (split at a comma near the middle)   2. the same parts with plain punctuation (dashes, colons -> commas)
  //   3. those parts split in two again
  // The recorded pieces are joined with short pauses: same words, same captions.
  const stubborn = todo.filter((s) => !haveTake(s));
  if (stubborn.length && ffmpeg) {
    console.log(`recording ${stubborn.length} stubborn line(s) in pieces and joining them...`);
    const splitTwo = (text) => {
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length < 2) return null;
      const mid = text.length / 2;
      const commas = [...text.matchAll(/,\s/g)].map((m) => m.index + 1).filter((i) => i > 6 && i < text.length - 6);
      let cut = commas.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
      if (!cut) cut = [...text.matchAll(/\s/g)].map((m) => m.index).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
      const a = text.slice(0, cut).trim();
      const b = text.slice(cut).trim();
      return a && b ? [a, b] : null;
    };
    const plain = (t) =>
      t
        .replace(/\s*[—–]\s*/g, ", ")
        .replace(/\s*[:;]\s*/g, ", ")
        .replace(/["“”«»()\[\]]/g, "")
        .replace(/\s*,\s*,\s*/g, ", ")
        .replace(/\s+/g, " ")
        .trim();
    const EDGE =
      "silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.06,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.06,areverse";
    for (const s of stubborn) {
      let pieces = (splitTwo(s.say) || [s.say]).map((t) => ({ text: t, file: null }));
      for (let round = 1; round <= 3; round++) {
        const todoPieces = pieces.filter((p) => !p.file);
        if (!todoPieces.length) break;
        if (round === 2) for (const p of todoPieces) p.text = plain(p.text);
        if (round === 3) {
          // split each still-failing piece in two again
          pieces = pieces.flatMap((p) => (p.file ? [p] : (splitTwo(p.text) || [p.text]).map((t) => ({ text: t, file: null }))));
        }
        const batch = pieces.filter((p) => !p.file);
        batch.forEach((p, k) => (p.out = path.join(voDir, `${s.id}.piece${round}-${k}.wav`)));
        const jobsFile = path.join(ROOT, ".tmp", `tts-${slug}-pieces.json`);
        await writeFile(jobsFile, JSON.stringify(batch.map((p) => ({ text: p.text, out: p.out, voice: spec.voice, speed: spec.speed, lang: spec.lang }))));
        await run(process.execPath, ttsCall(jobsFile).args, {
          cwd: path.dirname(ttsCall(jobsFile).script),
          allowFail: true,
          onLine: (l) => l.trim() && console.log(`  piece (round ${round}) ${l.replace(/ -> .*$/, "")}`),
        });
        for (const p of batch) if (exists(p.out)) p.file = p.out;
      }
      if (pieces.every((p) => p.file)) {
        // trim each piece's edges, a short natural pause between them, then one take
        const inputs = pieces.flatMap((p) => ["-i", p.file]);
        const chains = pieces.map((_, i) => `[${i}:a]${EDGE}${i ? ",adelay=140|140" : ""}[p${i}]`);
        const graph = `${chains.join(";")};${pieces.map((_, i) => `[p${i}]`).join("")}concat=n=${pieces.length}:v=0:a=1[out]`;
        const r = await run(ffmpeg, ["-y", "-v", "error", ...inputs, "-filter_complex", graph, "-map", "[out]", rawWav(s)], { capture: true, allowFail: true });
        if (r.code === 0 && exists(rawWav(s))) {
          takes[s.id] = lineKey(s);
          writeFileSync(takesPath, JSON.stringify(takes, null, 1));
          console.log(`  ${s.id}: recorded in ${pieces.length} pieces - ok`);
        }
      }
      for (const p of pieces) if (p.file) await rm(p.file, { force: true });
    }
  }
  releaseTts(); // the next video may record now
  const missing = todo.filter((s) => !haveTake(s));
  if (missing.length) {
    fail(`TTS failed for: ${missing.map((s) => s.id).join(", ")}. Check internet, then run the same command again (finished lines are kept)${useKokoro ? " - or add --snipsound to record them in the browser instead" : ""}`);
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
    delete takes[s.id];
    await writeFile(linesPath, JSON.stringify(lines, null, 2)); // after every line: a crash here loses nothing
    await writeFile(takesPath, JSON.stringify(takes, null, 1));
    await rm(raw, { force: true });
    progress.set("trim", (todo.indexOf(s) + 1) / todo.length, "trimming silence");
  }
  console.log(ffmpeg ? `trimmed ${todo.length} line(s)` : "FFmpeg missing - kept untrimmed audio (run npm install to fix)");
} else {
  step(4, "trim silence - nothing new");
}

const durations = {};
for (const s of spec.scenes) {
  // preview: the recorded line if it matches, else an estimate from the words
  if (PREVIEW) {
    const rec = lines[s.id] === lineKey(s) ? await probeWav(finalWav(s)) : null;
    durations[s.id] = rec && rec > 0.2 ? rec : Math.max(1.5, s.say.split(/\s+/).length / 2.6 + 0.3);
    continue;
  }
  const d = await probeWav(finalWav(s));
  if (!d || d < 0.2) fail(`audio for ${s.id} is empty. Run: npm run make -- ${specArg} --force-tts`);
  durations[s.id] = d;
}

// ---- voice preview: the user hears the whole narration before any shot is made
if (VOICE) {
  step(5, "voice preview (full narration)");
  if (!ffmpeg) fail("FFmpeg missing - run npm install, then run the same command again");
  const partsDir = path.join(outDir, "voice-parts");
  await mkdir(partsDir, { recursive: true });
  const TAILV = 0.18;
  const silence = path.join(partsDir, "_silence.wav");
  await run(ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", String(TAILV), "-c:a", "pcm_s16le", silence], { capture: true, allowFail: true });
  const parts = [];
  const timing = [];
  let clock = 0;
  for (const s of spec.scenes) {
    const part = path.join(partsDir, `${s.id}.wav`);
    const r = await run(ffmpeg, ["-y", "-v", "error", "-i", finalWav(s), "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", part], { capture: true, allowFail: true });
    if (r.code !== 0 || !exists(part)) fail(`could not prepare ${s.id} for the voice preview - run: npm run make -- ${specArg} --force-tts`);
    const t = `${String(Math.floor(clock / 60)).padStart(2, "0")}:${(clock % 60).toFixed(1).padStart(4, "0")}`;
    timing.push(`${t}  ${s.id}  (${durations[s.id].toFixed(1)}s)  ${s.say}`);
    parts.push(part, silence);
    clock += durations[s.id] + TAILV;
  }
  parts.pop();
  const listFile = path.join(partsDir, "list.txt");
  await writeFile(listFile, parts.map((f) => `file '${f.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n") + "\n");
  const mp3 = path.join(outDir, "voice-full.mp3");
  const r = await run(ffmpeg, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-c:a", "libmp3lame", "-q:a", "4", mp3], { capture: true, allowFail: true });
  if (r.code !== 0 || !exists(mp3)) fail("could not merge the voiceover - run: npm run make -- " + specArg + " --force-tts");
  await writeFile(path.join(outDir, "script.txt"), [spec.title, "", ...spec.scenes.map((s) => s.say), ""].join("\n"));
  await writeFile(path.join(outDir, "voice-timing.txt"), timing.join("\n") + "\n");
  console.log(`\nVOICE READY - ${spec.scenes.length} lines, ${clock.toFixed(1)}s of narration.`);
  console.log(`VOICE PREVIEW: [Play the full voiceover](${fileLink(mp3)})`);
  console.log(`SCRIPT: [Read the script](${fileLink(path.join(outDir, "script.txt"))})`);
  console.log(`TIMING: [See every line with its time](${fileLink(path.join(outDir, "voice-timing.txt"))})`);
  console.log("");
  console.log("AGENT: give the user these links. Ask: does the voice sound right (pacing, pronunciation, tone)?");
  console.log("If yes (only then): npm run approve -- " + specArg + " --voice");
  console.log("If something is off: edit that scene's \"say\" line, run this again (only changed lines are re-recorded), give the new link, ask again.");
  process.exit(0);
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
if (!PREVIEW) await writeFile(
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
  "id", "type", "durationInFrames", "vo", "captionId", "captionText", "captionPos", "src", "startFrom", "mediaSeconds",
  "kicker", "headline", "sub", "align", "panelTitle", "rows", "badge", "left", "right", "value", "label", "cta",
  "bg", "fg", "muted", "accent", "top", "style", "motion", "credit", "mediaAspect",
  "html", "css", "timeline", "block", "url", "clicks", "items", "plans", "text", "results", "bars", "unit", "quote", "author", "role", "words",
];
const resolvedScenes = spec.scenes.map((s) => {
  const durationInFrames = Math.max(1, Math.round((durations[s.id] + TAIL) * spec.fps));
  totalFrames += durationInFrames;
  const vo = PREVIEW && !exists(finalWav(s)) ? undefined : `vo/${slug}/${s.id}.wav`;
  const full = { ...s, durationInFrames, vo, captionId: s.id, captionText: s.caption || s.say };
  return Object.fromEntries(KEEP.filter((k) => full[k] !== undefined && full[k] !== null).map((k) => [k, full[k]]));
});
const resolved = { slug, title: spec.title, width: spec.width, height: spec.height, fps: spec.fps, theme: spec.theme, design: spec.design, ...(spec.brand ? { brand: spec.brand } : {}), scenes: resolvedScenes };

// ---- preview: one still picture per scene + contact sheets, nothing final is written
if (PREVIEW) {
  const { renderPreview } = await import("../../cli/lib/stills.mjs");
  const only = (optValue("--scenes") || "").split(",").map((x) => x.trim()).filter(Boolean);
  const pick = only.length
    ? resolvedScenes.filter((s, i) => only.some((o) => o === s.id || o === String(i + 1) || s.id.startsWith(`${o}-`) || s.id === o.padStart(2, "0")))
    : resolvedScenes;
  if (!pick.length) fail(`no scene matches --scenes ${only.join(",")} - use ids like 07-stock or positions like 7`);
  const report = await renderPreview({ spec: { ...resolved, captions }, scenes: pick, outDir: path.join(outDir, "preview"), stockMap, log: (m) => console.log(m) });
  console.log(report);
  // --watch (visual review): what each scene's VIDEO shows while it plays - one frame per shot, a row per scene
  if (flags.has("--watch") || VISUAL) {
    const { extractShots, contactSheet, clockT } = await import("../../cli/lib/shots.mjs");
    const rows = [];
    for (const s of pick) {
      if (!s.src || !/\.(mp4|mov|webm|m4v|mkv)$/i.test(s.src)) continue;
      const n = resolvedScenes.indexOf(s) + 1;
      const need = s.durationInFrames / spec.fps;
      const rate = s.mediaSeconds && need > s.mediaSeconds ? Math.max(0.5, s.mediaSeconds / need) : 1;
      const from = (s.startFrom || 0) / spec.fps;
      const frames = await extractShots({
        input: path.join(ROOT, "public", s.src),
        from,
        to: from + need * rate,
        max: 6,
        every: Math.max(1.5, (need * rate) / 5),
        outDir: path.join(outDir, "preview", "watch", s.id),
        height: 270,
      });
      if (frames.length) rows.push({ n, s, frames });
    }
    const per = 6; // scenes per footage sheet, one row each
    for (let k = 0; k * per < rows.length; k++) {
      const part = rows.slice(k * per, k * per + per);
      const cells = part.flatMap((r) => [...r.frames.map((f) => ({ file: f.file, text: `#${r.n} ${clockT(f.t)}` })), ...Array.from({ length: 6 - r.frames.length }, () => ({ file: null, text: "" }))]);
      const out = path.join(outDir, "preview", `footage-${k + 1}.jpg`);
      if (await contactSheet(cells, out, spec.height > spec.width ? { cols: 6, tileW: 162, tileH: 288 } : { cols: 6, tileW: 256, tileH: 144 })) {
        console.log(`FOOTAGE ${k + 1} (scenes ${part.map((r) => `#${r.n}`).join(" ")} - one row each: what its video shows while it plays): file:///${out.replace(/\\/g, "/")}`);
      }
    }
    if (rows.length) console.log("Each FOOTAGE row is one scene's video, frame by frame: right person/place/moment for its sentence? no logos, black or unrelated shots? Fix with another clip, Pexels id or moment.");
  }
  // remember which scenes were looked at (in their current state) - a "visual" video renders only those
  try {
    const shown = new Set([...String(report).matchAll(/^#\d+ (\S+) \| (?!PREVIEW FAILED)/gm)].map((m) => m[1]));
    markSeen(slug, (rawSpec.scenes || []).filter((x) => shown.has(x.id)));
  } catch {
    /* bookkeeping only */
  }
  if (VISUAL) console.log("REVIEW: visual - open every SHEET and FOOTAGE picture above with your file-reading tool and judge each scene before npm run make.");
  process.exit(0);
}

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
// everything the engine needs for THIS video, so parallel renders never share files
const propsFile = path.join(outDir, "props.json");
await writeFile(propsFile, JSON.stringify({ spec: { ...resolved, captions } }));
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
    `Voiceover: ${useKokoro ? "Kokoro-82M, local" : "snipsound"} (${spec.voice}, speed ${spec.speed})`,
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
const r = await run(process.execPath, [cli, "render", "Video", outFile, `--props=${propsFile}`, "--log=info"], {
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
if (WORKER) notify("Video ready", `${spec.title} (${seconds.toFixed(0)}s) - click to open`, outFile);
