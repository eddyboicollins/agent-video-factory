#!/usr/bin/env node
// npm run check -- specs/<slug>.json   -> lists every problem, one line each. Exit 0 = ready to make.
import path from "node:path";
import { loadSpec, printReport } from "./lib/spec.mjs";
import { WORKSPACE } from "./lib/paths.mjs";
import { lintHtmlScenes } from "./lib/layout-lint.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.log("usage: npm run check -- specs/<slug>.json");
  process.exit(1);
}
const res = loadSpec(arg);
const ok = printReport(res);
if (!ok) process.exit(1);
const { spec } = res;
if (spec.scenes.some((s) => s.type === "html")) {
  console.log("layout check of html scenes...");
  const lint = await lintHtmlScenes(spec);
  for (const w of lint.warnings) console.log(`warn: ${w}`);
  if (lint.errors.length) {
    console.log(`
LAYOUT ERRORS (${lint.errors.length}) - edit the scene html/css, then run the same command again:`);
    lint.errors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
    process.exit(1);
  }
}
const words = spec.scenes.reduce((n, s) => n + s.say.split(/\s+/).length, 0);
const stock = spec.scenes.filter((s) => s.type === "stock").length;
const photos = spec.scenes.filter((s) => s.type === "photo").length;
console.log(
  `SPEC OK: ${spec.scenes.length} scenes (${stock} Pexels video, ${photos} photo, ${spec.scenes.length - stock - photos} CSS screens), ` +
    `${spec.width}x${spec.height}, about ${Math.round(words / 2.6)}s of voice`,
);
const rel = path.relative(WORKSPACE, res.path).split(path.sep).join("/");
const needs = (s) => s.type === "stock" || s.type === "photo" || ((s.type === "html" || s.type === "block") && (s.query || s.photo || s.photoUrl || s.stockId || s.clip || s.ai));
const unpicked = spec.scenes.filter((s) => needs(s) && !s.stockId && !s.photoUrl && !s.clip && !s.ai).length;
console.log(`next: npm run script -- ${rel}   (the script gate: show the whole script, ask, then npm run approve -- ${rel} --script)`);
if (unpicked) console.log(`then: npm run voice -- ${rel}, then npm run assets -- ${rel} (${unpicked} footage scene(s) need media)`);
