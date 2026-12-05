#!/usr/bin/env node
// npm run preview -- <slug>
// For agents WITH vision: one still per scene + one contact sheet to look at.
// Agents without vision skip this; `npm run verify` is enough.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OUTPUTS, ffmpegPath } from "./lib/paths.mjs";
import { findVideo } from "./lib/verify.mjs";
import { run } from "./lib/run.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.log("usage: npm run preview -- <slug>");
  process.exit(1);
}
const slug = path.basename(arg, ".json");
const outDir = path.join(OUTPUTS, slug);
let spec;
try {
  spec = JSON.parse(readFileSync(path.join(outDir, "spec.json"), "utf8"));
} catch {
  console.log(`no build for "${slug}" - run: npm run make -- specs/${slug}.json`);
  process.exit(1);
}
const meta = JSON.parse(readFileSync(path.join(outDir, "metadata.json"), "utf8"));
const video = findVideo(slug);
const ffmpeg = ffmpegPath();
if (!video || !ffmpeg) {
  console.log(!video ? `no MP4 yet - run: npm run make -- ${meta.specFile}` : "npm FFmpeg missing - run: npm install");
  process.exit(1);
}

const dir = path.join(outDir, "preview");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const thumbW = spec.width > spec.height ? 480 : 270;
const index = [];
let frame = 0;
for (const [i, s] of spec.scenes.entries()) {
  const at = (frame + s.durationInFrames * 0.6) / spec.fps; // 60% in: entrance animations are done
  frame += s.durationInFrames;
  const n = String(i + 1).padStart(2, "0");
  const file = path.join(dir, `${n}.jpg`);
  await run(ffmpeg, ["-y", "-v", "error", "-ss", at.toFixed(2), "-i", video, "-frames:v", "1", "-vf", `scale=${thumbW}:-2`, "-q:v", "4", file], { capture: true, allowFail: true });
  const clip = meta.stockMap?.[s.id];
  index.push(`${n}.jpg  ${s.id}  ${s.type === "stock" ? `Pexels clip ${clip?.clipId} for "${clip?.query}"` : s.type === "photo" ? `photo for "${clip?.query}" (${clip?.pageUrl})` : `CSS ${s.type}`}`);
}
const cols = spec.width > spec.height ? 4 : 6;
const rows = Math.ceil(spec.scenes.length / cols);
const sheet = path.join(dir, "sheet.jpg");
await run(ffmpeg, ["-y", "-v", "error", "-framerate", "1", "-i", path.join(dir, "%02d.jpg"), "-vf", `tile=${cols}x${rows}:padding=6:color=black`, "-frames:v", "1", "-q:v", "4", sheet], { capture: true, allowFail: true });
writeFileSync(path.join(dir, "index.txt"), index.join("\n") + "\n");

console.log(`contact sheet: ${sheet}`);
console.log(`stills:        ${dir}`);
console.log(index.join("\n"));
console.log("");
console.log("look at the sheet. For any Pexels shot or photo that does not match its sentence (wrong subject, text/logos, watermark, ugly):");
console.log(`  npm run swap -- ${slug} <scene-id> [<scene-id> ...]`);
console.log("if all shots fit: you are done.");
