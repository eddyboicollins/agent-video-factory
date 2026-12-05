#!/usr/bin/env node
// npm run status [-- <slug>]
// One line about the video being made: % done, time left, current step.
// Without a slug it reports the most recently updated video.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { OUTPUTS } from "./lib/paths.mjs";
import { fmtLeft } from "./lib/progress.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
let file = arg ? path.join(OUTPUTS, path.basename(arg, ".json"), "progress.json") : null;
if (!file) {
  const all = existsSync(OUTPUTS)
    ? readdirSync(OUTPUTS)
        .map((d) => path.join(OUTPUTS, d, "progress.json"))
        .filter((p) => existsSync(p))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    : [];
  file = all[0];
}
if (!file || !existsSync(file)) {
  console.log("STATUS: no video in progress. Start one with: npm run make -- specs/<slug>.json");
  process.exit(1);
}
const p = JSON.parse(readFileSync(file, "utf8"));
const ageSec = (Date.now() - Date.parse(p.updatedAt)) / 1000;
const mins = Math.round((Date.now() - Date.parse(p.startedAt)) / 60000);

if (p.status === "done") {
  console.log(`STATUS ${p.slug}: DONE (100%). Video ready.`);
  console.log(`VIDEO LINK: [Open the video](${p.link})`);
} else if (p.status === "failed") {
  console.log(`STATUS ${p.slug}: FAILED at ${p.step} - ${p.detail}`);
  console.log("fix what the make output says, then run the same make command again");
} else if (ageSec > 300) {
  console.log(`STATUS ${p.slug}: stuck at ${p.percent}% (${p.detail}) - no progress for ${Math.round(ageSec / 60)} min.`);
  console.log("the make command probably stopped; run it again (finished work is reused)");
} else {
  const left = Math.max(0, (p.etaSeconds ?? 0) - ageSec);
  console.log(`STATUS ${p.slug}: ${p.percent}% done, ${fmtLeft(left)} (now: ${p.detail}, running ${mins} min)`);
}
