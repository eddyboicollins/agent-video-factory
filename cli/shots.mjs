#!/usr/bin/env node
// npm run shots -- <what> [--from 1:05 --to 1:40] [--max 12] [--every 3]
// Watch a video as pictures: one frame per shot (when the picture changes) and at least one every 3 s,
// on a contact sheet with the time of each frame. <what> can be:
//   C7K2Q            a cut clip                      V7K2Q / https://...   a web video (whole video, or --from/--to)
//   2499611          a Pexels video id               path/to/file.mp4      a local video
//   --spec specs/x.json --scene 07-stock             the video a scene of that spec plays
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ENGINE, PEXELS, WORKSPACE } from "./lib/paths.mjs";
import { run } from "./lib/run.mjs";
import { clockT, contactSheet, extractShots, mediaDuration } from "./lib/shots.mjs";
import { CLIPS_DIR, CLIP_RE, VIDEO_RE, resolveClip, resolveVideo, toSec, ytdlp } from "./lib/webvideo.mjs";

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
let target = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const fail = (m) => {
  console.log(`WATCH FAILED: ${m}`);
  process.exit(1);
};
const fileUrl = (p) => "file:///" + p.replace(/\\/g, "/").replace(/^\/+/, "");
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv)$/i;

// a direct (https) H.264 stream when there is one: ffmpeg jumps straight to each moment
const FORMAT = ["bv*[height<=480][protocol=https][vcodec^=avc1]", "bv*[height<=480][protocol=https]", "b[height<=480][protocol=https]", "bv*[height<=480]", "b"].join("/");

/** a Pexels video id -> a local file (already downloaded for a video, else a small copy) */
async function pexelsFile(id) {
  const stock = path.join(ENGINE, "public", "stock");
  const match = (f) => (f.includes(`-${id}-`) || f.includes(`-${id}.`) || f.startsWith(`${id}`)) && VIDEO_EXT.test(f);
  for (const d of existsSync(stock) ? readdirSync(stock) : []) {
    const dir = path.join(stock, d);
    try {
      const f = readdirSync(dir).find(match);
      if (f) return path.join(dir, f);
    } catch {
      /* not a folder */
    }
  }
  const dir = path.join(ENGINE, ".tmp", "watch-pexels");
  await run(process.execPath, [PEXELS, "ids", String(id), "--max-rendition-height", "540", "--download", dir], { capture: true, allowFail: true });
  const f = existsSync(dir) ? readdirSync(dir).find(match) : null;
  if (!f) fail(`could not get Pexels video ${id} - check the id (npm run pexels prints them)`);
  return path.join(dir, f);
}

/** spec + scene -> what that scene plays */
function sceneTarget(specPath, sceneArg) {
  const file = path.resolve(WORKSPACE, specPath);
  if (!existsSync(file)) fail(`no spec ${specPath}`);
  const raw = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
  const n = Number(sceneArg);
  const s = raw.scenes.find((x) => x.id === sceneArg) || (Number.isInteger(n) ? raw.scenes[n - 1] : null) || raw.scenes.find((x) => x.id.startsWith(`${sceneArg}-`));
  if (!s) fail(`no scene "${sceneArg}" in ${specPath} - use its id (e.g. 07-stock) or position (7)`);
  if (s.clip) return { value: s.clip, label: `scene ${s.id} (clip ${s.clip})` };
  if (s.stockId) return { value: String(s.stockId), label: `scene ${s.id} (Pexels ${s.stockId})` };
  fail(`scene ${s.id} plays no video${s.photoUrl || s.ai || s.type === "photo" ? " (it is a photo - video_preview_scenes shows it)" : ""}. Give it a clip or stockId first.`);
}

let label = target;
if (opt("--spec") && opt("--scene")) ({ value: target, label } = sceneTarget(opt("--spec"), opt("--scene")));
if (!target) fail('say what to watch: a clip code (C7K2Q), a web video code (V7K2Q) or link, a Pexels id, or --spec <file> --scene <id>');

