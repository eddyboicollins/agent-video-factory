#!/usr/bin/env node
// npm run approve -- specs/<slug>.json [--script] [--voice] [--scene 3] [--scenes 3,7] [--all-scenes] [--reset]
//
// Records the USER'S explicit approval. An agent must ask and wait first; never
// run this on its own judgment. Editing the line/voice/scene afterwards voids it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadSpec } from "./lib/spec.mjs";
import { WORKSPACE } from "./lib/paths.mjs";
import { approvalReport, approvalState, approve, resetApprovals } from "./lib/approvals.mjs";

const argv = process.argv.slice(2);
const valueFlags = new Set(["--scene", "--scenes"]);
const specArg = argv.find((a, i) => !a.startsWith("--") && !valueFlags.has(argv[i - 1]));
const flag = (name) => argv.includes(name);

if (!specArg) {
  console.log("usage: npm run approve -- specs/<slug>.json --script | --voice | --scene <id> | --all-scenes");
  console.log("       npm run approve -- specs/<slug>.json            (show what is approved)");
  process.exit(1);
}
const res = loadSpec(specArg);
if (!res.spec) {
  res.errors.forEach((e) => console.log(`  - ${e}`));
  process.exit(1);
}
const raw = JSON.parse(readFileSync(res.path, "utf8").replace(/^\uFEFF/, ""));
raw.slug = res.spec.slug;
const rel = path.relative(WORKSPACE, res.path).split(path.sep).join("/");

if (flag("--reset")) {
  resetApprovals(raw.slug);
  console.log(`RESET all approvals for ${raw.slug}.`);
  console.log(approvalReport(approvalState(raw), { spec: rel }));
  process.exit(0);
}

const sceneArgs = [];
argv.forEach((a, i) => {
  if (a === "--scene" && argv[i + 1] && !argv[i + 1].startsWith("--")) sceneArgs.push(argv[i + 1]);
  if (a === "--scenes" && argv[i + 1] && !argv[i + 1].startsWith("--")) sceneArgs.push(...argv[i + 1].split(","));
});
const actions = {
  script: flag("--script"),
  voice: flag("--voice"),
  scenes: sceneArgs.map((s) => s.trim()).filter(Boolean),
  allScenes: flag("--all-scenes"),
};

const anyAction = actions.script || actions.voice || actions.scenes.length || actions.allScenes;
if (!anyAction) {
  console.log(approvalReport(approvalState(raw), { spec: rel }));
  process.exit(0);
}

try {
  const state = approve(raw, actions);
  const done = [
    ...(actions.script ? ["script"] : []),
    ...(actions.voice ? ["voice"] : []),
    ...(actions.allScenes ? [`all ${state.scenes.length} scenes`] : actions.scenes.length ? [`scene(s) ${actions.scenes.join(", ")}`] : []),
  ];
  console.log(`RECORDED (user approved): ${done.join(", ")}.`);
  console.log(approvalReport(state, { spec: rel }));
} catch (e) {
  console.log(`NOT RECORDED - ${e.message}`);
  process.exit(1);
}