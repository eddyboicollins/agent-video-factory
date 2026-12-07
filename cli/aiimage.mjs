#!/usr/bin/env node
// npm run ai-image -- "a lone survivor on an empty misty street at dusk, cinematic" [--aspect 9:16|16:9]
// Makes an AI image (FLUX, backup Pollinations; no key) and prints its CODE. Use it in a scene: "ai": "<CODE>".
// Only for things that don't exist for real (concepts, metaphors, "imagine if..."). Real people/places/products: real photos.
import { makeAiImage } from "./lib/aiimage.mjs";

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const prompt = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")).join(" ");
const aspect = opt("--aspect", "9:16") === "16:9" ? "16:9" : "9:16";
if (!prompt) {
  console.log('usage: npm run ai-image -- "what the image shows, style" [--aspect 9:16|16:9]');
  process.exit(1);
}
const t = Date.now();
try {
  const r = await makeAiImage(prompt, aspect, (m) => process.stderr.write(m + "\n"));
  console.log(`AI IMAGE ${r.code}: "${r.prompt.slice(0, 100)}" - ${r.source}${r.width ? `, ${r.width}x${r.height}` : ""} (${((Date.now() - t) / 1000).toFixed(0)}s)`);
  if (r.source === "Pollinations") console.log("(backup used: smaller and watermarked. FLUX is busy or its free daily quota is used up - it resets daily; the user can set HF_TOKEN for more.)");
  console.log(`Use it: set "ai": "${r.code}" on a stock or photo scene (it is shown as a still with slow movement).`);
} catch (e) {
  console.log(`AI IMAGE FAILED: ${e.message}`);
  process.exit(1);
}
