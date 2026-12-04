#!/usr/bin/env node
/**
 * make.mjs — one entry point for both engines.
 *
 *   node make.mjs specs/my-topic.json          # Remotion (narrated: TTS + Pexels + captions)
 *   node make.mjs depression-video             # HyperFrames (cinematic: HTML/CSS/GSAP)
 *   node make.mjs --engine hyperframes <dir>   # force HyperFrames
 *   node make.mjs --engine remotion <spec>     # force Remotion
 *
 * Auto: a .json target -> Remotion; a folder with hyperframes.json -> HyperFrames.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === "win32";
let args = process.argv.slice(2);

const HELP = `usage:
  node make.mjs specs/<file>.json                 Remotion (TTS + Pexels + captions)
  node make.mjs <hyperframes-dir>                 HyperFrames (cinematic HTML -> MP4)
  node make.mjs --engine hyperframes <dir>        force HyperFrames
  node make.mjs --engine remotion <spec>          force Remotion

pipeline flags (Remotion): --no-tts --no-stock --no-render --verify --force-tts
                           --out <path> --python <path> --allow-multi-sentence
general:                   --engine auto|remotion|hyperframes   --dry-run

examples:
  node make.mjs specs/example-9x16.json
  node make.mjs depression-video

engines:
  Remotion   narrated, stock B-roll, word captions, long-form, data
  HyperFrames cinematic titles, kinetic type, motion graphics, short hero pieces

tip: run \`npm run setup\` once to check Node, Python, browser and FFmpeg.`;

if (!args.length || args.includes("--help")) {
  console.log(HELP);
  process.exit(args.length ? 0 : 1);
}

// ---------------------------------------------------------------- engine
const engineIdx = args.indexOf("--engine");
let engine = "auto";
if (engineIdx !== -1) {
  engine = args[engineIdx + 1] || "auto";
  args.splice(engineIdx, 2);
}
if (!["auto", "remotion", "hyperframes"].includes(engine)) {
  console.error(`unknown --engine "${engine}" (use auto | remotion | hyperframes)`);
  process.exit(1);
}

const dryRun = args.includes("--dry-run");
if (dryRun) args = args.filter((a) => a !== "--dry-run");

function isHyperframesDir(dir) {
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
    if (fs.existsSync(path.join(dir, "hyperframes.json"))) return true;
    const idx = path.join(dir, "index.html");
    return fs.existsSync(idx) && fs.readFileSync(idx, "utf8").includes("data-composition-id");
  } catch {
    return false;
  }
}

let target = args[0];
if (engine === "auto") {
  if (target && target.toLowerCase().endsWith(".json")) engine = "remotion";
  else if (target && isHyperframesDir(path.resolve(root, target))) engine = "hyperframes";
  else engine = "remotion";
}

// ---------------------------------------------------------------- HyperFrames branch
function installerBin(name) {
  try {
    return name === "ffmpeg"
      ? require("@ffmpeg-installer/ffmpeg").path
      : require("@ffprobe-installer/ffprobe").path;
  } catch {
    return null;
  }
}

function findBundledFfmpeg() {
  const base = path.join(root, "depression-video", "ffmpeg");
  if (!fs.existsSync(base)) return null;
  const stack = [base];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.toLowerCase() === (isWin ? "ffmpeg.exe" : "ffmpeg")) return p;
    }
  }
  return null;
}

if (engine === "hyperframes") {
  if (!target) target = "depression-video";
  const dir = path.resolve(root, target);
  if (!isHyperframesDir(dir)) {
    console.error(`not a HyperFrames project: ${dir}`);
    console.error(`expected a folder with hyperframes.json or an index.html containing data-composition-id.`);
    process.exit(1);
  }

  // FFmpeg: env -> npm installer -> PATH -> bundled demo.
  if (!process.env.HYPERFRAMES_FFMPEG_PATH) {
    const instF = installerBin("ffmpeg");
    if (instF && fs.existsSync(instF)) {
      process.env.HYPERFRAMES_FFMPEG_PATH = instF;
      console.log(`\x1b[36m▸ setup\x1b[0m using FFmpeg (npm): ${instF}`);
    }
  }
  if (!process.env.HYPERFRAMES_FFPROBE_PATH) {
    const instP = installerBin("ffprobe");
    if (instP && fs.existsSync(instP)) process.env.HYPERFRAMES_FFPROBE_PATH = instP;
  }
  if (!process.env.HYPERFRAMES_FFMPEG_PATH) {
    const onPath = spawnSync("ffmpeg", ["-version"], { encoding: "utf8", windowsHide: true });
    if (onPath.status === 0) {
      console.log("\x1b[36m▸ setup\x1b[0m using FFmpeg from PATH");
    } else {
      const bundled = findBundledFfmpeg();
      if (bundled) {
        process.env.HYPERFRAMES_FFMPEG_PATH = bundled;
        const probe = path.join(path.dirname(bundled), isWin ? "ffprobe.exe" : "ffprobe");
        if (fs.existsSync(probe)) process.env.HYPERFRAMES_FFPROBE_PATH = probe;
        console.log(`\x1b[36m▸ setup\x1b[0m using bundled FFmpeg: ${bundled}`);
      } else {
        console.warn(
          "\x1b[33m▸ setup\x1b[0m FFmpeg not found — run `npm install` (installs the npm FFmpeg) or set HYPERFRAMES_FFMPEG_PATH.",
        );
      }
    }
  }
  if (process.env.HYPERFRAMES_FFMPEG_PATH && !process.env.HYPERFRAMES_FFPROBE_PATH) {
    const guess = path.join(
      path.dirname(process.env.HYPERFRAMES_FFMPEG_PATH),
      isWin ? "ffprobe.exe" : "ffprobe",
    );
    if (fs.existsSync(guess)) process.env.HYPERFRAMES_FFPROBE_PATH = guess;
  }

  if (dryRun) {
    console.log(`engine=hyperframes target=${dir}`);
    if (process.env.HYPERFRAMES_FFMPEG_PATH) console.log(`ffmpeg=${process.env.HYPERFRAMES_FFMPEG_PATH}`);
    if (process.env.HYPERFRAMES_FFPROBE_PATH) console.log(`ffprobe=${process.env.HYPERFRAMES_FFPROBE_PATH}`);
    process.exit(0);
  }

  console.log(`\x1b[36m▸ engine\x1b[0m HyperFrames -> ${dir}`);
  if (args.length > 1) {
    console.warn(`\x1b[33m▸\x1b[0m extra flags are not forwarded for HyperFrames; run inside the folder for full control.`);
  }
  const npm = isWin ? "npm.cmd" : "npm";
  const r = spawnSync(npm, ["run", "render"], {
    cwd: dir,
    stdio: "inherit",
    windowsHide: true,
    env: process.env,
  });
  process.exit(r.status ?? 1);
}

// ---------------------------------------------------------------- Remotion branch
if (!target) {
  console.log(HELP);
  process.exit(1);
}

if (dryRun) {
  console.log(`engine=remotion target=${target}`);
  process.exit(0);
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

console.log(`\x1b[36m▸ engine\x1b[0m Remotion`);

// 3. Hand off to the pipeline.
const child = spawn(
  process.execPath,
  [path.join(root, "my-video", "scripts", "pipeline.mjs"), ...args],
  { cwd: root, stdio: "inherit" },
);

child.on("close", (code) => process.exit(code ?? 0));
