#!/usr/bin/env node
// npm run doctor -> one line per requirement. Every FAIL line says the exact fix.
// Nothing here ever asks you to install system software except Node itself.
import { ffmpegPath, ffprobePath, findBrowser, remotionCli } from "./lib/paths.mjs";

const rows = [];
const add = (ok, name, detail) => rows.push([ok, name, detail]);

const [maj, min] = process.versions.node.split(".").map(Number);
add(maj > 22 || (maj === 22 && min >= 13), "node", `v${process.versions.node} (need 22.13+; get it from nodejs.org if older)`);
add(Boolean(remotionCli()), "video engine", remotionCli() ? "installed" : "missing - run: npm install");
add(Boolean(ffmpegPath()), "ffmpeg (npm)", ffmpegPath() || "missing - run: npm install");
add(Boolean(ffprobePath()), "ffprobe (npm)", ffprobePath() || "missing - run: npm install");
const browser = findBrowser();
add(Boolean(browser), "tts browser", browser || "missing - run: npm install (downloads one)");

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
