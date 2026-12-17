// Pictures for the user's eyes, not just paths.
// An image inside the tool result is the only thing a chat can render (a phone user cannot open
// file:///), so every sheet/thumbnail/still a script prints is attached as real image content.
// Big pictures are re-encoded smaller first: a result that is too heavy is silently dropped by the
// client, and then the user sees nothing at all - which is worse than a smaller picture.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ENGINE, ffmpegPath } from "./paths.mjs";
import { run } from "./run.mjs";

const SEND_DIR = path.join(ENGINE, ".tmp", "send");
const IMG_RE = /\.(png|jpe?g|webp)$/i;
const ONE_MAX = 380_000; // raw bytes for one picture
const ALL_MAX = 2_600_000; // raw bytes in one tool result (base64 adds ~35%)
const WIDTH = 1600;

const mime = (f) => (/\.png$/i.test(f) ? "image/png" : /\.webp$/i.test(f) ? "image/webp" : "image/jpeg");

/** Every picture a script printed: "SHEET 1: file:///...", "FOOTAGE 2 (...): file:///...", "THUMB: file:///...". */
export function picturePaths(text) {
  const seen = new Set();
  const out = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!/^(SHEET|THUMB|FOOTAGE|PICTURE)\b/i.test(line)) continue;
    const m = line.match(/file:\/\/\/(.+?)\s*$/);
    if (!m) continue;
    const f = m[1].replace(/\\/g, "/");
    if (seen.has(f) || !existsSync(f) || !IMG_RE.test(f)) continue;
    seen.add(f);
    out.push(f);
  }
  return out;
}

/** A smaller copy of one picture (cached by path + size); null if ffmpeg could not do it. */
async function shrink(file, width = WIDTH) {
  try {
    const st = statSync(file);
    mkdirSync(SEND_DIR, { recursive: true });
    const name = `${path.basename(file, path.extname(file))}-${st.size}-${Math.round(st.mtimeMs / 1000)}.jpg`;
    const out = path.join(SEND_DIR, name);
    if (existsSync(out) && statSync(out).size > 2000) return out;
    const r = await run(ffmpegPath(), ["-v", "error", "-y", "-i", file, "-vf", `scale='min(${width},iw)':-2`, "-q:v", "5", out], { capture: true, allowFail: true });
    if (r.code !== 0 || !existsSync(out) || statSync(out).size < 2000) return null;
    return out;
  } catch {
    return null;
  }
}

/**
 * Files -> MCP image content. Returns { blocks, shown, total, skipped }.
 * Too many/too heavy: the extras are listed as skipped so the agent can still open them by path.
 */
export async function imageBlocks(files, { max = 6, width = WIDTH } = {}) {
  const list = [...new Set((files || []).filter((f) => f && existsSync(f) && IMG_RE.test(f)))];
  const blocks = [];
  const skipped = [];
  let total = 0;
  for (const f of list) {
    if (blocks.length >= max || total >= ALL_MAX) {
      skipped.push(f);
      continue;
    }
    try {
      let use = f;
      let size = statSync(f).size;
      if (size > ONE_MAX || total + size > ALL_MAX) {
        const small = await shrink(f, width);
        if (small) {
          use = small;
          size = statSync(small).size;
        }
      }
      if (total + size > ALL_MAX) {
        skipped.push(f);
        continue;
      }
      blocks.push({ type: "image", data: readFileSync(use).toString("base64"), mimeType: mime(use) });
      total += size;
    } catch {
      skipped.push(f);
    }
  }
  return { blocks, shown: blocks.length, total: list.length, skipped };
}

/**
 * Text -> text + every picture it printed, with a line the model cannot miss.
 * A plain string comes back when there is no picture (callers can return either).
 */
export async function withPictures(text, opts = {}) {
  const paths = picturePaths(text);
  if (!paths.length) return text;
  const { blocks, shown, total, skipped } = await imageBlocks(paths, opts);
  if (!blocks.length) return `${text}\n\nPICTURES: ${total} found but none could be attached - open them with browser.tabs.open({ path }) and give the user the paths.`;
  const lines = [
    text,
    "",
    `PICTURES: ${shown} of ${total} are attached to this result and are already in the chat - the user can scroll, tap and zoom them. Keep them in your reply (phone users cannot open a file:/// link) and open each one with browser.tabs.open({ path }) for the app panel.`,
    skipped.length ? `NOT attached (too many/too big): ${skipped.map((f) => path.basename(f)).join(", ")} - open those with browser.tabs.open and say where they are.` : "",
    `A reply that only says "I opened the sheet" shows the user nothing.`,
  ].filter(Boolean);
  return [{ type: "text", text: lines.join("\n") }, ...blocks];
}
