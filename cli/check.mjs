#!/usr/bin/env node
// npm run check -- specs/<slug>.json   -> lists every problem, one line each. Exit 0 = ready to make.
import path from "node:path";
import { loadSpec, printReport } from "./lib/spec.mjs";
import { WORKSPACE } from "./lib/paths.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.log("usage: npm run check -- specs/<slug>.json");
  process.exit(1);
}
const res = loadSpec(arg);
const ok = printReport(res);
if (!ok) process.exit(1);
const { spec } = res;
const words = spec.scenes.reduce((n, s) => n + s.say.split(/\s+/).length, 0);
const stock = spec.scenes.filter((s) => s.type === "stock").length;
const photos = spec.scenes.filter((s) => s.type === "photo").length;
console.log(
  `SPEC OK: ${spec.scenes.length} scenes (${stock} Pexels video, ${photos} photo, ${spec.scenes.length - stock - photos} CSS screens), ` +
    `${spec.width}x${spec.height}, about ${Math.round(words / 2.6)}s of voice`,
);
console.log(`next: npm run make -- ${path.relative(WORKSPACE, res.path).replace(/\\/g, "/")}`);
