// Spec loading + validation, shared by `npm run check` and `npm run make`.
//
// Philosophy for cheap / small models:
//   - harmless mistakes are auto-fixed and reported as "fixed: ..."
//   - real mistakes stop the run with ONE line per problem that says exactly
//     which scene, what is wrong, and what to write instead.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ENGINE, SPECS, WORKSPACE } from "./paths.mjs";
import { resolvePhoto } from "./picks.mjs";
import { resolveClip } from "./webvideo.mjs";
import { AI_RE, resolveAi } from "./aiimage.mjs";

export const STOCK_TYPES = ["stock", "photo"]; // footage: Pexels video or a real photo
export const CSS_TYPES = ["text", "metric", "panel", "split", "end", "html", "block"];
export const TYPES = [...STOCK_TYPES, ...CSS_TYPES];
export const BLOCKS = ["browser", "phone", "features", "pricing", "toast", "search", "chart", "testimonial", "kinetic", "list", "timeline", "stats"];
/** What each block needs (checked) - a cheap model only fills these. */
const BLOCK_NEEDS = {
  browser: ["media"],
  phone: ["media"],
  features: ["items"],
  pricing: ["plans"],
  toast: ["items"],
  search: ["text"],
  chart: ["bars"],
  testimonial: ["quote", "author"],
  kinetic: ["words|headline"],
  list: ["items"],
  timeline: ["items"],
  stats: ["items"],
};
export const BRANDS = path.join(WORKSPACE, "brands");

// ---- language of the sentences vs the snipsound voice
const LANG_NAME = { en: "English", fr: "French", es: "Spanish", it: "Italian", pt: "Portuguese", de: "German", nl: "Dutch", hi: "Hindi", ja: "Japanese", zh: "Chinese", ar: "Arabic", ru: "Russian", uk: "Ukrainian", el: "Greek" };
/** A good snipsound voice per language (all from its catalog). */
const VOICE_FOR = { en: "af_heart", fr: "ff_siwis", es: "ef_dora", it: "if_sara", pt: "pf_dora", de: "de_DE-mls-medium", nl: "nl_BE-rdh-medium", hi: "hf_alpha", ja: "jf_alpha", zh: "zf_xiaobei", uk: "uk_UA-ukrainian_tts-medium", el: "el_GR-rapunzelina-medium" };
const KOKORO_LANG = { a: "en", b: "en", e: "es", f: "fr", h: "hi", i: "it", j: "ja", p: "pt", z: "zh" };
/** "ff_siwis" -> fr, "fr_FR-mls-medium-s2" -> fr, "af_heart"/"ph_silas" -> en */
function voiceLang(id) {
  const v = String(id || "");
  const piper = v.match(/^([a-z]{2})_[A-Z]{2}-/);
  if (piper) return piper[1];
  if (/^ph_/.test(v)) return "en";
  const k = v.match(/^([a-z])[fm]_/);
  return k ? KOKORO_LANG[k[1]] || null : null;
}
const STOP = {
  en: /\b(the|and|is|are|of|to|in|that|this|with|for|you|it|was|on)\b/g,
  fr: /\b(le|la|les|des|est|une|et|pour|dans|avec|ce|qui|que|du|sur|pas|au|aux|sont|il|elle)\b/g,
  es: /\b(el|los|las|es|una|y|para|con|que|del|por|en|son|como|pero|muy)\b/g,
  it: /\b(il|gli|che|una|per|con|della|del|sono|non|questo|anche|nel|alla)\b/g,
  pt: /\b(os|as|uma|para|com|que|não|do|da|são|em|mas|isso|muito)\b/g,
  de: /\b(der|die|das|und|ist|nicht|ein|eine|mit|für|auf|den|dem|sich|auch)\b/g,
  nl: /\b(de|het|een|en|is|niet|van|met|voor|op|dat|zijn|ook)\b/g,
};
/** Rough language of a text: script first, then common words. null = can't tell (short / mixed). */
function guessLang(text) {
  const t = String(text || "");
  const letters = t.replace(/[\s\d\p{P}\p{S}]/gu, "").length || 1;
  const share = (re) => (t.match(re) || []).length / letters;
  if (share(/[؀-ۿ]/g) > 0.3) return "ar";
  if (share(/[぀-ヿ]/g) > 0.1) return "ja";
  if (share(/[一-鿿]/g) > 0.3) return "zh";
  if (share(/[ऀ-ॿ]/g) > 0.3) return "hi";
  if (share(/[Ͱ-Ͽ]/g) > 0.3) return "el";
  if (share(/[Ѐ-ӿ]/g) > 0.3) return /[іїєґ]/i.test(t) ? "uk" : "ru";
  const lower = t.toLowerCase();
  const scores = Object.entries(STOP).map(([k, re]) => [k, (lower.match(re) || []).length]).sort((a, b) => b[1] - a[1]);
  const words = lower.split(/\s+/).filter(Boolean).length;
  const [best, n] = scores[0];
  return words >= 8 && n >= 3 && n > scores[1][1] * 1.5 ? best : null;
}

