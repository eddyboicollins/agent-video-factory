// Watch a video as pictures: one frame per shot (the picture changes), at least one every few seconds,
// laid out on a contact sheet with the time of each frame. For agents that can see (vision test passed)
// and whose user chose a visual review. Works on any video: cut clips, Pexels files, web streams, local files.
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { ffmpegPath, ffprobePath } from "./paths.mjs";
import { run } from "./run.mjs";

export const clockT = (sec) => {
  sec = Math.max(0, Math.round(sec));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};

/** seconds of a local file or URL (null if unknown) */
export async function mediaDuration(input, headers) {
  const r = await run(ffprobePath(), ["-v", "error", ...(headers ? ["-headers", headers] : []), "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", input], { capture: true, allowFail: true });
  const d = Number(String(r.out || "").trim());
  return Number.isFinite(d) && d > 0 ? d : null;
}

/**
 * Frames of input between from and to (seconds). Short ranges (<= 150 s): every shot change + one every `every` s.
 * Long ranges: `max` frames spread evenly (fast seeks, nothing downloaded in between).
 * Returns [{ file, t }] (t = seconds in the source), at most `max`.
 */
export async function extractShots({ input, headers, from = 0, to, max = 12, every = 3, outDir, height = 360 }) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const h = headers ? ["-headers", headers] : [];
  const span = Math.max(0.2, to - from);
  let frames = [];
  if (span <= 150) {
    const sel = `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${every})+gt(scene\\,0.28)*gte(t-prev_selected_t\\,0.8)'`;
    const r = await run(
      ffmpegPath(),
      ["-v", "info", "-y", ...h, "-ss", String(from), "-t", String(span), "-i", input, "-an", "-vf", `${sel},showinfo,scale=-2:${height}`, "-vsync", "vfr", "-q:v", "4", path.join(outDir, "f-%03d.jpg")],
      { capture: true, allowFail: true },
    );
    const times = [...String(r.err || "").matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => from + Number(m[1]));
    const files = readdirSync(outDir).filter((f) => /^f-\d+\.jpg$/.test(f)).sort();
    frames = files.map((f, i) => ({ file: path.join(outDir, f), t: times[i] ?? from }));
    if (frames.length > max) {
      // keep the first and spread the rest evenly
      const keep = new Set([0, ...Array.from({ length: max - 1 }, (_, k) => Math.round(((k + 1) * (frames.length - 1)) / (max - 1)))]);
      for (const [i, f] of frames.entries()) if (!keep.has(i)) rmSync(f.file, { force: true });
      frames = frames.filter((_, i) => keep.has(i));
    }
  }
  if (!frames.length) {
    // long range (or the scene filter got nothing): evenly spread single frames
    const n = Math.min(max, Math.max(1, Math.ceil(span / every)));
    const jobs = Array.from({ length: n }, (_, k) => ({ t: from + (span * (k + 0.5)) / n, file: path.join(outDir, `s-${String(k).padStart(3, "0")}.jpg`) }));
    // 4 seeks at a time: each fetches only a few hundred KB around its moment
    for (let i = 0; i < jobs.length; i += 4) {
      await Promise.all(
        jobs.slice(i, i + 4).map((j) => run(ffmpegPath(), ["-v", "error", "-y", ...h, "-ss", String(j.t), "-i", input, "-frames:v", "1", "-vf", `scale=-2:${height}`, "-q:v", "4", j.file], { capture: true, allowFail: true })),
      );
    }
    frames = jobs.filter((j) => existsSync(j.file));
  }
  return frames;
}

/**
 * Contact sheet: cells [{ file|null, text }] in rows of `cols`, each cell tileW x tileH (picture fitted, black bars),
 * its text in the top-left corner. Returns true when the JPEG was written.
 */
export async function contactSheet(cells, out, { cols = 4, tileW = 320, tileH = 180 } = {}) {
  if (!cells.length) return false;
  const rows = Math.ceil(cells.length / cols);
  const total = rows * cols;
  const all = [...cells, ...Array.from({ length: total - cells.length }, () => ({ file: null, text: "" }))];
  const esc = (s) => String(s).replace(/\\/g, "").replace(/'/g, "").replace(/:/g, "\\:").replace(/,/g, "\\,");
  const inputs = [];
  const filters = [];
  all.forEach((c, i) => {
    let src;
    if (c.file) {
      inputs.push("-i", c.file);
      src = `[${inputs.length / 2 - 1}:v]scale=w=${tileW}:h=${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:black`;
    } else {
      src = `color=c=black:s=${tileW}x${tileH}:d=1`;
    }
    const label = c.text ? `,drawtext=text='${esc(c.text)}':x=6:y=6:fontsize=${Math.round(Math.min(tileW, tileH) / 8)}:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=5` : "";
    filters.push(`${src},setsar=1${label}[c${i}]`);
  });
  if (all.length === 1) filters.push(`[c0]null[out]`);
  else filters.push(`${all.map((_, i) => `[c${i}]`).join("")}xstack=inputs=${all.length}:layout=${all.map((_, i) => `${(i % cols) * tileW}_${Math.floor(i / cols) * tileH}`).join("|")}[out]`);
  mkdirSync(path.dirname(out), { recursive: true });
  const r = await run(ffmpegPath(), ["-v", "error", "-y", ...inputs, "-filter_complex", filters.join(";"), "-map", "[out]", "-frames:v", "1", "-q:v", "4", out], { capture: true, allowFail: true });
  return r.code === 0 && existsSync(out);
}
