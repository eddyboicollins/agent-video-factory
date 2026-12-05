// Pick + download the best real photo for a scene (used by the pipeline).
// Ranking: matches the words > big enough > fits the frame > free licence.
import path from "node:path";
import { downloadImage, searchImages } from "../../tools/images/images.js";

const STOP = new Set(["the", "and", "for", "with", "from", "into", "that", "this", "photo", "image", "picture", "of", "in", "on", "at", "a", "an"]);

export function rankPhotos(results, query, { width, height }) {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
  const target = width / height;
  return results
    .map((r) => {
      const hay = `${r.title} ${r.description} ${r.page}`.toLowerCase();
      const rel = words.length ? words.filter((w) => hay.includes(w)).length / words.length : 0.5;
      const w = Math.min(r.width || Infinity, r.imageWidth || Infinity) === Infinity ? 0 : Math.min(r.width || Infinity, r.imageWidth || Infinity);
      const res = w ? Math.min(1, w / width) : 0.4;
      const fit = r.aspect ? 1 - Math.min(1, Math.abs(Math.log(r.aspect / target))) : 0.4;
      // maps, diagrams, flags... are rarely what a scene means, unless it asks for one
      const asked = (w) => query.toLowerCase().includes(w);
      const junk = /\b(map|maps|diagram|chart|plan|logo|flag|coat of arms|emblem|insignia|stamp|coin|signature|poster|document|svg)\b/i.exec(`${r.title} ${r.page} ${r.categories || ""}`);
      const penalty = junk && !asked(junk[1].toLowerCase()) ? 2 : 0;
      const small = w && w < 1000 ? 1.2 : 0; // looks soft full-screen
      const score = rel * 3 + res * 2.5 + fit * 1 + (r.free ? 0.6 : 0) - penalty - small;
      return { ...r, score: Number(score.toFixed(3)) };
    })
    .filter((r) => !r.width || r.width >= 640)
    .sort((a, b) => b.score - a.score);
}

/**
 * Find and download a photo. Returns { file, width, height, source, title, license, free, page, image, author }.
 * `avoid` = Set of image URLs already used or rejected.
 */
export async function fetchPhoto(query, { dir, name, width, height, avoid = new Set(), log = () => {} }) {
  const errors = [];
  const results = await searchImages(query, { source: "all", limit: 12, onError: (s, m) => errors.push(`${s}: ${m}`) });
  const ranked = rankPhotos(results, query, { width, height }).filter((r) => !avoid.has(r.image));
  for (const r of ranked.slice(0, 8)) {
    try {
      const d = await downloadImage(r.image, path.join(dir, name));
      if (d.width < 640) continue;
      return { ...r, file: path.basename(d.file), width: d.width, height: d.height };
    } catch (e) {
      log(`  skipped ${r.source} image (${e.message})`);
    }
  }
  throw new Error(`no usable photo for "${query}"${errors.length ? ` (${errors.join("; ")})` : ""}`);
}
