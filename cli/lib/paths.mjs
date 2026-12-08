// Shared paths and binaries. Everything here comes from npm: no system installs.
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

export const WORKSPACE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const ENGINE = path.join(WORKSPACE, "my-video");
export const SPECS = path.join(WORKSPACE, "specs");
export const OUTPUTS = path.join(WORKSPACE, "outputs");
export const TTS = path.join(WORKSPACE, "tools", "tts", "snipsound", "snipsound-tts.js");
// Kokoro voices run straight in Node - no browser: English (af_heart...) and French (ff_siwis, pronounced by
// espeak-ng in WASM). Other voices use snipsound. Keep in sync with KOKORO_LANG_VOICES in kokoro-tts.mjs.
export const KOKORO_TTS = path.join(WORKSPACE, "tools", "tts", "kokoro", "kokoro-tts.mjs");
export const isKokoroVoice = (v) => /^(af|am|bf|bm)_[a-z]+$/.test(String(v || "")) || ["ff_siwis"].includes(String(v || ""));
export const PEXELS = path.join(WORKSPACE, "tools", "pexels", "pexels-scraper.js");

function resolveBin(pkg) {
  try {
    const p = require(pkg).path;
    return p && existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/** FFmpeg / FFprobe shipped by npm (@ffmpeg-installer, @ffprobe-installer). */
export const ffmpegPath = () => resolveBin("@ffmpeg-installer/ffmpeg");
export const ffprobePath = () => resolveBin("@ffprobe-installer/ffprobe");

/** Remotion CLI entry (hoisted to the root node_modules by npm workspaces). */
export function remotionCli() {
  for (const base of [ENGINE, WORKSPACE]) {
    try {
      const pkg = createRequire(path.join(base, "package.json")).resolve("@remotion/cli/package.json");
      const cli = path.join(path.dirname(pkg), "remotion-cli.js");
      if (existsSync(cli)) return cli;
    } catch {
      /* try next */
    }
  }
  return null;
}

/** Chrome Headless Shell that Remotion downloads into node_modules/.remotion. */
function remotionHeadlessShell() {
  const exe = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  for (const base of [path.join(WORKSPACE, "node_modules", ".remotion"), path.join(ENGINE, "node_modules", ".remotion")]) {
    if (!existsSync(base)) continue;
    const stack = [base];
    while (stack.length) {
      const dir = stack.pop();
      let entries = [];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.name === exe) return p;
      }
    }
  }
  return null;
}

const SYSTEM_BROWSERS = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
];

/** A Chromium for snipsound TTS: env override, installed browser, else Remotion's own. */
export function findBrowser() {
  const env = process.env.SNIPSOUND_BROWSER;
  if (env && existsSync(env)) return env;
  for (const p of SYSTEM_BROWSERS) if (existsSync(p)) return p;
  return remotionHeadlessShell();
}