/** Split an .html file into { html, css } (all <style> blocks become css). */
function readHtmlFile(file) {
  const raw = readFileSync(file, "utf8");
  const css = [...raw.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  const html = raw
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<\/?(html|head|body)[^>]*>/gi, "")
    .replace(/<!doctype[^>]*>/gi, "")
    .trim();
  return { html, css };
}

/** Problems a blind model can fix from text alone. */
function lintHtml(html, css) {
  const out = [];
  if (/<script/i.test(html)) out.push(`no <script> tags - put animation code in "timeline" (GSAP) or use CSS @keyframes`);
  const open = (css.match(/\{/g) || []).length;
  const close = (css.match(/\}/g) || []).length;
  if (open !== close) out.push(`css has ${open} "{" but ${close} "}" - a brace is missing`);
  if (/(^|[^-])(transition)\s*:/i.test(css)) out.push(`css "transition" never plays in a video - use @keyframes animations instead`);
  if (/https?:\/\//i.test(html.replace(/https:\/\/fonts\.(googleapis|gstatic)\.com[^"')\s]*/g, ""))) {
    out.push(`html links to the internet - use {{asset:...}}, {{media}} or {{logo}} for images instead`);
  }
  if (html.length + css.length > 60000) out.push(`html+css is too long (${html.length + css.length} chars) - keep a scene under 60k`);
  return out;
}

