#!/usr/bin/env node
// npm run new -- "topic" [--subject "GTA 6"] [--for youtube|shorts|tiktok|reels|instagram] [--aspect 9:16|16:9] [--seconds 60 | 180-240 | 3-4m] [--slug my-slug] [--force] --vision <CODE|none> [--review visual|blind] [--asked "the user's picks"]
// Writes specs/<slug>.json with the right number of scenes and the right rhythm.
// The agent only replaces every "WRITE ..." value with real content.
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SPECS, WORKSPACE } from "./lib/paths.mjs";
import { LOOKS, pickDesignFor } from "./lib/spec.mjs";
import { checkVision } from "./lib/vision.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const valueFlags = new Set(["--aspect", "--seconds", "--slug", "--for", "--subject", "--facts", "--vision", "--review", "--asked"]);
const topic = argv.filter((a, i) => !a.startsWith("--") && !valueFlags.has(argv[i - 1])).join(" ").trim();
if (!topic) {
  console.log('usage: npm run new -- "your topic" --for youtube --seconds 210   (or --for shorts / tiktok / reels, or --aspect 9:16|16:9)');
  process.exit(1);
}
// platform -> shape: a YouTube video is 16:9; Shorts / TikTok / Reels / stories are 9:16
const platform = String(opt("--for", "")).toLowerCase();
// the named thing the video is about (a game, person, product, place): half the footage becomes real photos of it
const subject = String(opt("--subject", "")).trim();
// what the agent found with web search (dates, numbers, names) - required by check for news-type videos
const facts = String(opt("--facts", "")).trim();
const brief = String(opt("--asked", "")).trim();

// can this agent see? proven by reading the code from npm run vision-test, never assumed
const sight = checkVision(opt("--vision", ""));
if (sight === "untested" || !argv.includes("--vision")) {
  console.log("NOT CREATED - run the vision test first (it tests YOU, the agent - don't ask the user):");
  console.log("  npm run vision-test");
  console.log("Open the picture it names with your file-reading tool, then run this again with --vision <the 4 characters> (or --vision none if you can't see it).");
  process.exit(1);
}
const reviewArg = String(opt("--review", "")).toLowerCase();
if (sight === "seen" && reviewArg !== "visual" && reviewArg !== "blind") {
  console.log("NOT CREATED - you CAN see images, so the user decides how careful this video is.");
  console.log("Ask in your question round (clickable options):");
  console.log('  "Should I look at every scene as a picture before rendering? Slower and more tokens, but catches wrong footage and bad text."');
  console.log('  - "Yes, check every scene (recommended)"  - "No, go blind (faster)"');
  console.log("Then run this again with --review visual or --review blind (what the user picked).");
  process.exit(1);
}
const review = sight === "seen" ? reviewArg : "blind";
if (sight === "blind" && String(opt("--vision", "")).toLowerCase() !== "none") console.log("(that code doesn't match the picture - treating this as no vision: review blind)");
const VERTICAL = ["shorts", "short", "yt-shorts", "tiktok", "reels", "reel", "instagram", "ig", "story", "stories", "snapchat", "vertical"];
const HORIZONTAL = ["youtube", "yt", "video", "horizontal", "landscape", "web", "linkedin", "twitter", "x"];
let aspect = opt("--aspect", "") === "16:9" ? "16:9" : opt("--aspect", "") === "9:16" ? "9:16" : "";
if (!aspect && VERTICAL.includes(platform)) aspect = "9:16";
if (!aspect && HORIZONTAL.includes(platform)) aspect = "16:9";
if (!aspect) aspect = "9:16";
if (platform && ![...VERTICAL, ...HORIZONTAL].includes(platform)) console.log(`(--for "${platform}" unknown - using ${aspect}; use youtube, shorts, tiktok, reels or instagram)`);
// length: "90", "180-240" (the middle is used), "3-4m" / "3-4min" (minutes), "1:30"
function parseSeconds(v) {
  if (v === undefined) return 60;
  const t = String(v).toLowerCase().replace(/\s+/g, "").replace(/[–—]|to/g, "-");
  const mins = /m(in)?(ute)?s?$/.test(t);
  const m = t.match(/^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?/);
  if (/^\d+:\d{2}$/.test(t)) {
    const [a, b] = t.split(":").map(Number);
    return a * 60 + b;
  }
  if (!m) return 60;
  const lo = Number(m[1]);
  const hi = m[2] ? Number(m[2]) : lo;
  const mid = (lo + hi) / 2;
  return Math.round(mins ? mid * 60 : mid);
}
const asked = opt("--seconds", undefined);
const seconds = Math.max(15, Math.min(1800, asked === undefined ? (aspect === "16:9" ? 180 : 60) : parseSeconds(asked) || 60));
const slug = (opt("--slug", topic) || topic)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 48) || "my-video";
const file = path.join(SPECS, `${slug}.json`);
if (existsSync(file) && !argv.includes("--force")) {
  console.log(`${path.relative(WORKSPACE, file)} already exists. Edit it, or add --force to overwrite.`);
  process.exit(1);
}