let input;
let headers;
let source = "";
let pageUrl = "";
let offset = 0; // a cut clip: its frame times map to (clip start + t) in the source video
let knownDuration = null;
const up = String(target).trim().toUpperCase();
try {
  if (CLIP_RE.test(up)) {
    const c = resolveClip(up);
    if (!c) fail(`clip ${up} is unknown or its file is gone - cut it again`);
    input = path.join(CLIPS_DIR, c.file);
    source = `clip ${up}: ${c.title || ""}`.trim();
    pageUrl = c.url || "";
    offset = Number(c.from) || 0;
  } else if (/^\d{4,}$/.test(String(target).trim())) {
    input = await pexelsFile(String(target).trim());
    source = `Pexels video ${target}`;
    pageUrl = `https://www.pexels.com/video/${target}/`;
  } else if (VIDEO_RE.test(up) || /^https?:\/\//i.test(target)) {
    const v = resolveVideo(target);
    const j = JSON.parse(await ytdlp(["-J", "-f", FORMAT, v.url]));
    const fmt = j.requested_formats?.[0] || j;
    if (!fmt.url) fail("no playable stream for this video");
    input = fmt.url;
    headers = Object.entries(fmt.http_headers || j.http_headers || {}).map(([k, val]) => `${k}: ${val}\r\n`).join("");
    source = `${v.code ? `${v.code}: ` : ""}"${j.title || v.title || ""}"${j.uploader ? ` (${j.uploader})` : ""}`;
    pageUrl = v.url;
    knownDuration = j.duration;
  } else if (existsSync(path.resolve(target)) && VIDEO_EXT.test(target)) {
    input = path.resolve(target);
    source = path.basename(input);
  } else {
    fail(`"${target}" is not a clip code, web video code/link, Pexels id or video file`);
  }

  const dur = knownDuration || (await mediaDuration(input, headers));
  const from = Math.max(0, toSec(opt("--from")) || 0);
  let to = toSec(opt("--to"));
  if (!Number.isFinite(to) || to <= from) to = dur || from + 60;
  if (dur) to = Math.min(to, dur);
  const max = Math.min(24, Math.max(2, Number(opt("--max", 12)) || 12));
  const every = Math.max(1, Number(opt("--every", 3)) || 3);

  const key = String(label).replace(/[^\w-]+/g, "_").slice(0, 40) + `_${Math.round(from)}-${Math.round(to)}`;
  const outDir = path.join(ENGINE, ".tmp", "watch", key);
  const frames = await extractShots({ input, headers, from, to, max, every, outDir });
  if (!frames.length) fail("could not read any frame from this video");
  const portrait = await (async () => {
    const r = await run((await import("./lib/paths.mjs")).ffprobePath(), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", frames[0].file], { capture: true, allowFail: true });
    const [w, h] = String(r.out).trim().split(",").map(Number);
    return h > w;
  })();
  const sheet = path.join(outDir, "sheet.jpg");
  const ok = await contactSheet(
    frames.map((f, i) => ({ file: f.file, text: `${i + 1}  ${clockT(f.t)}` })),
    sheet,
    portrait ? { cols: 6, tileW: 180, tileH: 320 } : { cols: 4, tileW: 320, tileH: 180 },
  );
  const span = to - from <= 150 ? "one per shot (the picture changes), at least one every " + every + " s" : `${frames.length} moments spread over the range`;
  const at = (t) => (/youtube\.com|youtu\.be/.test(pageUrl) ? `${pageUrl}${pageUrl.includes("?") ? "&" : "?"}t=${Math.floor(offset + t)}s` : "");
  console.log(
    [
      `WATCHED ${label === target ? source : `${label} - ${source}`} | ${clockT(from)}-${clockT(to)} | ${frames.length} frames: ${span}`,
      ok ? `SHEET: ${fileUrl(sheet)}` : "(contact sheet failed - single frames below)",
      `frames: ${fileUrl(outDir)}`,
      ...frames.map((f, i) => `  ${i + 1}. ${clockT(f.t)}${at(f.t) ? `  ${at(f.t)}` : ""}`),
      pageUrl ? `source: ${pageUrl}` : "",
      "",
      "Look at every frame: does it show what the sentence says (the right person, place, moment)? Bad or unrelated shots, logos, black frames?",
      "Then pick: cut the moment you want (video_cut_clip / npm run cut with --from/--to), or choose other footage.",
    ]
      .filter((l) => l !== "")
      .join("\n"),
  );
} catch (e) {
  fail(String(e.message || e).split("\n")[0]);
}
