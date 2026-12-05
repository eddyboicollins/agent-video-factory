#!/usr/bin/env node
// npm run images -- "what the photo shows" [--source all|free|web] [--limit 8]
// Text list of real photos (size, licence, description, page) - no vision needed.
// Use it to see what exists before writing a "photo" scene. make finds photos by itself.
import { searchImages } from "../tools/images/images.js";
import { rankPhotos } from "./lib/photos.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const q = argv.filter((a, i) => !a.startsWith("--") && !["--source", "--limit"].includes(argv[i - 1])).join(" ").trim();
if (!q) {
  console.log('usage: npm run images -- "Omaha beach landing 1944" [--source all|free|web] [--limit 8]');
  process.exit(1);
}
const res = rankPhotos(await searchImages(q, { source: opt("--source", "all"), limit: 12, onError: (s, m) => console.log(`(${s} unavailable: ${m})`) }), q, { width: 1920, height: 1080 });
const limit = Number(opt("--limit", 8));
res.slice(0, limit).forEach((r, i) => {
  console.log(`${i + 1}. ${r.title.slice(0, 80)}`);
  console.log(`   ${r.width ?? "?"}x${r.height ?? "?"} | ${r.source} | licence: ${r.free ? r.license : "unknown (web)"}${r.description ? ` | ${r.description.slice(0, 100)}` : ""}`);
  console.log(`   page: ${r.page}`);
});
if (!res.length) console.log("no photos found - try fewer, more common words");
else console.log(`\nto use one: a scene { "type": "photo", "say": "...", "photo": "${q}" } - make picks the best match automatically`);
