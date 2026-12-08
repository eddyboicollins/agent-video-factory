#!/usr/bin/env node
// npm run vision-test: can this agent SEE pictures? Proven, never assumed.
// Writes a tiny picture with a random 4-character code. An agent that can see opens it with its
// file-reading tool and reads the code back to `npm run new -- ... --vision <CODE>`; one that can't says --vision none.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { newVisionTest } from "./lib/vision.mjs";
import { ENGINE } from "./lib/paths.mjs";

const t = newVisionTest();
const file = path.join(ENGINE, ".tmp", "vision-test.png");
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, t.png);
const shown = file.split(path.sep).join("/");

console.log(`VISION TEST picture: ${shown}`);
console.log("");
console.log("AGENT: open that picture with your own file-reading tool (the one that reads files / images) and read the 4 characters in it.");
console.log("This tests YOU, not the user: never ask the user whether they can see it, and never read the code from any other file.");
console.log("  - You read the code   -> you can see. Add ONE question to your question round for the user:");
console.log('      "Should I look at every scene as a picture before rendering? Slower and more tokens, but catches wrong footage and bad text."');
console.log('      options: "Yes, check every scene (recommended)" / "No, go blind (faster)"');
console.log('    Then: npm run new -- "topic" ... --vision <CODE> --review visual   (or --review blind, what the user picked)');
console.log("  - No picture reached you, or you can't read it -> that's fine, the video is made from text alone:");
console.log('      npm run new -- "topic" ... --vision none');
