#!/usr/bin/env node
// Runs after `npm install`. Prepares folders and downloads Remotion's own Chrome,
// so neither TTS nor rendering needs a browser installed on the machine.
// Never fails the install: problems are printed with the exact fix.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENGINE, OUTPUTS, SPECS, remotionCli } from "./lib/paths.mjs";
import { run } from "./lib/run.mjs";

for (const d of ["src/generated", "public/vo", "public/stock", ".tmp"]) mkdirSync(path.join(ENGINE, d), { recursive: true });
mkdirSync(SPECS, { recursive: true });
mkdirSync(OUTPUTS, { recursive: true });

// Stubs so the engine type-checks / opens in the studio before the first build.
const specTs = path.join(ENGINE, "src", "generated", "spec.ts");
if (!existsSync(specTs)) {
  writeFileSync(
    specTs,
    'import type { VideoSpec } from "../engine/types";\nimport { defaultTheme } from "../engine/types";\n\n' +
      'export const videoSpec: VideoSpec = { slug: "empty", title: "Run npm run make first", width: 1080, height: 1920, fps: 30, theme: defaultTheme, scenes: [{ id: "01-end", type: "end", durationInFrames: 60 }] };\n',
  );
}
const capTs = path.join(ENGINE, "src", "captions.ts");
if (!existsSync(capTs)) {
  writeFileSync(capTs, "export type CaptionChunk = { text: string; start: number; end: number };\n\nexport const captions: Record<string, CaptionChunk[]> = {};\n");
}

const cli = remotionCli();
if (!cli) {
  console.log("[setup] video engine not found yet - run `npm install` again from the repo root.");
} else {
  console.log("[setup] making sure the render browser is downloaded (first time only, ~100 MB)...");
  const r = await run(process.execPath, [cli, "browser", "ensure"], { cwd: ENGINE, allowFail: true, capture: true });
  console.log(r.code === 0 ? "[setup] render browser ready" : "[setup] browser download failed (offline?) - it will retry on the first render");
}
console.log("[setup] done. Check everything with: npm run doctor");
