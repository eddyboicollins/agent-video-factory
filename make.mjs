#!/usr/bin/env node
/**
 * make.mjs — workspace entry point.
 *
 *   node make.mjs specs/my-video.json
 *   npm run make -- specs/my-video.json
 *
 * Self-healing: installs the engine if missing, creates the Python venv on
 * first run when Python is available, then hands off to the pipeline.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === "win32";
let args = process.argv.slice(2);

if (!args.length || args.includes("--help")) {
  console.log(`usage: node make.mjs specs/<file>.json [pipeline flags]
       npm run make -- specs/<file>.json

  --no-tts --no-stock --no-render --verify --force-tts
  --out <path> --python <path>
  --allow-multi-sentence   legacy escape hatch; new specs use one sentence per scene

examples:
  node make.mjs specs/example-9x16.json
  node make.mjs specs/example-16x9.json --no-render

tip: run \`npm run setup\` once to check Node, Python, browser and FFmpeg.`);
  process.exit(args.length ? 0 : 1);
}

// 1. Engine deps — reuse if present, install if missing.
const engineModules = path.join(root, "my-video", "node_modules");
if (!fs.existsSync(engineModules)) {
  console.log("\x1b[36m▸ setup\x1b[0m installing Remotion engine (my-video)...");
  const npm = isWin ? "npm.cmd" : "npm";
  const r = spawnSync(npm, ["--prefix", "my-video", "install"], {
    cwd: root,
    stdio: "inherit",
    windowsHide: true,
  });
  if (r.status !== 0) {
    console.error("\x1b[31m✗\x1b[0m engine install failed — run `npm install` manually.");
    process.exit(r.status ?? 1);
  }
}

// 2. Python — auto-use .venv; create it once when Python is available.
const venvPy = isWin
  ? path.join(root, ".venv", "Scripts", "python.exe")
  : path.join(root, ".venv", "bin", "python");
const wantsPython = args.some((a) => a === "--python" || a.startsWith("--python="));

function hasSystemPython() {
  for (const c of [
    ["python", []],
    ["python3", []],
    ["py", ["-3"]],
  ]) {
    const r = spawnSync(c[0], [...c[1], "--version"], { encoding: "utf8", windowsHide: true });
    if (r.status === 0) return true;
  }
  return false;
}

if (!wantsPython && !process.env.PYTHON) {
  if (!fs.existsSync(venvPy) && hasSystemPython()) {
    console.log(
      "\x1b[36m▸ setup\x1b[0m first run: creating .venv + Python deps (trim + word captions)...",
    );
    spawnSync(process.execPath, [path.join(root, "setup.mjs"), "--soft"], {
      cwd: root,
      stdio: "inherit",
    });
  }
  if (fs.existsSync(venvPy)) {
    args = [...args, "--python", venvPy];
    console.log(`\x1b[36m▸ setup\x1b[0m using Python: ${venvPy}`);
  } else {
    console.log(
      "\x1b[33m▸ setup\x1b[0m Python not found — audio won't be trimmed; captions use proportional timing.",
    );
  }
}

// 3. Hand off to the pipeline.
const child = spawn(
  process.execPath,
  [path.join(root, "my-video", "scripts", "pipeline.mjs"), ...args],
  { cwd: root, stdio: "inherit" },
);

child.on("close", (code) => process.exit(code ?? 0));
