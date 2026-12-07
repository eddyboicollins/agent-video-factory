#!/usr/bin/env node
// npm run cut -- V7K2Q --from 1:05 --to 1:12 [--aspect 9:16] [--area full|center|left|right|top|bottom|x,y,w,h]
// Cuts a moment out of a web video into my-video/public/clips/<CODE>.mp4 (silent, max 60 s).
// Use it in a scene: "clip": "<CODE>" (scene type stock, or html/block as the video behind it).
//   --area full     whole picture (default; in a 9:16 video a landscape clip shows centred over a blurred copy)
//   --area center   crop to the video's shape around the middle (also left/right/top/bottom)
//   --area 0.5,0,0.5,1   exactly this part: x,y,width,height as fractions 0-1 (here: the right half)
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { ENGINE, ffmpegPath, ffprobePath } from "./lib/paths.mjs";
import { run } from "./lib/run.mjs";
import { CLIPS_DIR, clipCode, clock, resolveVideo, saveClip, toSec, ytdlp } from "./lib/webvideo.mjs";

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const target = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const from = toSec(opt("--from"));
const to = toSec(opt("--to"));
const area = String(opt("--area", "full")).toLowerCase().replace(/\s+/g, "");
const [aw, ah] = String(opt("--aspect", "16:9")).split(/[:x/]/).map(Number);
const aspect = aw > 0 && ah > 0 ? aw / ah : 16 / 9;

const fail = (m) => {
  console.log(`CUT FAILED: ${m}`);
  process.exit(1);
};
if (!target || !Number.isFinite(from) || !Number.isFinite(to)) fail("usage: npm run cut -- V7K2Q --from 1:05 --to 1:12 [--aspect 9:16] [--area full|center|left|right|top|bottom|x,y,w,h]");
if (to <= from) fail(`--to (${clock(to)}) must be after --from (${clock(from)})`);
if (to - from > 60) fail(`that is ${Math.round(to - from)} s - cut at most 60 s (one scene is ~3-8 s; cut several clips for several scenes)`);
if (to - from < 1) fail("cut at least 1 second");
const named = ["full", "center", "centre", "left", "right", "top", "bottom"];
const region = area.split(",").map(Number);
if (!named.includes(area) && !(region.length === 4 && region.every((n) => n >= 0 && n <= 1) && region[2] > 0 && region[3] > 0)) {
  fail(`--area "${area}" - use full, center, left, right, top, bottom, or x,y,w,h fractions like 0.5,0,0.5,1`);
}

const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
function cropFilter(w, h) {
  if (area === "full" || !w || !h) return null;
  let cw, ch, x, y;
  if (region.length === 4 && !named.includes(area)) {
    [x, y, cw, ch] = [region[0] * w, region[1] * h, Math.min(region[2], 1 - region[0]) * w, Math.min(region[3], 1 - region[1]) * h];
  } else if (w / h > aspect) {
    ch = h;
    cw = h * aspect;
    y = 0;
    x = area === "left" ? 0 : area === "right" ? w - cw : (w - cw) / 2;
  } else {
    cw = w;
    ch = w / aspect;
    x = 0;
    y = area === "top" ? 0 : area === "bottom" ? h - ch : (h - ch) / 2;
  }
  return `crop=${even(cw)}:${even(ch)}:${Math.max(0, Math.round(x))}:${Math.max(0, Math.round(y))}`;
}

