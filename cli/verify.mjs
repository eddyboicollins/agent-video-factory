#!/usr/bin/env node
// npm run verify -- <slug>   -> plain-text checks of the finished MP4 (no vision needed).
import path from "node:path";
import { pathToFileURL } from "node:url";
import { printVerify, verifyVideo } from "./lib/verify.mjs";

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!arg) {
  console.log("usage: npm run verify -- <slug>     (slug = the spec file name without .json)");
  process.exit(1);
}
const slug = path.basename(arg, ".json");
const report = await verifyVideo(slug);
printVerify(report);
if (report.pass) console.log(`VIDEO LINK: [Open the video](${pathToFileURL(report.video).href})`);
process.exit(report.pass ? 0 : 1);
