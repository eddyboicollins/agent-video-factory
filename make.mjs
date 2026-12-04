#!/usr/bin/env node
/**
 * make.mjs — workspace entry point.
 *
 *   node make.mjs specs/my-video.json
 *
 * Passes everything to my-video/scripts/pipeline.mjs, which handles
 * voiceover, captions, stock, spec build, packaging and render.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

if (!args.length || args.includes("--help")) {
  console.log(`usage: node make.mjs specs/<file>.json [pipeline flags]

  --no-tts --no-stock --no-render --verify --force-tts
  --out <path> --python <path>
  --allow-multi-sentence   legacy escape hatch; new specs use one sentence per scene

examples:
  node make.mjs specs/example-9x16.json
  node make.mjs specs/example-16x9.json --no-render
`);
  process.exit(args.length ? 0 : 1);
}

const child = spawn(
  process.execPath,
  [path.join(root, "my-video", "scripts", "pipeline.mjs"), ...args],
  { cwd: root, stdio: "inherit" },
);

child.on("close", (code) => process.exit(code ?? 0));