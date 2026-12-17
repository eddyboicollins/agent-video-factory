// Human labels for whatever a scene plays. A bare code ("web clip CZEYS") tells the user nothing:
// these helpers turn the pick itself into words - where it came from, which seconds, and what the
// source says there (from a cached transcript when one exists).
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { ENGINE } from "./paths.mjs";
import { loadClips } from "./webvideo.mjs";

const clock = (sec) => {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
};

const short = (text, n) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, Math.max(1, n - 1)).trimEnd()}…` : t;
};

let videoIndex = null;
const videos = () => {
  if (videoIndex) return videoIndex;
  try {
    videoIndex = JSON.parse(readFileSync(path.join(ENGINE, ".tmp", "web-videos.json"), "utf8"));
  } catch {
    videoIndex = {};
  }
  return videoIndex;
};

/** What the source video says between from and to, if its transcript is cached. */
export function saidIn(url, from, to) {
  if (!url) return "";
  const code = Object.entries(videos()).find(([, v]) => v && v.url === url)?.[0];
  if (!code) return "";
  const dir = path.join(ENGINE, ".tmp", "transcripts");
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.startsWith(`${code}.`) && f.endsWith(".json"));
  } catch {
    return "";
  }
  for (const f of files) {
    try {
      const data = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      const said = (data.lines || [])
        .filter((l) => l.end > from && l.start < to)
        .map((l) => l.text)
        .join(" ");
      if (said.trim()) return short(said, 72);
    } catch {
      /* unreadable cache: no words */
    }
  }
  return "";
}

/** "CZEYS" -> 'web clip CZEYS - 0:08-0:15 of "..." (Escavia, Youtube) - voice says: "..."' */
export function clipLabel(code) {
  const key = String(code || "").trim().toUpperCase();
  const c = loadClips()[key];
  if (!c) return `web clip ${key} - UNKNOWN CODE (not in clips.json - cut it again)`;
  const span = `${clock(c.from)}-${clock(c.to)}`;
  const source = [c.uploader, c.site].filter(Boolean).join(", ");
  const said = saidIn(c.url, Number(c.from) || 0, Number(c.to) || 0);
  return [
    `web clip ${key} - ${span} of "${short(c.title || "untitled", 58)}"`,
    source ? ` (${source})` : "",
    said ? ` - voice says: "${said}"` : "",
  ].join("");
}

/** One readable line for any scene: what the viewer actually gets. */
export function describeShot(s = {}) {
  if (s.clip) return clipLabel(s.clip);
  if (s.ai) {
    const code = /^A[0-9A-Z]{4}$/.test(String(s.ai).trim()) ? ` ${String(s.ai).trim()}` : "";
    const prompt = s.prompt || (/^A[0-9A-Z]{4}$/.test(String(s.ai).trim()) ? "" : s.ai);
    return `AI image${code}${prompt ? ` - "${short(prompt, 70)}"` : ""}`;
  }
  if (s.photo || s.photoUrl) {
    const photo = s.photo ? `"${short(s.photo, 80)}"` : "NOT DESCRIBED";
    const code = s.photoUrl ? (/^[A-Za-z0-9]{4,8}$/.test(String(s.photoUrl)) ? ` [${s.photoUrl}]` : " [web link]") : " - NOT PICKED YET";
    return `real photo - ${photo}${code}`;
  }
  if (s.stockId) return `Pexels video ${s.stockId}${s.query ? ` - search "${short(s.query, 60)}"` : ""}`;
  if (s.image) return `picture ${s.image}`;
  if (s.type === "block") return `motion block: ${s.block || "?"}${s.headline ? ` - "${short(s.headline, 50)}"` : ""}`;
  if (s.type === "html") return "custom HTML design";
  if (s.query) return `Pexels video - search "${short(s.query, 60)}" - NOT PICKED YET (video_find_media)`;
  return `design screen (${s.type || "?"})${s.headline ? ` - "${short(s.headline, 50)}"` : ""}`;
}

/** Does this scene need footage that has been picked already? */
export const hasMedia = (s = {}) => Boolean(s.clip || s.stockId || s.photoUrl || s.ai || s.image || s.photo);
