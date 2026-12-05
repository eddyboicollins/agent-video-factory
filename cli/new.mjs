#!/usr/bin/env node
// npm run new -- "topic" [--aspect 9:16|16:9] [--seconds 60] [--slug my-slug] [--force]
// Writes specs/<slug>.json with the right number of scenes and the right rhythm.
// The agent only replaces every "WRITE ..." value with real content.
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OUTPUTS, SPECS, WORKSPACE } from "./lib/paths.mjs";
import { LOOKS } from "./lib/spec.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const valueFlags = new Set(["--aspect", "--seconds", "--slug"]);
const topic = argv.filter((a, i) => !a.startsWith("--") && !valueFlags.has(argv[i - 1])).join(" ").trim();
if (!topic) {
  console.log('usage: npm run new -- "your topic" --aspect 9:16 --seconds 60');
  process.exit(1);
}
const aspect = opt("--aspect", "9:16") === "16:9" ? "16:9" : "9:16";
const seconds = Math.max(15, Math.min(1800, Number(opt("--seconds", 60)) || 60));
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

// Old specs and videos from earlier topics confuse agents (they read them and copy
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
    for (const f of readdirSync(SPECS)) if (f.endsWith(".json") && f !== `${slug}.json`) move(path.join(SPECS, f), "specs");
  }
  if (existsSync(OUTPUTS)) {
    for (const d of readdirSync(OUTPUTS)) if (d !== slug) move(path.join(OUTPUTS, d), "outputs");
  }
  if (moved) console.log(`moved ${moved} old spec(s)/video(s) to archive/${stamp}/ (never open archive/)`);
  if (left) console.log(`(${left} old item(s) were in use and stayed put - that's fine, just continue)`);
}

// ~4.5 s per spoken sentence. Rhythm: 3 Pexels shots, then 1 CSS screen, repeat; end card last.
const count = Math.max(4, Math.round(seconds / 4.5));
const scenes = [];
let css = 0;
for (let i = 1; i <= count; i++) {
  const id = String(i).padStart(2, "0");
  if (i === count) {
    scenes.push({ id: `${id}-end`, type: "end", say: "WRITE the closing sentence.", headline: "WRITE 2-5 word closing title" });
  } else if (i % 4 === 0) {
    css++;
    scenes.push(
      css % 2
        ? { id: `${id}-text`, type: "text", say: `WRITE sentence ${i} about ${topic}.`, kicker: "WRITE 1-3 word label", headline: "WRITE 3-7 word statement" }
        : { id: `${id}-metric`, type: "metric", say: `WRITE sentence ${i} with a real number about ${topic}.`, value: "WRITE number like 73%", label: "WRITE what the number means" },
    );
  } else {
    scenes.push({ id: `${id}-stock`, type: "stock", say: `WRITE sentence ${i} about ${topic}.`, query: "WRITE 2-4 words for the Pexels video" });
  }
}

// a colour look picked from the topic, so every video doesn't come out blue
const looks = Object.keys(LOOKS);
const look = looks[[...slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % looks.length];
const spec = {
  slug,
  title: topic.replace(/\b\w/g, (c) => c.toUpperCase()),
  aspect,
  look,
  voice: "af_heart",
  speed: 1,
  scenes,
};
mkdirSync(SPECS, { recursive: true });
writeFileSync(file, JSON.stringify(spec, null, 2) + "\n");
const rel = path.relative(WORKSPACE, file).replace(/\\/g, "/");
console.log(`created ${rel} (${count} scenes, about ${seconds}s, ${aspect})`);
console.log("");
console.log("next:");
console.log(`  1. edit ${rel}: replace EVERY value that starts with WRITE`);
console.log('     - "say": ONE spoken sentence, under 28 words');
console.log('     - "query": 2-4 plain words describing the Pexels video (e.g. "dog running beach")');
console.log(`     - "look" is ${look}; change it if another fits the mood better: ${looks.join(", ")}`);
if (count > 30) {
  console.log(`     - ${count} scenes is long: fill 20 scenes, run check, fix, then the next 20. Never rewrite the whole file at once.`);
}
console.log(`  2. npm run check -- ${rel}`);
console.log(`  3. npm run make -- ${rel}`);
