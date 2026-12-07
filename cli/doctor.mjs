#!/usr/bin/env node
// npm run doctor -> one line per requirement. Every FAIL line says the exact fix.
// Nothing here ever asks you to install system software except Node itself.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ENGINE, ffmpegPath, ffprobePath, findBrowser, remotionCli } from "./lib/paths.mjs";

const hasPkg = (name) => {
  try {
    createRequire(path.join(ENGINE, "package.json")).resolve(`${name}/package.json`);
    return true;
  } catch {
    return false;
  }
};

const rows = [];
const add = (ok, name, detail) => rows.push([ok, name, detail]);

const [maj, min] = process.versions.node.split(".").map(Number);
add(maj > 22 || (maj === 22 && min >= 13), "node", `v${process.versions.node} (need 22.13+; get it from nodejs.org if older)`);
add(Boolean(remotionCli()), "video engine", remotionCli() ? "installed" : "missing - run: npm install");
add(hasPkg("gsap"), "animation (gsap)", hasPkg("gsap") ? "installed" : "missing - run: npm install");
add(Boolean(ffmpegPath()), "ffmpeg (npm)", ffmpegPath() || "missing - run: npm install");
add(Boolean(ffprobePath()), "ffprobe (npm)", ffprobePath() || "missing - run: npm install");
const browser = findBrowser();
add(Boolean(browser), "tts browser (non-English voices)", browser || "missing - run: npm install (downloads one)");
add(existsSync(path.join(ENGINE, "..", "node_modules", "kokoro-js", "package.json")), "voice (Kokoro, English)", existsSync(path.join(ENGINE, "..", "node_modules", "kokoro-js", "package.json")) ? "installed (model downloads once, ~90 MB)" : "missing - run: npm install");

// the agent tools (opencode MCP server): must start and list its tools
{
  const { spawn } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), "mcp.mjs");
  const tools = await new Promise((resolve) => {
    const p = spawn(process.execPath, [server], { windowsHide: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    const done = (v) => {
      clearTimeout(t);
      p.kill();
      resolve(v);
    };
    const t = setTimeout(() => done({ error: err.trim().split("\n").slice(0, 3).join(" ") || "no answer in 10s" }), 10000);
    p.stdout.on("data", () => {
      const line = out.split("\n").find((l) => l.includes('"id":2'));
      if (line) done({ count: JSON.parse(line).result?.tools?.length || 0 });
    });
    p.on("exit", () => done({ error: err.trim().split("\n").slice(0, 3).join(" ") || "server exited" }));
    p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "doctor", version: "1" } } }) + "\n");
    p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
  });
  add(Boolean(tools.count), "agent tools (mcp)", tools.count ? `${tools.count} video_ tools ready` : `broken: ${tools.error} - this is a repo bug: update the repo (git pull), or report it`);
}

// web videos (search / transcribe / cut): yt-dlp is fetched on first use, so missing is fine
{
  const { YTDLP } = await import("./lib/webvideo.mjs");
  const { existsSync } = await import("node:fs");
  add(true, "web videos", existsSync(YTDLP) ? "yt-dlp ready" : "yt-dlp downloads itself on first use (npm run webvideos)");
}

async function reach(name, url) {
  try {
    const r = await fetch(url, { method: "GET", signal: AbortSignal.timeout(10000), headers: { "user-agent": "Mozilla/5.0" } });
    add(r.status < 500, name, `${url} -> HTTP ${r.status}`);
  } catch (e) {
    add(false, name, `${url} unreachable (${e.cause?.code || e.message}) - check internet`);
  }
}
await reach("internet: pexels", "https://www.pexels.com/");
await reach("internet: tts", "https://snipsound.com/tools/text-to-speech/");

for (const [ok, name, detail] of rows) console.log(`${ok ? "OK  " : "FAIL"} ${name.padEnd(17)} ${detail}`);
const bad = rows.filter((r) => !r[0]).length;
console.log(bad ? `DOCTOR: ${bad} problem(s) - apply the fixes above` : 'DOCTOR: all good. Next: npm run new -- "your topic"');
process.exit(bad ? 1 : 0);
