#!/usr/bin/env node
// npm run script -- specs/<slug>.json
// Prints the whole script (narration + what every shot shows) for the user to approve,
// BEFORE any voice is generated. Hand it over; record only their explicit yes:
//   npm run approve -- specs/<slug>.json --script
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadSpec } from "./lib/spec.mjs";
import { describeShot, hasMedia } from "./lib/media.mjs";
import { WORKSPACE } from "./lib/paths.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.log("usage: npm run script -- specs/<slug>.json");
  process.exit(1);
}
const res = loadSpec(arg);
if (!res.spec) {
  res.errors.forEach((e) => console.log(`  - ${e}`));
  process.exit(1);
}
const spec = res.spec;
const raw = (() => {
  try {
    return JSON.parse(readFileSync(res.path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return {};
  }
})();
const rel = path.relative(WORKSPACE, res.path).split(path.sep).join("/");
const words = spec.scenes.reduce((n, s) => n + String(s.say || "").split(/\s+/).filter(Boolean).length, 0);
const mmss = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const shape = spec.height > spec.width ? "9:16" : "16:9";

// what the viewer actually gets: source, seconds, and what the source says there - never a bare code
const shot = (s) => describeShot(s);

const onScreen = (s) => {
  if (s.headline) return s.headline;
  if (s.value) return `${s.value} - ${s.label || ""}`.trim();
  if (s.panelTitle) return s.panelTitle;
  if (Array.isArray(s.words) && s.words.length) return s.words.join(" ");
  if (s.block === "chart" && Array.isArray(s.bars)) return s.bars.map((b) => `${b.label} ${b.value}`).join(" | ");
  if (s.block === "stats" && Array.isArray(s.items)) return s.items.map((x) => `${x.title} ${x.text || ""}`).join(" | ");
  if (s.block && Array.isArray(s.items)) return s.items.map((x) => x.title || x.text || "").filter(Boolean).join(" | ");
  if (s.left && s.right) return `${s.left.title || ""} / ${s.right.title || ""}`;
  return "";
};

// one markdown table: the user reads the script as rows, not as a wall of headings
const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();

const out = [
  `SCRIPT - ${spec.title}`,
  `${rel} | ${shape} | voice ${spec.voice} | ${spec.scenes.length} scenes | ${words} words | ~${mmss(words / 2.6)} of speech`,
  `Source mix: ${raw.source || raw.brief || "NOT RECORDED - ask the user (stock only / stock + photos / web clips + stock + photos + motion)"}`,
  ...(spec.scenes.some(hasMedia)
    ? [`MEDIA ALREADY PICKED for ${spec.scenes.filter(hasMedia).length} scene(s) - the Shot column names each source. To SEE them: video_preview_scenes, then show the sheets and the GALLERY before asking about the script.`]
    : []),
  "",
  "| # | Scene | ~time | Shot (what you see) | Line (spoken) | On screen |",
  "|---|---|---|---|---|---|",
];
spec.scenes.forEach((s, i) => {
  const n = String(i + 1).padStart(2, "0");
  const est = Math.max(1.5, String(s.say || "").split(/\s+/).filter(Boolean).length / 2.6 + 0.3);
  out.push(`| ${n} | ${cell(s.id)} | ~${est.toFixed(1)}s | ${cell(shot(s))} | ${cell(s.say || "(missing)")} | ${cell(onScreen(s))} |`);
});
out.push(
  "",
  "---",
  "Paste this table in chat exactly as printed (do not re-type it as headings + quotes). Then ask with the ask tool:",
  "approve the script, or change which lines?",
  "Only after they say yes: npm run approve -- " + rel + " --script",
  "If they change anything: edit the say lines, run this again, show the new table, ask again.",
);
console.log(out.join("\n"));