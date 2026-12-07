// Text-only checks of a finished video. Written for agents WITHOUT vision:
// every result is a plain line with a number, ending in PASS or FAIL.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { OUTPUTS, ffmpegPath, ffprobePath } from "./paths.mjs";
import { run } from "./run.mjs";

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
};

export function findVideo(slug) {
  const dir = path.join(OUTPUTS, slug, "video");
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".mp4"))
    .map((f) => path.join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return files[0] || null;
}

export async function verifyVideo(slug) {
  const checks = [];
  const add = (ok, name, detail) => checks.push({ ok, name, detail });
  // style choices (reusing a picture, long footage runs, no design screens) are the director's call: noted, never a failure
  const note = (name, detail) => checks.push({ ok: true, note: true, name, detail });
  const outDir = path.join(OUTPUTS, slug);
  const spec = readJson(path.join(outDir, "spec.json"));
  const meta = readJson(path.join(outDir, "metadata.json"));
  const captions = readJson(path.join(outDir, "captions.json")) || {};
  const video = findVideo(slug);

  if (!spec || !meta) {
    add(false, "build files", `outputs/${slug}/spec.json missing - run: npm run make -- specs/${slug}.json`);
    return { slug, video, pass: false, checks };
  }
  if (!video) {
    add(false, "video file", `no MP4 in outputs/${slug}/video - run: npm run make -- ${meta.specFile}`);
    return { slug, video, pass: false, checks };
  }
  const sizeMb = statSync(video).size / 1024 / 1024;
  add(sizeMb > 0.2, "video file", `${path.relative(process.cwd(), video)} (${sizeMb.toFixed(1)} MB)`);

  const probe = ffprobePath();
  const ffmpeg = ffmpegPath();
  if (!probe || !ffmpeg) {
    add(false, "ffmpeg", "npm FFmpeg missing - run: npm install");
    return { slug, video, pass: false, checks };
  }
  const r = await run(probe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", video], { capture: true, allowFail: true });
  let info = {};
  try {
    info = JSON.parse(r.out);
  } catch {
    /* unreadable */
  }
  const v = (info.streams || []).find((s) => s.codec_type === "video");
  const a = (info.streams || []).find((s) => s.codec_type === "audio");
  const dur = Number(info.format?.duration || 0);

  add(Boolean(v) && v.width === spec.width && v.height === spec.height, "resolution", v ? `${v.width}x${v.height} (want ${spec.width}x${spec.height})` : "no video stream");
  add(Math.abs(dur - meta.durationSeconds) < 1.5, "duration", `${dur.toFixed(1)}s (planned ${meta.durationSeconds.toFixed(1)}s)`);
  add(Boolean(a), "audio track", a ? `${a.codec_name} ${a.sample_rate} Hz` : "MISSING - the video is silent");

  if (a) {
    const vol = await run(ffmpeg, ["-hide_banner", "-nostats", "-i", video, "-vn", "-af", "volumedetect", "-f", "null", "-"], { capture: true, allowFail: true });
    const mean = Number((vol.err.match(/mean_volume:\s*(-?[\d.]+)/) || [])[1]);
    const max = Number((vol.err.match(/max_volume:\s*(-?[\d.]+)/) || [])[1]);
    add(Number.isFinite(mean) && mean > -40, "voice loudness", Number.isFinite(mean) ? `mean ${mean} dB, peak ${max} dB (silent if below -40)` : "could not measure");
  }

  const spoken = spec.scenes.filter((s) => s.vo);
  const noCaps = spoken.filter((s) => !(captions[s.id] || []).length);
  const words = Object.values(captions).reduce((n, c) => n + c.length, 0);
  add(spoken.length > 0 && noCaps.length === 0, "captions", noCaps.length ? `missing for ${noCaps.map((s) => s.id).join(", ")}` : `${words} words across ${spoken.length} scenes`);

  const stock = spec.scenes.filter((s) => s.type === "stock" || s.type === "photo");
  const noClip = stock.filter((s) => !s.src || !(s.type === "stock" ? /\.(mp4|mov|webm|m4v)$/i : /\.(jpe?g|png|webp)$/i).test(s.src));
  const nPhotos = stock.filter((s) => s.type === "photo").length;
  add(noClip.length === 0, "footage", noClip.length ? `no media for ${noClip.map((s) => s.id).join(", ")}` : `${stock.length - nPhotos} Pexels videos + ${nPhotos} photos`);
  const clipIds = Object.values(meta.stockMap || {}).map((c) => c.clipId);
  const dupes = clipIds.filter((id, i) => clipIds.indexOf(id) !== i);
  if (dupes.length) note("repeated media", `used more than once (fine if intended): ${[...new Set(dupes)].join(", ")}`);
  else add(true, "repeated media", "every clip/photo is different");

  const css = spec.scenes.length - stock.length;
  let run4 = 0;
  let worst = 0;
  for (const s of spec.scenes) {
    run4 = s.type === "stock" || s.type === "photo" ? run4 + 1 : 0;
    worst = Math.max(worst, run4);
  }
  note("rhythm", `${css} design screens, longest footage run ${worst}`);

  return { slug, video, pass: checks.every((c) => c.ok), checks };
}

export function printVerify(report) {
  for (const c of report.checks) console.log(`${c.note ? "NOTE" : c.ok ? "OK  " : "FAIL"} ${c.name.padEnd(17)} ${c.detail}`);
  console.log(report.pass ? `VERIFY PASS (${report.slug})` : `VERIFY FAIL (${report.slug})`);
}
