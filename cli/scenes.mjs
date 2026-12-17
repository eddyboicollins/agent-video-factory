#!/usr/bin/env node
// npm run scenes -- specs/<slug>.json
// One line per scene: position, id, type, sentence, media status. Use it instead of reading the JSON.
import { loadSpec, STOCK_TYPES } from "./lib/spec.mjs";
import { describeShot } from "./lib/media.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.log("usage: npm run scenes -- specs/<slug>.json");
  process.exit(1);
}
const r = loadSpec(arg);
if (!r.spec || !r.raw) {
  console.log(r.errors.join("\n"));
  process.exit(1);
}
const raw = r.raw.scenes || [];
const footage = (s) => STOCK_TYPES.includes(s.type);
const needs = (s) => footage(s) || ((s.type === "html" || s.type === "block") && (s.query || s.photo || s.photoUrl || s.stockId || s.clip || s.ai));
// one markdown table: agents paste it for the user instead of re-typing a list
const cell = (v) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim();
let run = 0;
let picked = 0;
let need = 0;
console.log(`${r.spec.title} - ${r.spec.width}x${r.spec.height} - ${raw.length} scenes - about ${r.spec.estimatedSeconds}s of voice${r.raw.seconds ? ` (target ${r.raw.seconds}s)` : ""}`);
console.log("");
console.log("| # | Scene | Type | Line (spoken) | On screen | Media |");
console.log("|---|---|---|---|---|---|");
raw.forEach((s, i) => {
  if (!s || typeof s !== "object") return console.log(`| ${i + 1} | (not a scene object) | | | | |`);
  run = footage(s) ? run + 1 : 0;
  let media = "";
  if (needs(s)) {
    need++;
    media = describeShot(s);
    if (s.stockId || s.photoUrl || s.clip || s.ai) picked++;
  }
  if (run > 4) media = `${media ? media + " " : ""}(footage #${run} in a row)`;
  const what = s.headline || s.value || s.panelTitle || s.block || s.query || s.photo || "";
  const say = String(s.say || "(no say)");
  console.log(`| ${String(i + 1).padStart(2)} | ${cell(s.id || "?")} | ${cell(s.type || "?")} | ${cell(say)} | ${cell(what)} | ${cell(media)} |`);
});
console.log(`\nfootage media picked: ${picked}/${need}${picked < need ? "  (run: npm run assets -- " + arg + ")" : ""}`);
if (r.errors.length) console.log(`check: ${r.errors.length} problem(s) - run: npm run check -- ${arg}`);