// Old specs from earlier topics confuse agents (they read them and copy
// them). Move them out of sight into archive/<time>/ - nothing is deleted.
// This must NEVER stop a new video: a folder Windows won't move (open in a viewer,
// Explorer, a player...) is copied instead, or simply left where it is.
{
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dest = path.join(WORKSPACE, "archive", stamp);
  let moved = 0;
  let left = 0;
  const move = (from, sub) => {
    const to = path.join(dest, sub, path.basename(from));
    try {
      mkdirSync(path.join(dest, sub), { recursive: true });
      try {
        renameSync(from, to);
      } catch {
        cpSync(from, to, { recursive: true, force: true }); // locked: copy instead
        try {
          rmSync(from, { recursive: true, force: true });
        } catch {
          left++; // the locked bits stay; harmless, agents never read outputs/
        }
      }
      moved++;
    } catch {
      left++;
    }
  };
  if (existsSync(SPECS)) {
    // a spec edited in the last 3 hours may belong to another chat that is still working on it: leave it
    const recent = (p) => Date.now() - statSync(p).mtimeMs < 3 * 3600 * 1000;
    for (const f of readdirSync(SPECS)) if (f.endsWith(".json") && f !== `${slug}.json` && !recent(path.join(SPECS, f))) move(path.join(SPECS, f), "specs");
    // old html scene files from earlier videos
    const scenes = path.join(SPECS, "scenes");
    if (existsSync(scenes)) for (const f of readdirSync(scenes)) if (!recent(path.join(scenes, f))) move(path.join(scenes, f), path.join("specs", "scenes"));
  }
  // outputs/ is never touched: finished videos keep their links working
  // (other sessions may still be rendering or sharing them). Agents never read outputs/.
  if (moved) console.log(`moved ${moved} old spec(s) to archive/${stamp}/ (never open archive/)`);
  if (left) console.log(`(${left} old item(s) were in use and stayed put - that's fine, just continue)`);
}

