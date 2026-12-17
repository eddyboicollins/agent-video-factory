// Still pictures of scenes BEFORE the real render: one PNG per scene (its real media + design + captions)
// and contact sheets of up to 12 scenes. Bundles the engine once, then renders each still in the same browser.
// Used by: npm run preview-scenes (pipeline --preview) and the video_preview_scenes tool.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { ENGINE, ffmpegPath } from "./paths.mjs";
import { run } from "./run.mjs";
import { writeGallery } from "./gallery.mjs";

const fileUrl = (p) => "file:///" + p.replace(/\\/g, "/").replace(/^\/+/, "");

/**
 * spec: the resolved spec (+ captions) exactly as the render gets it; scenes: the ones to show.
 * Returns a plain-text report (paths, one line per scene). Writes outDir/<n>-<id>.png and outDir/sheet-<k>.png.
 */
export async function renderPreview({ spec, scenes, outDir, stockMap = {}, log = () => {} }) {
  const { bundle } = await import("@remotion/bundler");
  const { selectComposition, renderStill } = await import("@remotion/renderer");
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  log(`preview: preparing the engine (first time ~30-60 s)...`);
  const serveUrl = await bundle({ entryPoint: path.join(ENGINE, "src", "index.ts"), publicDir: path.join(ENGINE, "public") });
  // the bundle is a full copy of the engine + public/ (7-8 GB) in %TEMP%: always delete it, even if a still fails
  try {
    return await renderFromBundle({ serveUrl, spec, scenes, outDir, stockMap, log, selectComposition, renderStill });
  } finally {
    try {
      rmSync(serveUrl, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch (e) {
      log(`(could not delete the preview bundle ${serveUrl}: ${e.message})`);
    }
  }
}

async function renderFromBundle({ serveUrl, spec, scenes, outDir, stockMap, log, selectComposition, renderStill }) {
  const inputProps = { spec };
  const composition = await selectComposition({ serveUrl, id: "Video", inputProps });

  // where each scene starts in the timeline
  const starts = {};
  let at = 0;
  for (const s of spec.scenes) {
    starts[s.id] = at;
    at += s.durationInFrames;
  }
  const vertical = spec.height > spec.width;
  const scale = vertical ? 0.4 : 0.32; // 432x768 / 614x346: enough to judge, small enough to send
  const files = [];
  const lines = [];
  for (const s of scenes) {
    const n = spec.scenes.indexOf(s) + 1;
    // past the entrance transition, before the scene ends: what the viewer sees most of the time
    const frame = starts[s.id] + Math.min(Math.max(12, Math.round(s.durationInFrames * 0.45)), s.durationInFrames - 1);
    const out = path.join(outDir, `${String(n).padStart(3, "0")}-${s.id}.png`);
    try {
      await renderStill({ composition, serveUrl, output: out, frame, inputProps, scale, imageFormat: "png", logLevel: "error" });
      files.push(out);
      const m = stockMap[s.id];
      const what = m ? (m.kind === "web" ? `web clip: ${m.title}` : m.kind === "photo" ? `photo: ${m.title || m.query}` : `Pexels ${m.clipId}: ${m.title || m.query}`) : s.block ? `design: ${s.block} block` : `design: ${s.type}`;
      lines.push(`#${n} ${s.id} | ${String(what).slice(0, 90)} | "${String(s.captionText || "").slice(0, 70)}"`);
      log(`preview ${files.length}/${scenes.length} ${s.id}`);
    } catch (e) {
      lines.push(`#${n} ${s.id} | PREVIEW FAILED: ${String(e.message).split("\n")[0].slice(0, 160)}`);
    }
  }

  // contact sheets: 12 scenes each, labelled with their position
  const sheets = [];
  const per = 12;
  const cols = vertical ? 6 : 4;
  for (let k = 0; k * per < files.length; k++) {
    const part = files.slice(k * per, k * per + per);
    const rows = Math.ceil(part.length / cols);
    const sheet = path.join(outDir, `sheet-${k + 1}.jpg`); // JPEG: a sheet stays a few hundred KB
    const inputs = part.flatMap((f) => ["-i", f]);
    const label = (i) => {
      const name = path.basename(part[i], ".png").replace(/^0+/, "");
      return `drawtext=text='#${name.replace(/[':\\]/g, "")}':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=6`;
    };
    // pad the last row with black tiles so the grid is complete
    const blanks = rows * cols - part.length;
    const w = Math.round(spec.width * scale / 2) * 2;
    const h = Math.round(spec.height * scale / 2) * 2;
    const filters = part.map((_, i) => `[${i}:v]scale=${w}:${h},${label(i)}[t${i}]`);
    for (let b = 0; b < blanks; b++) filters.push(`color=c=black:s=${w}x${h}:d=1[b${b}]`);
    const tiles = [...part.map((_, i) => `[t${i}]`), ...Array.from({ length: blanks }, (_, b) => `[b${b}]`)];
    filters.push(`${tiles.join("")}xstack=inputs=${tiles.length}:layout=${tiles.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|")}[out]`);
    const r = await run(ffmpegPath(), ["-v", "error", "-y", ...inputs, "-filter_complex", filters.join(";"), "-map", "[out]", "-frames:v", "1", "-q:v", "4", sheet], { capture: true, allowFail: true });
    if (r.code === 0 && existsSync(sheet)) sheets.push(sheet);
    else log(`(contact sheet ${k + 1} failed: ${(r.err || "").trim().split("\n").pop()})`);
  }

  const gallery = path.join(outDir, "gallery.html");
  try {
    writeGallery({ file: gallery, title: spec.title || "Storyboard", files, lines });
    log(`gallery: ${gallery}`);
  } catch (e) {
    log(`(gallery page failed: ${e.message})`);
  }
  return [
    `PREVIEW READY: ${files.length} of ${scenes.length} scene(s) as pictures (timing estimated from the words; nothing final was made).`,
    ...sheets.map((s, i) => `SHEET ${i + 1}: ${fileUrl(s)}`),
    existsSync(gallery) ? `GALLERY: ${fileUrl(gallery)}` : "",
    `one picture per scene: ${fileUrl(outDir)}`,
    "",
    ...lines,
    "",
    "",
    "SHOW THEM: the pictures belong in your reply (attach or keep them), and the GALLERY page shows them all in order - open that with browser.tabs.open({ path }) too. Saying you opened it is not showing it.",
    "Look at every picture: right footage for the sentence? text readable, not covered, not cut off? design fits? Fix scenes, preview them again (--scenes 3,7), then make.",
  ].join("\n");
}
