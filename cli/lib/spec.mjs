// Spec loading + validation, shared by `npm run check` and `npm run make`.
//
// Philosophy for cheap / small models:
//   - harmless mistakes are auto-fixed and reported as "fixed: ..."
//   - real mistakes stop the run with ONE line per problem that says exactly
//     which scene, what is wrong, and what to write instead.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { SPECS, WORKSPACE } from "./paths.mjs";

export const STOCK_TYPES = ["stock", "photo"]; // footage: Pexels video or a real photo
export const CSS_TYPES = ["text", "metric", "panel", "split", "end"];
export const TYPES = [...STOCK_TYPES, ...CSS_TYPES];
/** At most this many Pexels shots in a row before a CSS design screen must appear. */
export const MAX_STOCK_RUN = 4;
/** Above this many words a single line runs long (~9 s); split it. */
export const MAX_WORDS = 28;

export const STYLES = ["grid", "rings", "stripes", "dots", "blocks", "orbit", "ghost"];
export const MOTIONS = ["rise", "slide", "type", "pop"];

/** Colour looks. Pick one with "look"; npm run new picks one from the topic. */
export const LOOKS = {
  midnight: { bg: "#0B0D12", surface: "#151922", accent: "#3FA7D6" },
  ember: { bg: "#140C0A", surface: "#221512", accent: "#FF6B3D" },
  forest: { bg: "#0A120E", surface: "#122019", accent: "#3DDC97" },
  royal: { bg: "#0E0B1A", surface: "#1A1530", accent: "#8B7CFF" },
  sunset: { bg: "#160B12", surface: "#25131E", accent: "#FF4F8B" },
  gold: { bg: "#11100A", surface: "#1E1C12", accent: "#F2C14E" },
  ocean: { bg: "#07121A", surface: "#0E2130", accent: "#2EC4D6" },
  mono: { bg: "#0C0C0C", surface: "#1A1A1A", accent: "#F4F4F4" },
  crimson: { accent: "#E5484D" },
  rust: { accent: "#D9772B" },
  teal: { accent: "#12A594" },
  olive: { accent: "#A3B14A" },
  sand: { accent: "#D9B98C" },
  slate: { accent: "#8DA4C4" },
  mint: { accent: "#7BE0B0" },
  plum: { accent: "#C06BD0" },
};

// ---- colour maths: one accent -> a calm palette (unslop: tinted neutrals, one accent, no neon)
const hexToHsl = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: sat, l };
};
const hslToHex = ({ h, s, l }) => {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return "#" + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
};
/** Tame an accent (no neon, readable on dark) and build tinted neutrals around its hue. */
export function paletteFromAccent(hex) {
  const c = hexToHsl(hex);
  const notes = [];
  const tamed = { ...c };
  if (c.s > 0.85 && c.l > 0.4 && c.l < 0.65) {
    tamed.s = 0.75;
    notes.push("too neon - toned down");
  }
  if (c.l < 0.45) {
    tamed.l = 0.55;
    notes.push("too dark to read on a dark background - lightened");
  }
  const h = c.h;
  const tint = c.s < 0.08 ? 0 : 0.22; // grey accents get grey neutrals
  return {
    notes,
    theme: {
      accent: hslToHex(tamed),
      bg: hslToHex({ h, s: tint, l: 0.055 }),
      surface: hslToHex({ h, s: tint * 0.9, l: 0.105 }),
      fg: hslToHex({ h, s: tint * 0.3, l: 0.95 }),
      muted: hslToHex({ h, s: tint * 0.5, l: 0.66 }),
      hairline: "rgba(255,255,255,0.10)",
    },
  };
}

export const DEFAULT_THEME = {
  bg: "#0B0D12",
  fg: "#F4F6F8",
  muted: "#98A2B3",
  accent: "#3FA7D6",
  surface: "#151922",
  hairline: "rgba(255,255,255,0.10)",
};

const PLACEHOLDER = /\bWRITE\b|\bTODO\b|\bTBD\b|lorem ipsum/;

/** Find a spec file from what the user typed: a path, a slug, or a file name. */
export function resolveSpecPath(arg) {
  if (!arg) return null;
  const tries = [
    path.resolve(process.cwd(), arg),
    path.resolve(WORKSPACE, arg),
    path.join(SPECS, arg),
    path.join(SPECS, `${arg}.json`),
  ];
  return tries.find((p) => existsSync(p) && p.toLowerCase().endsWith(".json")) || null;
}

