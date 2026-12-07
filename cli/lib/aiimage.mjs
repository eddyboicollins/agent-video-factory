// AI images for scenes where nothing real exists (concepts, metaphors, "imagine if...").
// 1) FLUX.1-schnell on its official Hugging Face Space (public Gradio API, no key): sharp, no watermark.
// 2) Pollinations (no key) as backup: smaller, watermarked, 1 image per ~45 s per IP.
// Images live in my-video/public/ai/<CODE>.<ext>; a scene uses one with "ai": "<CODE>" or "ai": "<prompt>".
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENGINE } from "./paths.mjs";

export const AI_DIR = path.join(ENGINE, "public", "ai");
const INDEX = path.join(AI_DIR, "ai.json");
export const AI_RE = /^A[0-9A-Z]{4}$/;
const FLUX = "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api";
// Optional: a free Hugging Face token (HF_TOKEN env var) gives a much bigger daily GPU allowance than a guest.
const hfAuth = () => (process.env.HF_TOKEN ? { Authorization: `Bearer ${process.env.HF_TOKEN}` } : {});

const load = () => {
  try {
    return JSON.parse(readFileSync(INDEX, "utf8"));
  } catch {
    return {};
  }
};
const save = (code, info) => {
  const all = load();
  all[code] = info;
  mkdirSync(AI_DIR, { recursive: true });
  writeFileSync(INDEX, JSON.stringify(all, null, 1));
};

export function aiCode(prompt, aspect) {
  let h = 2166136261;
  for (const c of `${aspect}|${String(prompt).trim().toLowerCase()}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return "A" + (h % 1679616).toString(36).toUpperCase().padStart(4, "0");
}

/** "A7K2Q" -> its saved image (or null) */
export function resolveAi(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!AI_RE.test(c)) return null;
  const info = load()[c];
  return info && existsSync(path.join(AI_DIR, info.file)) ? { code: c, ...info } : null;
}

const sizeFor = (aspect) => (aspect === "16:9" ? { w: 1344, h: 768, pw: 1920, ph: 1080 } : { w: 768, h: 1344, pw: 1080, ph: 1920 });

async function flux(prompt, aspect) {
  const { w, h } = sizeFor(aspect);
  const r = await fetch(`${FLUX}/call/infer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...hfAuth() },
    body: JSON.stringify({ data: [prompt, 0, true, w, h, 4] }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.event_id) throw new Error(`FLUX busy (HTTP ${r.status})`);
  const stream = await (await fetch(`${FLUX}/call/infer/${j.event_id}`, { headers: hfAuth(), signal: AbortSignal.timeout(240000) })).text();
  const url = (stream.match(/"url":\s*"([^"]+)"/) || [])[1];
  if (!url) {
    const why = (stream.match(/event: error\s*\ndata: (.*)/) || [])[1];
    throw new Error(`FLUX gave no image${why && why !== "null" ? ` (${why.slice(0, 120)})` : " (guest GPU quota for today used up, or busy - a free HF_TOKEN raises it)"}`);
  }
  const img = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!img.ok) throw new Error(`FLUX image download HTTP ${img.status}`);
  return { buf: Buffer.from(await img.arrayBuffer()), ext: /\.png/i.test(url) ? "png" : "webp", width: w, height: h, source: "FLUX.1-schnell (Hugging Face)" };
}

async function pollinations(prompt, aspect) {
  const { pw, ph } = sizeFor(aspect);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${pw}&height=${ph}&nologo=true&seed=${Math.floor(Math.random() * 1e6)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (r.status === 402 || r.status === 429) {
      // free limit: one image per ~45 s per IP - wait once, then try again
      const msg = await r.text();
      const wait = Number((msg.match(/after (\d+)s/) || [])[1] || 45);
      if (attempt === 0 && wait <= 60) {
        await new Promise((res) => setTimeout(res, (wait + 2) * 1000));
        continue;
      }
      throw new Error("Pollinations free limit reached");
    }
    if (!r.ok || !/image/.test(r.headers.get("content-type") || "")) throw new Error(`Pollinations HTTP ${r.status}`);
    return { buf: Buffer.from(await r.arrayBuffer()), ext: "jpg", width: null, height: null, source: "Pollinations" };
  }
  throw new Error("Pollinations failed");
}

/** Make (or reuse) an AI image. aspect: "9:16" | "16:9". Returns { code, file, source, width, height, prompt }. */
export async function makeAiImage(prompt, aspect = "9:16", log = () => {}) {
  const p = String(prompt || "").trim();
  if (p.length < 8) throw new Error('describe the image in a few words, e.g. "a lone survivor on an empty misty street at dusk, cinematic"');
  const code = aiCode(p, aspect);
  const have = resolveAi(code);
  if (have) return have;
  const errors = [];
  for (const [name, fn] of [
    ["FLUX", flux],
    ["Pollinations", pollinations],
  ]) {
    try {
      log(`AI image: ${name}...`);
      const r = await fn(p, aspect);
      if (r.buf.length < 5000) throw new Error("image too small / empty");
      const file = `${code}.${r.ext}`;
      mkdirSync(AI_DIR, { recursive: true });
      writeFileSync(path.join(AI_DIR, file), r.buf);
      const info = { file, prompt: p, aspect, source: r.source, width: r.width, height: r.height, savedAt: Date.now() };
      save(code, info);
      return { code, ...info };
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  throw new Error(`no AI image (${errors.join("; ")}) - try again in a minute, or use a Pexels video / design screen for this scene`);
}
