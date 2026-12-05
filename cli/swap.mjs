#!/usr/bin/env node
// npm run swap -- <slug> <scene-id> [<scene-id> ...] [--query "new words"]
// Rejects the current Pexels clip of those scenes and re-renders with the next best
// match. Voice + other clips are reused, so this is fast.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENGINE, OUTPUTS, WORKSPACE } from "./lib/paths.mjs";
import { run } from "./lib/run.mjs";

const argv = process.argv.slice(2);
const qi = argv.indexOf("--query");
const newQuery = qi >= 0 ? argv[qi + 1] : null;
const pos = argv.filter((a, i) => !a.startsWith("--") && (qi < 0 || i !== qi + 1));
const [slugArg, ...ids] = pos;
if (!slugArg || !ids.length) {
  console.log('usage: npm run swap -- <slug> <scene-id> [<scene-id> ...] [--query "new words"]');
  process.exit(1);
}
const slug = path.basename(slugArg, ".json");
let meta;
try {
  meta = JSON.parse(readFileSync(path.join(OUTPUTS, slug, "metadata.json"), "utf8"));
} catch {
  console.log(`no build for "${slug}" - run: npm run make -- specs/${slug}.json`);
  process.exit(1);
}
const rejectedFile = path.join(ENGINE, "public", "stock", slug, "rejected.json");
const rejected = new Set(existsSync(rejectedFile) ? JSON.parse(readFileSync(rejectedFile, "utf8")) : []);
for (const id of ids) {
  const clip = meta.stockMap?.[id];
  if (!clip) {
    console.log(`"${id}" is not a Pexels scene. Pexels scenes: ${Object.keys(meta.stockMap || {}).join(", ")}`);
    process.exit(1);
  }
  rejected.add(String(clip.clipId));
  console.log(`rejected clip ${clip.clipId} for ${id}`);
}
writeFileSync(rejectedFile, JSON.stringify([...rejected], null, 2));

const specFile = path.join(WORKSPACE, meta.specFile);
if (newQuery) {
  const spec = JSON.parse(readFileSync(specFile, "utf8").replace(/^﻿/, ""));
  for (const s of spec.scenes) if (ids.includes(s.id)) s.query = newQuery;
  writeFileSync(specFile, JSON.stringify(spec, null, 2) + "\n");
  console.log(`query for ${ids.join(", ")} -> "${newQuery}"`);
}
const r = await run(process.execPath, [path.join(ENGINE, "scripts", "pipeline.mjs"), specFile], { allowFail: true });
process.exit(r.code ?? 1);