try {
  const v = resolveVideo(target);
  const code = clipCode(v.url, from, to, area, aspect.toFixed(3));
  const file = `${code}.mp4`;
  const out = path.join(CLIPS_DIR, file);
  mkdirSync(CLIPS_DIR, { recursive: true });

  // Prefer a direct (https) H.264 stream: ffmpeg can jump straight to the moment and decodes it fast.
  // (YouTube lists HLS and AV1 first; those mean a slow path.)
  const FORMAT = [
    "bv*[height<=1080][protocol=https][vcodec^=avc1]",
    "bv*[height<=1080][protocol=https][ext=mp4]",
    "bv*[height<=1080][protocol=https]",
    "b[height<=1080][protocol=https]",
    "bv*[height<=1080]",
    "b",
  ].join("/");
  const j = JSON.parse(await ytdlp(["-J", "-f", FORMAT, v.url]));
  if (j.duration && from >= j.duration) fail(`the video is only ${clock(j.duration)} long`);
  const fmt = j.requested_formats?.[0] || j;
  const w = fmt.width || j.width;
  const h = fmt.height || j.height;
  const vf = [cropFilter(w, h), "scale='if(gt(iw,ih),min(iw,1920),-2)':'if(gt(iw,ih),-2,min(ih,1920))'", "fps=30", "format=yuv420p"].filter(Boolean).join(",");
  const encode = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart"];

  // 1) straight from the stream: only the needed seconds are fetched
  let ok = false;
  if (fmt.url && !/m3u8|\.mpd/i.test(fmt.protocol || "")) {
    const headers = Object.entries(fmt.http_headers || j.http_headers || {}).map(([k, val]) => `${k}: ${val}\r\n`).join("");
    const r = await run(ffmpegPath(), ["-v", "error", "-y", ...(headers ? ["-headers", headers] : []), "-ss", String(from), "-t", String(to - from), "-i", fmt.url, "-vf", vf, ...encode, out], { capture: true, allowFail: true });
    ok = r.code === 0 && existsSync(out) && statSync(out).size > 10000;
  }
  // 2) fallback: let yt-dlp fetch only that moment (never the whole video), then encode it here
  if (!ok) {
    const tmp = path.join(ENGINE, ".tmp", `dl-${code}`);
    for (const e of ["mp4", "webm", "mkv", "mov"]) rmSync(`${tmp}.${e}`, { force: true });
    await ytdlp(["-f", FORMAT, "--download-sections", `*${from}-${to}`, "--ffmpeg-location", ffmpegPath(), "-o", `${tmp}.%(ext)s`, "--force-overwrites", v.url]);
    const got = ["mp4", "webm", "mkv", "mov"].map((e) => `${tmp}.${e}`).find((p) => existsSync(p));
    if (!got) fail("download failed");
    const r = await run(ffmpegPath(), ["-v", "error", "-y", "-i", got, "-t", String(to - from), "-vf", vf, ...encode, out], { capture: true, allowFail: true });
    rmSync(got, { force: true });
    if (r.code !== 0) fail((r.err || "ffmpeg failed").trim().split("\n").pop());
  }

  const p = await run(ffprobePath(), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", out], { capture: true, allowFail: true });
  const info = JSON.parse(p.out || "{}");
  const ow = info.streams?.[0]?.width;
  const oh = info.streams?.[0]?.height;
  const dur = Number(info.format?.duration || to - from);
  saveClip(code, {
    file,
    url: v.url,
    title: j.title || v.title || "",
    uploader: j.uploader || j.channel || "",
    site: j.extractor_key || "",
    from,
    to,
    area,
    width: ow,
    height: oh,
    duration: Number(dur.toFixed(2)),
    savedAt: Date.now(),
  });
  // a still from the middle of the clip, so the user (and an agent that can see) knows what was cut
  const thumb = path.join(CLIPS_DIR, `${code}.jpg`);
  await run(ffmpegPath(), ["-v", "error", "-y", "-ss", String(Math.max(0, dur / 2)), "-i", out, "-frames:v", "1", "-vf", "scale='min(480,iw)':-2", "-q:v", "5", thumb], { capture: true, allowFail: true });
  // the source opened at the exact moment (YouTube understands t=; other sites get the plain link)
  const at = /youtu\.?be/.test(v.url) ? `${v.url}${v.url.includes("?") ? "&" : "?"}t=${Math.floor(from)}s` : v.url;
  const fileUrl = (p) => "file:///" + p.replace(/\\/g, "/");
  console.log(`CLIP ${code}: ${clock(from)}-${clock(to)} of "${j.title || v.title}" (${j.uploader || j.channel || j.extractor_key})`);
  console.log(`  ${dur.toFixed(1)} s | ${ow}x${oh}${area !== "full" ? ` | cropped: ${area}` : ""} | silent (the voice-over plays over it)`);
  console.log(`  source at this moment: ${at}`);
  console.log(`  clip file: ${fileUrl(out)}`);
  if (existsSync(thumb)) console.log(`  THUMB: ${fileUrl(thumb)}`);
  console.log(`\nUse it: set "clip": "${code}" on a stock scene (or an html/block scene to show it behind the design).`);
  console.log(`  The scene's sentence should take about ${Math.max(1, Math.round(dur))} s to say - if it is longer, the clip plays slower to fill it (down to half speed).`);
} catch (e) {
  fail(e.message);
}