/** Load brands/<name>.json made by `npm run brand`. */
export function loadBrand(name) {
  const file = path.join(BRANDS, `${String(name).toLowerCase()}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
/** At most this many Pexels shots in a row before a CSS design screen must appear. */
export const MAX_STOCK_RUN = 4;
/** Above this many words a single line runs long (~9 s); split it. */
export const MAX_WORDS = 28;

export const STYLES = ["grid", "rings", "stripes", "dots", "blocks", "orbit", "ghost", "spotlight", "waves", "frame", "slash"];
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
/** Video identity: the agent designs it per video (npm run new picks a starting point). */
export const DESIGN = {
  fonts: ["Inter", "Space Grotesk", "Bebas Neue", "Anton", "Archivo Black", "Oswald", "Sora", "Manrope", "Syne", "Unbounded", "Outfit", "Rubik", "Barlow Condensed", "Playfair Display", "DM Serif Display", "Fraunces", "Libre Baskerville", "Cormorant Garamond", "IBM Plex Sans", "JetBrains Mono", "Montserrat", "Poppins", "Raleway", "Lexend", "Instrument Serif"],
  captions: ["box", "bold", "karaoke", "pill", "minimal", "outline"],
  grade: ["none", "warm", "cool", "mono", "punchy", "faded", "film", "noir"],
  texture: ["none", "grain", "vignette", "scanlines"],
  transition: ["cut", "fade", "zoom", "slide", "blur"],
};
const hashOf = (str, salt) => [...(str + salt)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
export function pickDesignFor(slug) {
  const pick = (k) => DESIGN[k][hashOf(slug, k) % DESIGN[k].length];
  return { font: pick("fonts"), captions: pick("captions"), grade: pick("grade"), texture: pick("texture"), transition: pick("transition") };
}
function resolveDesign(d, slug, fixes) {
  const auto = pickDesignFor(slug);
  if (d === undefined) return auto;
  if (!d || typeof d !== "object") {
    fixes.push(`"design" must be an object like { "font": "Bebas Neue", "captions": "bold" } - using ${JSON.stringify(auto)}`);
    return auto;
  }
  const out = { ...auto };
  if (typeof d.font === "string" && d.font.trim()) {
    const known = DESIGN.fonts.find((f) => f.toLowerCase() === d.font.trim().toLowerCase());
    out.font = known || d.font.trim();
    if (!known) fixes.push(`design font "${d.font}" is not in the tested list - it must be a Google Fonts name (falls back to Inter if it can't load)`);
  }
  for (const k of ["captions", "grade", "texture", "transition"]) {
    if (d[k] === undefined) continue;
    const v = String(d[k]).toLowerCase().trim();
    if (DESIGN[k].includes(v)) out[k] = v;
    else fixes.push(`design ${k} "${d[k]}" is unknown - using "${out[k]}" (choose: ${DESIGN[k].join(", ")})`);
  }
  return out;
}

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

  // brand kit (npm run brand): its accent is used unless the spec sets its own colour
  let brand = null;
  if (raw.brand !== undefined) {
    const b = loadBrand(raw.brand);
    if (!b) errors.push(`brand "${raw.brand}" not found - run: npm run brand -- https://their-site.com --name ${raw.brand}`);
    else {
      brand = {
        name: b.name,
        ...(b.font ? { font: b.font } : {}),
        ...(b.assets?.logo ? { logo: b.assets.logo } : {}),
        vars: b.cssVars || {},
        assets: b.assets || {},
      };
      if (!accent && !lookKey && isHex(b.colors?.accent)) accent = b.colors.accent.toUpperCase();
    }
  }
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
    design: resolveDesign(raw.design, slug, fixes),
    // the named thing the video is about (game, person, product, place): photo searches include it, check wants it shown
    ...(typeof raw.subject === "string" && raw.subject.trim() ? { subject: raw.subject.trim() } : {}),
    ...(brand ? { brand } : {}),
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
    for (const k of ["say", "caption", "query", "kicker", "headline", "sub", "panelTitle", "badge", "value", "label", "cta", "align", "captionPos", "style", "motion", "photo", "html", "css", "timeline", "file", "block", "url", "text", "unit", "quote", "author", "role", "image", "photoUrl", "clip", "ai"]) {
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

    if (s.stockId !== undefined) {
      const n2 = Number(String(s.stockId).replace(/[^0-9]/g, ""));
      if (!n2) {
        errors.push(`${where}: "stockId" must be a Pexels video id number from npm run pexels (e.g. 855986)`);
        delete s.stockId;
      } else s.stockId = n2;
    }
    if (s.photoUrl) {
      // a short code from npm run images / video_search_photos ("PW4ZN") -> its real URL
      const resolved = resolvePhoto(s.photoUrl);
      if (!resolved) errors.push(`${where}: photo code "${s.photoUrl}" is unknown - search again (npm run images -- "words") and use one of the codes it prints`);
      else if (!/^https?:[/][/]/i.test(resolved)) errors.push(`${where}: "photoUrl" must be a code like "PW4ZN" from npm run images (or an https:// image url)`);
      else s.photoUrl = resolved;
    }

    if (s.clip) {
      // a clip cut from a web video (npm run cut / video_cut_clip): "C7K2Q"
      const c = resolveClip(s.clip);
      if (!c) errors.push(`${where}: clip "${s.clip}" is unknown - cut it first (npm run cut -- <video code> --from .. --to ..) and use the CLIP code it prints`);
      else {
        s.clip = c.code;
        if (type === "photo") errors.push(`${where}: "clip" works on "stock" scenes (or html/block as the video behind them) - change "type" to "stock"`);
      }
    }

    if (s.ai) {
      // an AI image: a CODE from npm run ai-image ("A7K2Q"), or a prompt that assets/make turn into an image
      if (AI_RE.test(s.ai.toUpperCase()) && !resolveAi(s.ai)) errors.push(`${where}: AI image "${s.ai}" is unknown - make it with npm run ai-image -- "prompt", or write the prompt itself in "ai"`);
      else if (AI_RE.test(s.ai.toUpperCase())) s.ai = s.ai.toUpperCase();
      else if (s.ai.length < 8) errors.push(`${where}: "ai" needs a real image description (8+ characters), e.g. "a lone survivor on an empty misty street at dusk, cinematic"`);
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
      if (!s.photo && !s.photoUrl && !s.ai) errors.push(`${where}: missing "photo" (what the real photo shows, e.g. "Omaha beach landing 1944")`);
    } else if (type === "stock") {
      if (!s.query && !s.stockId && !s.photoUrl && !s.clip && !s.ai) errors.push(`${where}: missing "query" (2-4 words describing the Pexels video, e.g. "dog running beach")`);
    } else if (type === "html" || type === "block") {
      // optional media: "query" (Pexels video), "photo" (real photo) or "image" (a file in my-video/public)
      if (s.image) {
        const rel = s.image.replace(/^\/+/, "").replace(/^\{\{\s*asset:|\}\}$/g, "").trim();
        if (!existsSync(path.join(ENGINE, "public", rel))) errors.push(`${where}: image "${s.image}" not found in my-video/public (brand files look like "brand/<name>/desktop.png")`);
        else s.image = rel;
      }
    } else if (s.query || s.stockId || s.photo || s.photoUrl || s.clip || s.ai) {
      delete s.clip;
      delete s.ai;
      delete s.photo;
      delete s.photoUrl;
      fixes.push(`${where}: removed "query" - ${type} is a CSS design screen (no video behind it)`);
      delete s.query;
      delete s.stockId;
    }

    if (type === "html") {
      if (s.file) {
        const f = [path.resolve(WORKSPACE, s.file), path.join(SPECS, s.file)].find((p) => existsSync(p));
        if (!f) errors.push(`${where}: file "${s.file}" not found (put it next to the spec, e.g. "specs/scenes/${id}.html")`);
        else {
          const parts = readHtmlFile(f);
          s.html = [s.html, parts.html].filter(Boolean).join("\n");
          s.css = [s.css, parts.css].filter(Boolean).join("\n");
        }
        delete s.file;
      }
      if (!s.html) errors.push(`${where}: missing "html" (your markup) or "file": "specs/scenes/${id}.html"`);
      else for (const p of lintHtml(s.html, s.css || "")) errors.push(`${where}: ${p}`);
    }

    if (type === "block") {
      if (!BLOCKS.includes(s.block)) errors.push(`${where}: "block" must be one of: ${BLOCKS.join(", ")}`);
      else {
        for (const need of BLOCK_NEEDS[s.block]) {
          if (need === "media") {
            if (!s.image && !s.photo && !s.query && !s.stockId && !s.photoUrl && !s.clip && !s.ai) errors.push(`${where}: block "${s.block}" needs "image" (brand screenshot), "photo" or "query" (Pexels video) to show inside it`);
          } else if (need.includes("|")) {
            if (!need.split("|").some((k) => (Array.isArray(s[k]) ? s[k].length : s[k]))) errors.push(`${where}: block "${s.block}" needs "${need.split("|").join('" or "')}"`);
          } else if (Array.isArray(s[need]) ? !s[need].length : !s[need]) {
            const shape = {
              items: '[{ "title": "...", "text": "..." }]',
              plans: '[{ "name": "Pro", "price": "$12", "period": "mo", "features": ["..."], "highlight": true }]',
              bars: '[{ "label": "2024", "value": 120 }]',
            }[need];
            errors.push(`${where}: block "${s.block}" needs "${need}"${shape ? `: ${shape}` : ""}`);
          }
        }
        if (Array.isArray(s.bars)) s.bars = s.bars.filter((b) => b && typeof b === "object").map((b) => ({ label: String(b.label ?? ""), value: Number(String(b.value).replace(/[^0-9.-]/g, "")) || 0, ...(b.highlight ? { highlight: true } : {}) }));
        if (Array.isArray(s.items)) s.items = s.items.filter((x) => x && typeof x === "object").map((x) => ({ title: String(x.title ?? ""), ...(x.text ? { text: String(x.text) } : {}) }));
        if (Array.isArray(s.words)) s.words = s.words.map(String);
        if (Array.isArray(s.results)) s.results = s.results.map(String);
      }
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
  // A run of 5-6 is only a note; 7+ is an error naming the exact scene to change.
  const runs = [];
  let start = -1;
  spec.scenes.forEach((s, i) => {
    if (STOCK_TYPES.includes(s.type)) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  });
  if (start >= 0) runs.push([start, spec.scenes.length - 1]);
  for (const [a, b] of runs) {
    const len = b - a + 1;
    if (len <= MAX_STOCK_RUN) continue;
    const mid = spec.scenes[a + Math.floor(len / 2)];
    const ids = spec.scenes.slice(a, b + 1).map((s) => s.id).join(", ");
    const msg = `rhythm: ${len} footage scenes in a row (${ids}) - change "${mid.id}" to "type": "text" and give it a "headline" (3-7 words), keep its "say"`;
    fixes.push(`${msg} (optional - your call)`);
  }
  // ---- the voice must speak the language of the sentences (an English voice can't read French: TTS fails on every line)
  {
    const said = spec.scenes.map((s) => s.say || "").join(" ");
    const want = guessLang(said);
    const have = voiceLang(spec.voice);
    if (want && have && want !== have) {
      const pick = VOICE_FOR[want];
      errors.push(
        pick
          ? `voice: the sentences are in ${LANG_NAME[want]} but the voice "${spec.voice}" speaks ${LANG_NAME[have] || have} - set "voice": "${pick}" at the top of the spec (video_update_video {"voice": "${pick}"})`
          : `voice: the sentences are in ${LANG_NAME[want] || want}, and the voice has no ${LANG_NAME[want] || want} - write the sentences in a language it has (English, French, Spanish, Italian, Portuguese, German, Dutch, Hindi, Japanese, Chinese...)`,
      );
    }
  }

  // ---- length: the voice sets the length, so the scene count must match the target ("seconds" from npm run new)
  const target = Number(raw.seconds);
  const words = spec.scenes.reduce((n, s) => n + (s.say ? s.say.trim().split(/\s+/).length : 0), 0);
  const est = words / 2.6 + spec.scenes.length * 0.4;
  spec.estimatedSeconds = Math.round(est);
  const unwritten = errors.some((e) => e.includes("template text"));
  if (target > 0 && est < target * 0.8 && !unwritten) {
    const per = spec.scenes.length ? est / spec.scenes.length : 4.5;
    const add = Math.ceil((target - est) / Math.max(3, per));
    errors.push(`length: about ${Math.round(est)}s of voice but the target is ${target}s - add about ${add} more scenes (keep the rhythm: footage scenes broken up by design screens), or write longer sentences`);
  }
  if (target > 0 && est > target * 1.25) {
    const per = spec.scenes.length ? est / spec.scenes.length : 4.5;
    fixes.push(`length: about ${Math.round(est)}s of voice, target ${target}s - longer than asked. To match it, delete about ${Math.floor((est - target) / Math.max(3, per))} footage scenes (whole scene objects; keep the end scene last)`);
  }
  if (!(target > 0)) fixes.push(`no "seconds" target in the spec - length not checked (npm run new adds it)`);

  // The mix is the director's choice: all photos, all clips, all design screens, no Pexels at all - all fine.
  const footage = spec.scenes.filter((s) => STOCK_TYPES.includes(s.type)).length;

  // ---- news / recent / real-world claims need researched facts (web search), never invented ones
  const about = `${raw.title || ""} ${slug}`.replace(/-/g, " ");
  const newsy = /\b(news|leak|leaked|leaks|latest|rumou?rs?|updates?|announced?|released?|launch|launched|today|this week|record|sales|prices?|stock|hearing|lawsuit|ceo|ceos|20[2-3]\d)\b/i.exec(about);
  const facts = typeof raw.facts === "string" ? raw.facts.trim() : Array.isArray(raw.facts) ? raw.facts.join(" ").trim() : "";
  if (newsy && (facts.length < 40 || /^(none|n\/?a|not needed|timeless|no)\b/i.test(facts))) {
    errors.push(
      `facts: this video is about real, recent things ("${newsy[0]}") but has no researched facts. Use your web search tool first, then save what you found (dates, numbers, names, and where from) as "facts" in the spec (video_update_video {"facts": "..."}), and write the sentences from those facts only`,
    );
  }
  if (facts) spec.facts = facts;

  // ---- a video about a specific thing (game, person, product, place) must SHOW it: real photos, not only stand-ins
  if (spec.subject && footage >= 4) {
    const isReal = (s) => s.type === "photo" || Boolean(s.photoUrl) || Boolean(s.clip); // a web clip shows the real thing too
    const real = spec.scenes.filter((s) => STOCK_TYPES.includes(s.type) && isReal(s)).length;
    const want = Math.ceil(footage * 0.3);
    if (real < want) {
      const stand = spec.scenes.filter((s) => s.type === "stock" && !s.photoUrl && !s.clip);
      const need = want - real;
      // spread the suggestions over the whole video
      const pick = Array.from({ length: Math.min(need, stand.length) }, (_, k) => stand[Math.floor(((k + 0.5) * stand.length) / need)]).filter(Boolean);
      errors.push(
        `subject: this video is about "${spec.subject}" but only ${real} of ${footage} footage scenes show it (need at least ${want}). ` +
          `Change these to real photos: ${pick.map((s) => s.id).join(", ")} - for each: "type": "photo", "photo": "${spec.subject} <what the sentence talks about>" ` +
          `(find exact images with npm run images -- "${spec.subject} ..." and set "photoUrl"), or real footage of it: npm run webvideos -- "${spec.subject} ..." then npm run cut, and set "clip"`,
      );
    }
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
