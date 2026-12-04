#!/usr/bin/env node
/**
 * setup.mjs — preflight for the AIO video maker.
 *
 *   node setup.mjs            # check, reuse what exists, install local bits (venv + deps)
 *   node setup.mjs --check    # only report, install nothing
 *   node setup.mjs --ffmpeg   # also print how to get FFmpeg
 *
 * Node is required. Python is optional but recommended (trim + word captions).
 * This script never silently installs OS packages: it reuses what is present,
 * creates the Python venv + deps when Python exists, installs engine deps when
 * missing, and prints the exact fix for everything else.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === "win32";
const argv = new Set(process.argv.slice(2));
const checkOnly = argv.has("--check") || argv.has("--no-install");
const soft = argv.has("--soft"); // postinstall: never fail the install
const wantFfmpeg = argv.has("--ffmpeg");

const color = {
  g: (s) => `\x1b[32m${s}\x1b[0m`,
  y: (s) => `\x1b[33m${s}\x1b[0m`,
  r: (s) => `\x1b[31m${s}\x1b[0m`,
  b: (s) => `\x1b[36m${s}\x1b[0m`,
  d: (s) => `\x1b[2m${s}\x1b[0m`,
};

const rows = [];
let failures = 0;
const add = (icon, label, detail) => rows.push([icon, label, detail || ""]);
const ok = (label, detail) => add(color.g("OK "), label, detail);
const warn = (label, detail) => add(color.y("!! "), label, detail);
const bad = (label, detail) => {
  failures++;
  add(color.r("XX "), label, detail);
};

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, ...opts });
}
function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- Node (required)
const nodeVersion = process.versions.node;
const [nodeMajor, nodeMinor] = nodeVersion.split(".").map(Number);
const nodeOk =
  nodeMajor >= 24 || (nodeMajor === 22 && nodeMinor >= 13) || (nodeMajor === 20 && nodeMinor >= 19) || nodeMajor > 22;
if (nodeOk) ok("Node.js (required)", `v${nodeVersion}`);
else bad("Node.js (required)", `v${nodeVersion} — need 20.19+, 22.13+, or 24+`);

// ---------------------------------------------------------------- engine deps
const engineModules = path.join(root, "my-video", "node_modules");
if (exists(engineModules)) {
  ok("Remotion engine", "my-video/node_modules present");
} else if (checkOnly) {
  warn("Remotion engine", "missing — run `npm install`");
} else {
  console.log(color.b("→ installing Remotion engine (my-video)..."));
  const npm = isWin ? "npm.cmd" : "npm";
  const r = run(npm, ["--prefix", "my-video", "install"], { cwd: root, stdio: "inherit" });
  if (r.status === 0) ok("Remotion engine", "installed");
  else bad("Remotion engine", "install failed — run `npm install` manually");
}

// Ensure generated / ignored folders exist, so a fresh clone never trips on a
// missing directory (src/generated, out, public/vo, public/stock).
for (const d of ["my-video/src/generated", "my-video/out", "my-video/public/vo", "my-video/public/stock"]) {
  try {
    fs.mkdirSync(path.join(root, d), { recursive: true });
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------- Python (optional)
function findSystemPython() {
  const candidates = [];
  if (process.env.PYTHON) candidates.push({ cmd: process.env.PYTHON, args: [] });
  candidates.push({ cmd: "python", args: [] }, { cmd: "python3", args: [] }, { cmd: "py", args: ["-3"] });
  for (const c of candidates) {
    const r = run(c.cmd, [...c.args, "--version"]);
    if (r.status === 0) return c;
  }
  return null;
}

const venvPy = isWin
  ? path.join(root, ".venv", "Scripts", "python.exe")
  : path.join(root, ".venv", "bin", "python");
const hasVenv = exists(venvPy) && run(venvPy, ["--version"]).status === 0;

if (hasVenv) {
  ok("Python (optional)", `${(run(venvPy, ["--version"]).stdout || "").trim()} — .venv`);
} else {
  const sys = findSystemPython();
  if (!sys) {
    warn("Python (optional)", "not found — trim + word captions skipped; install 3.10+ for best results");
  } else {
    const version = (run(sys.cmd, [...sys.args, "--version"]).stdout || "").trim();
    ok("Python (optional)", version || sys.cmd);
    if (checkOnly) {
      warn("Python venv", "missing — `npm run setup` creates it");
    } else {
      console.log(color.b("→ creating .venv..."));
      const r = run(sys.cmd, [...sys.args, "-m", "venv", ".venv"], { cwd: root, stdio: "inherit" });
      if (r.status !== 0) bad("Python venv", "creation failed");
    }
  }
}

// deps (only if a venv exists)
if (exists(venvPy)) {
  const probe = run(venvPy, ["-c", "import numpy, soundfile, librosa, torch, transformers"]);
  if (probe.status === 0) {
    ok("Python deps", "numpy · soundfile · librosa · torch · transformers");
  } else if (checkOnly) {
    warn("Python deps", "missing — `npm run setup` installs them");
  } else {
    console.log(color.b("→ installing Python deps (first run downloads torch, ~130 MB)..."));
    const pip = run(
      venvPy,
      ["-m", "pip", "install", "numpy", "soundfile", "librosa", "torch", "transformers"],
      { stdio: "inherit" },
    );
    if (pip.status === 0) ok("Python deps", "installed");
    else bad("Python deps", "pip install failed — see output above");
  }
}

// ---------------------------------------------------------------- browser
const browserCandidates = [
  process.env.SNIPSOUND_BROWSER,
  process.env.HYPERFRAMES_BROWSER_PATH,
  "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const browser = browserCandidates.find((p) => exists(p));
if (browser) ok("Browser (TTS + render)", browser);
else bad("Browser (TTS + render)", "install Chrome/Edge/Brave, or set SNIPSOUND_BROWSER");

// ---------------------------------------------------------------- FFmpeg (optional)
let ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
if (ffmpeg && !exists(ffmpeg)) ffmpeg = null;
// npm-installed FFmpeg (portable, no system PATH needed)
if (!ffmpeg) {
  try {
    const p = require("@ffmpeg-installer/ffmpeg").path;
    if (p && exists(p)) ffmpeg = p;
  } catch {
    /* package not installed */
  }
}
if (!ffmpeg) {
  const probe = run("ffmpeg", ["-version"]);
  if (probe.status === 0) ffmpeg = "ffmpeg (on PATH)";
}
// reusable build shipped in the optional demo
if (!ffmpeg) {
  const demoBin = path.join(root, "depression-video", "ffmpeg");
  if (exists(demoBin)) {
    const stack = [demoBin];
    while (stack.length) {
      const dir = stack.pop();
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.name.toLowerCase() === (isWin ? "ffmpeg.exe" : "ffmpeg")) ffmpeg = p;
      }
    }
  }
}
if (ffmpeg) {
  ok("FFmpeg (optional)", ffmpeg);
} else {
  warn("FFmpeg (optional)", "only the HyperFrames demo needs it");
  if (wantFfmpeg) {
    console.log(color.d("  Windows: winget install Gyan.FFmpeg   |   macOS: brew install ffmpeg   |   Linux: sudo apt install ffmpeg"));
    console.log(color.d("  Then set HYPERFRAMES_FFMPEG_PATH + HYPERFRAMES_FFPROBE_PATH."));
  }
}

// ---------------------------------------------------------------- report
const width = Math.max(...rows.map((r) => r[1].length));
console.log("\n" + color.b("AIO Video Maker — preflight") + "\n");
for (const [icon, label, detail] of rows) {
  console.log(`${icon} ${label.padEnd(width)}  ${color.d(detail)}`);
}
console.log("");
if (failures === 0) {
  console.log(color.g("Ready. Make a video:"));
  console.log(color.d("  node make.mjs specs/example-9x16.json"));
  console.log(color.d("  (the pipeline auto-uses .venv if present)"));
} else {
  console.log(color.y(`${failures} required item(s) missing.`) + " Fix the rows marked XX, then re-run `npm run setup`.");
}
if (checkOnly) console.log(color.d("\n(check-only mode: nothing was installed)"));
process.exitCode = soft ? 0 : failures === 0 ? 0 : 1;
