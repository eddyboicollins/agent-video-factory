#!/usr/bin/env node
// npm run script -- specs/<slug>.json
// Prints the whole script (narration + what every shot shows) for the user to approve,
// BEFORE any voice is generated. Hand it over; record only their explicit yes:
//   npm run approve -- specs/<slug>.json --script
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadSpec } from "./lib/spec.mjs";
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

const shot = (s) => {
  if (s.clip) return `web clip ${s.clip}`;
  if (s.ai) return `AI image: ${s.ai}`;
  if (s.type === "photo") return `real photo: ${s.photo || "?"}${s.photoUrl ? ` [${s.photoUrl}]` : "  [not picked yet]"}`;
  if (s.type === "stock") return `Pexels video: "${s.query || "?"}"${s.stockId ? ` [id ${s.stockId}]` : "  [not picked yet]"}`;
  if (s.type === "block") return `motion block: ${s.block || "?"}`;
  if (s.type === "html") return "custom HTML design";
  return `design screen: ${s.type}`;
};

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

const out = [
  `SCRIPT - ${spec.title}`,
  `${rel} | ${shape} | voice ${spec.voice} | ${spec.scenes.length} scenes | ${words} words | ~${mmss(words / 2.6)} of speech`,
  `Source mix: ${raw.source || raw.brief || "NOT RECORDED - ask the user (stock only / stock + photos / web clips + stock + photos + motion)"}`,
  "",
];
spec.scenes.forEach((s, i) => {
  const n = String(i + 1).padStart(2, "0");
  const est = Math.max(1.5, String(s.say || "").split(/\s+/).filter(Boolean).length / 2.6 + 0.3);
  out.push(`${n}  ${s.id}  ~${est.toFixed(1)}s  [${s.type}]`);
  out.push(`    SAY   ${s.say || "(missing)"}`);
  out.push(`    SHOT  ${shot(s)}`);
  const screen = onScreen(s);
  if (screen) out.push(`    TEXT  ${screen}`);
  out.push("");
});
out.push(
  "---",
  "Hand this to the user and ask: approve the script, or change which lines?",
  "Only after they say yes: npm run approve -- " + rel + " --script",
  "If they change anything: edit the say lines, run this again, show them the new script, ask again.",
);
console.log(out.join("\n"));