const sentenceCount = (text, lang) => {
  const seg = new Intl.Segmenter(lang || "en", { granularity: "sentence" });
  return [...seg.segment(text)].filter((s) => s.segment.trim()).length;
};

const isHex = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

/**
 * Validate + normalise a raw spec object.
 * Returns { spec, errors: string[], fixes: string[] }. `spec` is usable only when errors is empty.
 */
export function validateSpec(raw, { file = "spec" } = {}) {
  const errors = [];
  const fixes = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { spec: null, errors: [`${file} must be a JSON object like examples/_template.json`], fixes };
  }

  // ---- canvas
  let width = Number(raw.width) || 0;
  let height = Number(raw.height) || 0;
  const aspect = typeof raw.aspect === "string" ? raw.aspect.replace(/\s/g, "") : "";
  if (aspect === "16:9") [width, height] = [1920, 1080];
  else if (aspect === "9:16") [width, height] = [1080, 1920];
  else if (aspect) errors.push(`"aspect" must be "9:16" or "16:9" (got "${raw.aspect}")`);
  if (!width || !height) [width, height] = [1080, 1920];
  if (width % 2 || height % 2) errors.push(`width/height must be even numbers - use "aspect": "9:16" or "16:9"`);

  const slugRaw = typeof raw.slug === "string" && raw.slug.trim() ? raw.slug : path.basename(file, ".json");
  const slug = slugRaw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug !== slugRaw) fixes.push(`slug "${slugRaw}" -> "${slug}"`);

  // colour: "accent" (any hex) wins, else "look", else a look picked from the slug,
  // so a video is never stuck on the same default blue.
  const looks = Object.keys(LOOKS);
  let lookKey = raw.look !== undefined ? String(raw.look).toLowerCase().trim() : "";
  if (lookKey && !LOOKS[lookKey]) {
    fixes.push(`look "${raw.look}" is unknown - picking one (looks: ${looks.join(", ")})`);
    lookKey = "";
  }
  let accent = isHex(raw.accent) ? raw.accent.toUpperCase() : null;
  if (raw.accent !== undefined && !accent) fixes.push(`accent "${raw.accent}" is not a 6-digit hex like "#D9772B" - ignored`);
  if (accent === "#3FA7D6" && !lookKey) accent = null; // old template default, not a real choice
  if (!accent && !lookKey) lookKey = looks[[...slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % looks.length];
  const base = accent || LOOKS[lookKey].accent;
  const pal = paletteFromAccent(base);
  if (accent && pal.notes.length) fixes.push(`accent ${accent} ${pal.notes.join(", ")} -> ${pal.theme.accent}`);
  const preset = lookKey && LOOKS[lookKey].bg && !accent ? LOOKS[lookKey] : {};
  const theme = { ...DEFAULT_THEME, ...pal.theme, ...preset, ...(accent ? { accent: pal.theme.accent } : {}) };
  if (raw.theme && typeof raw.theme === "object") {
    for (const [k, v] of Object.entries(raw.theme)) if (k in DEFAULT_THEME && typeof v === "string") theme[k] = v;
  }

  const spec = {
    slug,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : slug,
    width,
    height,
    fps: Number(raw.fps) === 25 || Number(raw.fps) === 60 ? Number(raw.fps) : 30,
    lang: typeof raw.lang === "string" ? raw.lang : "en",
    voice: typeof raw.voice === "string" && raw.voice.trim() ? raw.voice.trim() : "af_heart",
    speed: Number.isFinite(Number(raw.speed)) && Number(raw.speed) > 0 ? Number(raw.speed) : 1,
    theme,
    scenes: [],
  };

  if (!Array.isArray(raw.scenes) || !raw.scenes.length) {
    errors.push(`"scenes" must be a non-empty array - copy the shape from examples/_template.json`);
    return { spec, errors, fixes };
  }

  // ---- scenes
  const seen = new Set();
  raw.scenes.forEach((input, i) => {
    const n = i + 1;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      errors.push(`scene #${n}: must be an object like { "type": "stock", "say": "...", "query": "..." }`);
      return;
    }
    const s = { ...input };
    let type = typeof s.type === "string" ? s.type.trim().toLowerCase() : "";
    if (type === "image" || type === "picture" || type === "archive") {
      fixes.push(`scene #${n}: type "${s.type}" -> "photo"`);
      type = "photo";
    }
    if (type === "video" || type === "broll" || type === "b-roll" || type === "pexels") {
      fixes.push(`scene #${n}: type "${s.type}" -> "stock"`);
      type = "stock";
    }
    if (!type) {
      type = s.query ? "stock" : "text";
      fixes.push(`scene #${n}: no type - using "${type}"`);
    }
    if (!TYPES.includes(type)) {
      errors.push(`scene #${n}: type "${s.type}" is unknown. Use one of: ${TYPES.join(", ")}`);
      type = "text";
    }
    s.type = type;

    let id = typeof s.id === "string" && s.id.trim() ? s.id.trim() : `${String(n).padStart(2, "0")}-${type}`;
    id = id.replace(/[^A-Za-z0-9_-]+/g, "-");
    if (seen.has(id)) {
      const fresh = `${id}-${n}`;
      fixes.push(`scene #${n}: duplicate id "${id}" -> "${fresh}"`);
      id = fresh;
    }
    seen.add(id);
    s.id = id;
    const where = `scene #${n} (${id}, ${type})`;

    // text fields: numbers -> strings, objects dropped
    for (const k of ["say", "caption", "query", "kicker", "headline", "sub", "panelTitle", "badge", "value", "label", "cta", "align", "captionPos", "style", "motion", "photo"]) {
      if (s[k] === undefined || s[k] === null) continue;
      if (typeof s[k] === "number") s[k] = String(s[k]);
      if (typeof s[k] !== "string") {
        fixes.push(`${where}: "${k}" must be text - removed`);
        delete s[k];
      } else {
        s[k] = s[k].trim();
        if (!s[k]) delete s[k];
      }
    }
    for (const k of ["logo", "src", "voFile", "media", "music"]) {
      if (s[k] !== undefined) {
        fixes.push(`${where}: "${k}" is not supported - removed`);
        delete s[k];
      }
    }

    // narration: every scene speaks, one sentence
    if (!s.say) errors.push(`${where}: missing "say" (the one spoken sentence for this scene)`);
    else {
      const count = sentenceCount(s.say, spec.lang);
      if (count > 1) errors.push(`${where}: "say" has ${count} sentences - split it into ${count} scenes (one sentence each)`);
      const words = s.say.split(/\s+/).filter(Boolean).length;
      if (words > MAX_WORDS) errors.push(`${where}: "say" has ${words} words - keep it under ${MAX_WORDS}, or split into two scenes`);
    }

    // per-type content
    if (type === "photo") {
      if (!s.photo && s.query) {
        s.photo = s.query;
        delete s.query;
      }
      if (!s.photo) errors.push(`${where}: missing "photo" (what the real photo shows, e.g. "Omaha beach landing 1944")`);
    } else if (type === "stock") {
      if (!s.query && !s.stockId) errors.push(`${where}: missing "query" (2-4 words describing the Pexels video, e.g. "dog running beach")`);
    } else if (s.query || s.stockId || s.photo) {
      delete s.photo;
      fixes.push(`${where}: removed "query" - ${type} is a CSS design screen (no video behind it)`);
      delete s.query;
      delete s.stockId;
    }
    if (type === "text" && !s.headline) errors.push(`${where}: missing "headline" (3-7 words shown big on screen)`);
    if (type === "metric" && !s.value) errors.push(`${where}: missing "value" (the big number, e.g. "73%" or "1,200")`);
    if (type === "metric" && !s.label) errors.push(`${where}: missing "label" (what the number means, a few words)`);
    if (type === "panel") {
      if (!Array.isArray(s.rows) || !s.rows.length) errors.push(`${where}: missing "rows": [{ "label": "...", "value": "..." }, ...] (2-4 rows)`);
      else s.rows = s.rows.filter((r) => r && typeof r === "object").map((r) => ({ label: String(r.label ?? ""), value: String(r.value ?? ""), ...(r.accent ? { accent: true } : {}) }));
      if (!s.panelTitle) fixes.push(`${where}: no "panelTitle" - panel renders without a title`);
    }
    if (type === "split") {
      for (const side of ["left", "right"]) {
        const c = s[side];
        if (!c || typeof c !== "object" || !c.title || !Array.isArray(c.items) || !c.items.length) {
          errors.push(`${where}: "${side}" must be { "title": "...", "items": ["...", "..."] }`);
        } else {
          s[side] = { title: String(c.title), items: c.items.map(String), ...(c.tone === "bad" || c.tone === "good" ? { tone: c.tone } : {}) };
        }
      }
    }
    if (type === "end" && !s.headline) fixes.push(`${where}: no "headline" - the end card shows the title`);
    if (s.align && s.align !== "left" && s.align !== "center") {
      fixes.push(`${where}: align "${s.align}" -> "center"`);
      s.align = "center";
    }
    if (s.style && (STOCK_TYPES.includes(type) || !STYLES.includes(s.style))) {
      if (!STOCK_TYPES.includes(type)) fixes.push(`${where}: style "${s.style}" is unknown - auto (styles: ${STYLES.join(", ")})`);
      delete s.style;
    }
    if (s.motion && !MOTIONS.includes(s.motion)) {
      fixes.push(`${where}: motion "${s.motion}" is unknown - auto (motions: ${MOTIONS.join(", ")})`);
      delete s.motion;
    }
    if (s.captionPos && !["upper", "center", "lower"].includes(s.captionPos)) {
      fixes.push(`${where}: captionPos "${s.captionPos}" -> "lower"`);
      delete s.captionPos;
    }

    // leftover template text
    for (const [k, v] of Object.entries(s)) {
      const text = typeof v === "string" ? v : Array.isArray(v) || (v && typeof v === "object") ? JSON.stringify(v) : "";
      if (PLACEHOLDER.test(text)) errors.push(`${where}: "${k}" still has template text (${text.slice(0, 50)}) - write the real content`);
    }

    spec.scenes.push(s);
  });

  // ---- rhythm: Pexels shots must be broken up by CSS design screens
  let run = 0;
  let runStart = 0;
  spec.scenes.forEach((s, i) => {
    if (STOCK_TYPES.includes(s.type)) {
      if (run === 0) runStart = i;
      run++;
      if (run === MAX_STOCK_RUN + 1) {
        errors.push(
          `rhythm: scenes #${runStart + 1}-#${i + 1} are ${run} footage shots (stock/photo) in a row - change one of them (e.g. #${i}) to "text" or "metric" so a CSS design screen breaks it up (max ${MAX_STOCK_RUN} in a row)`,
        );
      }
    } else run = 0;
  });
  const footage = spec.scenes.filter((s) => STOCK_TYPES.includes(s.type)).length;
  const videos = spec.scenes.filter((s) => s.type === "stock").length;
  if (spec.scenes.length >= 3 && footage === 0) errors.push(`no "stock" scenes - Pexels video is required: make most scenes "stock" with a "query"`);
  if (spec.scenes.length >= 6 && videos === 0) errors.push(`no "stock" (Pexels video) scenes - use "photo" only for specific real things; most footage should be "stock"`);
  if (spec.scenes.length >= 4 && footage === spec.scenes.length) {
    errors.push(`every scene is footage - add at least one "text" or "metric" CSS design screen to change the rhythm`);
  }

  return { spec, errors, fixes };
}

/** Load a spec file from disk. Returns { path, raw, spec, errors, fixes }. */
export function loadSpec(arg) {
  const file = resolveSpecPath(arg);
  if (!file) {
    return { path: null, spec: null, fixes: [], errors: [`spec not found: "${arg}". Create one with: npm run new -- "your topic"`] };
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
  } catch (e) {
    return { path: file, spec: null, fixes: [], errors: [`${path.basename(file)} is not valid JSON: ${e.message}. Check commas and quotes.`] };
  }
  return { path: file, raw, ...validateSpec(raw, { file: path.basename(file) }) };
}

export function printReport({ path: file, errors, fixes }, { okLine } = {}) {
  const name = file ? path.relative(WORKSPACE, file) : "spec";
  for (const f of fixes) console.log(`fixed: ${f}`);
  if (errors.length) {
    console.log(`\nSPEC ERRORS in ${name} (${errors.length}) - edit the file, then run the same command again:`);
    errors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
    return false;
  }
  if (okLine) console.log(okLine);
  return true;
}