// ~4.5 s per spoken sentence. Rhythm: 3 footage shots, then 1 design screen, repeat; end card last.
// Design screens rotate through different layouts so no two videos (or minutes) look alike.
const count = Math.max(4, Math.round(seconds / 4.5));
const S = (i) => `WRITE sentence ${i} about ${topic}.`;
const DESIGN_SLOTS = [
  (id, i) => ({ id: `${id}-text`, type: "text", say: S(i), kicker: "WRITE 1-3 word label", headline: "WRITE 3-7 word statement, *one key word* in stars" }),
  (id, i) => ({ id: `${id}-metric`, type: "metric", say: `WRITE sentence ${i} with a real number about ${topic}.`, value: "WRITE number like 73%", label: "WRITE what the number means" }),
  (id, i) => ({ id: `${id}-kinetic`, type: "block", block: "kinetic", say: S(i), words: ["WRITE", "3-5 punchy", "*words*"] }),
  (id, i) => ({ id: `${id}-panel`, type: "panel", say: S(i), panelTitle: "WRITE short title", rows: [{ label: "WRITE label", value: "WRITE value" }, { label: "WRITE label", value: "WRITE value" }, { label: "WRITE label", value: "WRITE value" }] }),
  (id, i) => ({ id: `${id}-chart`, type: "block", block: "chart", say: `WRITE sentence ${i} comparing real numbers.`, headline: "WRITE chart title", bars: [{ label: "WRITE", value: 10 }, { label: "WRITE", value: 20 }, { label: "WRITE", value: 30 }], unit: "WRITE unit or delete this line" }),
  (id, i) => ({ id: `${id}-split`, type: "split", say: S(i), left: { title: "WRITE before / myth", items: ["WRITE point", "WRITE point"] }, right: { title: "WRITE after / fact", items: ["WRITE point", "WRITE point"] } }),
];
const hash = (salt) => [...(slug + salt)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const offset = hash("slots") % DESIGN_SLOTS.length;
const scenes = [];
let css = 0;
let footageN = 0;
for (let i = 1; i <= count; i++) {
  const id = String(i).padStart(2, "0");
  if (i === count) {
    scenes.push({ id: `${id}-end`, type: "end", say: "WRITE the closing sentence.", headline: "WRITE 2-5 word closing title" });
  } else if (i % 4 === 0) {
    scenes.push(DESIGN_SLOTS[(offset + css++) % DESIGN_SLOTS.length](id, i));
  } else {
    footageN = (footageN || 0) + 1;
    if (subject && footageN % 2 === 1) {
      scenes.push({ id: `${id}-photo`, type: "photo", say: S(i), photo: `${subject} WRITE what this scene shows` });
    } else {
      scenes.push({ id: `${id}-stock`, type: "stock", say: S(i), query: "WRITE 2-4 words for the Pexels video" });
    }
  }
}

// a colour look + a design identity picked from the topic: a starting point, the agent should make it its own
const looks = Object.keys(LOOKS);
const look = looks[hash("") % looks.length];
const design = pickDesignFor(slug);
const spec = {
  slug,
  title: topic.replace(/\b\w/g, (c) => c.toUpperCase()),
  aspect,
  seconds,
  ...(subject ? { subject } : {}),
  ...(facts ? { facts } : {}),
  ...(brief ? { brief } : {}),
  vision: sight === "seen",
  review,
  workflow: "approve",
  source: "WRITE the footage mix the user chose: stock only | stock + real photos | web clips (YouTube/TikTok...) + stock + photos + motion screens",
  look,
  design,
  voice: "af_heart",
  speed: 1,
  scenes,
};
mkdirSync(SPECS, { recursive: true });
writeFileSync(file, JSON.stringify(spec, null, 2) + "\n");
const rel = path.relative(WORKSPACE, file).split(path.sep).join("/");
console.log(`created ${rel} (${count} scenes, about ${seconds}s, ${aspect}${platform ? ` for ${platform}` : ""})`);
console.log("");
console.log("next (AGENTS.md has the details) - one command at a time, each finishes by itself:");
console.log(`  1. edit ${rel}: replace EVERY value that starts with WRITE ("say" = ONE sentence, under 28 words)`);
if (subject) console.log(`     - "${subject}" scenes are "photo": write what each shows ("${subject} " + the thing the sentence is about), then pick exact images with npm run images -- "${subject} ..."`);
console.log(`     - footage scenes: generic things -> Pexels ("query"); a specific person/game/product/place/event -> "type": "photo" + "photo"`);
console.log(`     - make the look yours: "look" (${look}) and "design" (${JSON.stringify(design)}) - see AGENTS.md "Design the video"`);
if (count > 30) {
  console.log(`     - ${count} scenes is long: fill 20 scenes, run check, fix, then the next 20. Never rewrite the whole file at once.`);
}
console.log(`  2. npm run check -- ${rel}     (fix every SPEC ERRORS line; npm run scenes -- ${rel} lists all scenes)`);
console.log(`  3. npm run script -- ${rel}    (paste the script in chat; ask approve or change; only after yes: npm run approve -- ${rel} --script)`);
console.log(`  4. npm run voice -- ${rel}     (give the user the VOICE PREVIEW link; ask; only after yes: npm run approve -- ${rel} --voice)`);
console.log(`  5. npm run assets -- ${rel}    (about a minute per run; run it again until it says ASSETS DONE)`);
console.log(`  6. npm run preview-scenes -- ${rel}   (open every SHEET for the user - browser.tabs.open - and keep the pictures in the chat, then ask scene by scene; only after yes: npm run approve -- ${rel} --scene 3)`);
if (review === "visual") console.log(`     REVIEW: visual - also open every FOOTAGE sheet yourself; fix wrong clips and preview those scenes again with --scenes 3,7`);
console.log(`  7. npm run make -- ${rel}      (refuses until script + voice + every scene are approved; starts a background job - tell the user the rough time, then video_job gives the progress and the VIDEO LINK)`);
