#!/usr/bin/env node
/**
 * pexels-scraper.js — zero-dependency scraper for pexels.com
 *
 * Talks to the same JSON API the pexels.com website itself calls
 * (https://www.pexels.com/<locale>/api/v3/...), so you get the real records:
 * width/height, aspect ratio, fps, duration, every video rendition (360p..4K),
 * photo EXIF, tags, colors, creator, licence and stats. No HTML parsing, no
 * headless browser, no proxy needed.
 *
 * Node >= 18 (uses global fetch / web streams). No npm install.
 *
 * Quick start:
 *   node pexels-scraper.js search -q "ocean waves" --limit 24 --head
 *   node pexels-scraper.js search -q "office" --type photo --aspect 16:9 --csv --out photos.csv
 *   node pexels-scraper.js search -q "city" --type video --min-height 1080 --fps 60 --out city.jsonl
 *   node pexels-scraper.js ids 855986 691668 --details --download ./media
 *   node pexels-scraper.js user @pixabay --type videos --limit 40
 *   node pexels-scraper.js similar 855986 --limit 12
 *   node pexels-scraper.js collection cwgidat --limit 50
 *
 * Run `node pexels-scraper.js --help` for every flag.
 */

import { createWriteStream } from "node:fs";
import { mkdir, access } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SITE = "https://www.pexels.com";
const VERSION = "1.0.0";
const API_LOCALE = "en-us";
const SEARCH_PAGE_SIZE = 24; // the site clamps per_page to 24 for search
const SEARCH_MAX_PAGES = 20; // the site serves at most 20 pages per query
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// The public web client id baked into pexels.com's own JS bundle. Override with
// PEXELS_WEB_KEY if Pexels ever rotates it (symptom: HTTP 401 "Bad API credentials").
const WEB_KEY = process.env.PEXELS_WEB_KEY || "H2jk9uKnhRmL6WPwh89zBezWvr";

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function apiHeaders() {
  return {
    accept: "application/json, text/plain, */*",
    "accept-language": "en-US,en;q=0.9",
    "pexels-client-id": WEB_KEY,
    "secret-key": WEB_KEY,
    "x-client-type": "react",
    referer: `${SITE}/`,
    "user-agent": UA,
  };
}

class HttpError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/**
 * GET <site>/<locale>/api/<path> with retries on 401/403/429/5xx/network.
 * 404 and 422 are thrown immediately (bad filter, missing id) — retrying is useless.
 */
async function apiGet(pathname, params = {}, { locale = API_LOCALE, retries = 4, quiet = false } = {}) {
  const url = new URL(`${SITE}/${locale}/api/${pathname.replace(/^\/+/, "")}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  }

  let attempt = 0;
  for (;;) {
    attempt++;
    try {
      const res = await fetch(url, {
        headers: apiHeaders(),
        redirect: "follow",
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();

      if (res.ok) {
        try {
          return JSON.parse(text);
        } catch {
          throw new HttpError(res.status, `non-JSON response for ${url.pathname}`);
        }
      }

      if (res.status === 404 || res.status === 422 || res.status === 400) {
        let msg = `HTTP ${res.status} for ${url.pathname + url.search}`;
        try {
          const j = JSON.parse(text);
          if (j.error_messages) msg += `: ${[].concat(j.error_messages).join("; ")}`;
        } catch {}
        throw new HttpError(res.status, msg);
      }

      if (attempt > retries) {
        const hint = res.status === 401 ? " (pexels rotated its public web key — set PEXELS_WEB_KEY)" : "";
        throw new HttpError(res.status, `HTTP ${res.status} for ${url.pathname} after ${retries} retries${hint}`);
      }
      const wait = Math.min(8000, 600 * 2 ** (attempt - 1)) + Math.random() * 400;
      if (!quiet) process.stderr.write(`  ! HTTP ${res.status}, retry ${attempt}/${retries} in ${Math.round(wait)}ms\n`);
      await sleep(wait);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (attempt > retries) throw new Error(`request failed: ${err.message}`);
      const wait = Math.min(8000, 600 * 2 ** (attempt - 1)) + Math.random() * 400;
      if (!quiet) process.stderr.write(`  ! ${err.message}, retry ${attempt}/${retries}\n`);
      await sleep(wait);
    }
  }
}

/** Content-Length of a file URL (HEAD, falling back to a 1-byte ranged GET). */
async function probeSize(url) {
  try {
    let res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      headers: { "user-agent": UA, accept: "*/*" },
      signal: AbortSignal.timeout(20_000),
    });
    let len = res.headers.get("content-length");
    if (len) return { bytes: Number(len), contentType: res.headers.get("content-type") };

    res = await fetch(url, {
      headers: { "user-agent": UA, "range": "bytes=0-0", accept: "*/*" },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    const range = res.headers.get("content-range"); // "bytes 0-0/1234567"
    const total = range && range.includes("/") ? Number(range.split("/")[1]) : null;
    try { await res.body?.cancel(); } catch {}
    return { bytes: total, contentType: res.headers.get("content-type") };
  } catch {
    return { bytes: null, contentType: null };
  }
}

/** Attach /details (and optionally /stats) to a page of raw rows, in parallel. */
async function enrichRows(rows, opts) {
  if (!opts.details && !opts.stats) return rows.map((row) => ({ row, details: null, stats: null }));
  const conc = Number(opts.detailsConcurrency ?? 3);
  return mapLimit(rows, conc, async (row) => {
    const id = row?.attributes?.id ?? row?.id;
    const [details, stats] = await Promise.all([
      opts.details
        ? apiGet(`v3/media/${id}/details`, {}, { quiet: true }).catch(() => null)
        : Promise.resolve(null),
      opts.stats
        ? apiGet(`v3/media/${id}/stats`, {}, { quiet: true }).then((p) => p?.data?.attributes ?? null).catch(() => null)
        : Promise.resolve(null),
    ]);
    return { row, details, stats };
  });
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------------------
// Normalisation — turn the API's JSON:API-ish payload into flat records
// ---------------------------------------------------------------------------

const round = (n, d = 3) => (typeof n === "number" && Number.isFinite(n) ? Number(n.toFixed(d)) : n);

function orientationOf(w, h) {
  if (!w || !h) return null;
  const r = w / h;
  if (r > 1.05) return "landscape";
  if (r < 0.95) return "portrait";
  return "square";
}

/** 360p / 540p / 720p / 1080p / 1440p / 4K / 8K — labelled by the short edge,
 *  so a 1080x1920 vertical clip is "1080p" and a 3840x2160 one is "4K". */
function videoQuality(height, width) {
  const edge = Math.min(height || Infinity, width || Infinity);
  const ref = Number.isFinite(edge) ? edge : height;
  if (!ref) return "unknown";
  if (ref >= 4320) return "8K";
  if (ref >= 2160) return "4K";
  if (ref >= 1440) return "1440p";
  if (ref >= 1080) return "1080p";
  if (ref >= 720) return "720p";
  if (ref >= 540) return "540p";
  return `${Math.round(ref)}p`;
}

/** Normalise seo_tags ({name, search_term}) into plain lowercase strings. */
function tagsOf(a) {
  const raw = a?.tags;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((t) => (typeof t === "string" ? t : t?.name ?? t?.search_term ?? null))
    .filter(Boolean);
}

/** Photo rendition label by long edge. */
function photoQuality(w, h) {
  const edge = Math.max(w || 0, h || 0);
  const mp = ((w || 0) * (h || 0)) / 1e6;
  if (edge >= 7680) return "8K";
  if (edge >= 3840) return "4K";
  if (edge >= 2560) return `${round(mp, 1)}MP (1440p)`;
  if (edge >= 1920) return `${round(mp, 1)}MP (1080p)`;
  return `${round(mp, 1)}MP`;
}

function thumbHeight(width, aspect) {
  return Math.round(width / aspect);
}

/** Build the rendition list for a media item (video files, or photo sizes). */
function renditionsOf(item) {
  const a = item.attributes;
  if (item.type === "video") {
    const files = a?.video?.video_files ?? [];
    return files
      .map((f, i) => ({
        kind: "video",
        index: i,
        url: f.link,
        downloadUrl: f.download_link ?? null,
        width: f.width ?? null,
        height: f.height ?? null,
        fps: round(f.fps ?? a.fps ?? null, 2),
        quality: f.quality || videoQuality(f.height, f.width),
        fileType: f.file_type ?? "video/mp4",
        bytes: null,
      }))
      .sort((x, y) => (y.height ?? 0) * (y.fps ?? 1) - (x.height ?? 0) * (x.fps ?? 1));
  }

  const img = a?.image ?? {};
  const w = a?.width ?? null;
  const h = a?.height ?? null;
  const aspect = a?.aspect_ratio || (w && h ? w / h : 1.5);
  const list = [];
  if (img.download_link) {
    list.push({
      kind: "photo",
      index: 0,
      url: img.download_link,
      downloadUrl: img.download_link,
      width: w,
      height: h,
      fps: null,
      quality: "original",
      fileType: "image/jpeg",
      bytes: null,
    });
  }
  for (const [name, width] of [["large", 1440], ["medium", 750], ["small", 130]]) {
    if (img[name]) {
      list.push({
        kind: "photo",
        index: list.length,
        url: img[name],
        downloadUrl: img[name],
        width,
        height: thumbHeight(width, aspect),
        fps: null,
        quality: name,
        fileType: "image/jpeg",
        bytes: null,
      });
    }
  }
  return list;
}

/** Dominant colours as hex strings ("#2f4f4f"). */
function colorsOf(a) {
  const out = (a?.colors ?? [])
    .map((c) => (typeof c === "string" ? c : c?.hex ?? c?.color ?? null))
    .filter(Boolean);
  if (out.length) return out;
  return a?.main_color ? [a.main_color] : [];
}

function creatorOf(a) {
  const u = a?.user;
  if (!u) return null;
  const name = [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.slug || null;
  return {
    id: u.id ?? null,
    name,
    username: u.username ?? u.slug ?? null,
    profileUrl: u.slug ? `${SITE}/@${u.slug}/` : null,
    location: u.location ?? null,
    instagram: u.instagram ?? null,
    twitter: u.twitter ?? null,
    hero: Boolean(u.hero || u.superhero),
  };
}

function normalize(item, { details = null, type = null } = {}) {
  const a = item.attributes ?? {};
  const mediaType = type || item.type || a.type || "photo";
  const width = a.width ?? null;
  const height = a.height ?? null;
  const aspectRatio = round(a.aspect_ratio ?? (width && height ? width / height : null));
  const renditions = renditionsOf({ type: mediaType, attributes: a });
  const video = mediaType === "video";

  // Prefer the largest rendition; caller can cap it with --max-rendition-height.
  const best = renditions.reduce((acc, r) => (!acc || (r.height ?? 0) > (acc.height ?? 0) ? r : acc), null);

  const pageUrl = a.slug
    ? `${SITE}/${video ? "video" : "photo"}/${a.slug}-${a.id}/`
    : `${SITE}/photo/${a.id}/`;

  return {
    id: Number(a.id ?? item.id),
    type: mediaType,
    title: a.title ?? a.slug ?? null,
    slug: a.slug ?? null,
    description: a.description ?? null,
    pageUrl,

    width,
    height,
    aspectRatio,
    orientation: orientationOf(width, height),
    megapixels: width && height ? round((width * height) / 1e6, 2) : null,

    duration: video ? a.duration ?? null : null,
    fps: video ? round(a.fps ?? null, 2) : null,
    quality: video
      ? videoQuality(best?.height ?? height, best?.width ?? width)
      : photoQuality(width, height),

    license: a.license ?? null,
    publishedAt: a.publish_at ?? a.created_at ?? null,

    creator: creatorOf(a),
    tags: tagsOf(a),
    colors: colorsOf(a),
    thumbnail: a?.video?.thumbnail?.large ?? a?.image?.large ?? a?.image?.medium ?? null,

    best: best ? { ...best } : null,
    renditions,

    downloadUrl: a?.video?.download_link ?? a?.image?.download_link ?? null,
    downloadPage: a?.video?.download ?? a?.image?.download ?? null,

    stats: null,
    exif: null,
    bytes: video ? null : details?.attributes?.size ?? null,

    _details: details,
  };
}

function applyDetails(record, details) {
  const d = details?.data?.attributes ?? details?.attributes;
  if (!d) return record;
  if (record.type === "photo") {
    const cam = (d.camera || "").trim();
    const maker = (d.manufacturer || "").trim();
    record.exif = {
      camera:
        cam && maker && !cam.toLowerCase().startsWith(maker.toLowerCase())
          ? `${maker} ${cam}`
          : cam || maker || null,
      lens: d.lens ?? null,
      aperture: d.aperture ?? null,
      focalLength: d.focal_length ?? null,
      iso: d.iso ?? null,
      shutterSpeed: d.shutter_speed ?? null,
      photographedAt: d.photographed_at ?? null,
    };
    if (d.size) {
      record.bytes = d.size;
      if (record.best) record.best.bytes = d.size;
    }
  } else {
    // video_data carries the source fps/duration; keep the media fps unless missing
    record.sourceFps = round(d.fps ?? null, 2);
    if (record.fps == null && d.fps != null) record.fps = round(d.fps, 2);
    if (record.duration == null && d.duration != null) record.duration = d.duration;
  }
  return record;
}

// ---------------------------------------------------------------------------
// Local filters (server-side filters are applied in the query already)
// ---------------------------------------------------------------------------

function parseAspect(spec) {
  if (spec == null) return null;
  const s = String(spec).trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]) / Number(m[2]);
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function makeFilters(opts) {
  const aspect = parseAspect(opts.aspect);
  const aspectTol = opts.aspectTolerance != null ? Number(opts.aspectTolerance) : 0.02; // 2%
  const minAspect = opts.minAspect != null ? parseAspect(opts.minAspect) : null;
  const maxAspect = opts.maxAspect != null ? parseAspect(opts.maxAspect) : null;
  const minWidth = opts.minWidth != null ? Number(opts.minWidth) : null;
  const maxWidth = opts.maxWidth != null ? Number(opts.maxWidth) : null;
  const minHeight = opts.minHeight != null ? Number(opts.minHeight) : null;
  const maxHeight = opts.maxHeight != null ? Number(opts.maxHeight) : null;
  const minDuration = opts.minDuration != null ? Number(opts.minDuration) : null;
  const maxDuration = opts.maxDuration != null ? Number(opts.maxDuration) : null;
  const minFps = opts.minFps != null ? Number(opts.minFps) : null;
  const maxFps = opts.maxFps != null ? Number(opts.maxFps) : null;
  const minMp = opts.minMegapixels != null ? Number(opts.minMegapixels) : null;
  const minRenditionHeight = opts.minRenditionHeight != null ? Number(opts.minRenditionHeight) : null;
  const maxRenditionHeight = opts.maxRenditionHeight != null ? Number(opts.maxRenditionHeight) : null;
  const minBytes = opts.minBytes != null ? Number(opts.minBytes) : null;
  const maxBytes = opts.maxBytes != null ? Number(opts.maxBytes) : null;
  const requireFps = opts.requireFps != null ? Number(opts.requireFps) : null;

  return function keep(r) {
    if (aspect != null && r.aspectRatio && Math.abs(r.aspectRatio / aspect - 1) > aspectTol) return false;
    if (minAspect != null && !(r.aspectRatio >= minAspect)) return false;
    if (maxAspect != null && !(r.aspectRatio <= maxAspect)) return false;
    if (minWidth != null && !(r.width >= minWidth)) return false;
    if (maxWidth != null && !(r.width <= maxWidth)) return false;
    if (minHeight != null && !(r.height >= minHeight)) return false;
    if (maxHeight != null && !(r.height <= maxHeight)) return false;
    if (r.type === "video") {
      if (minDuration != null && !(r.duration >= minDuration)) return false;
      if (maxDuration != null && !(r.duration <= maxDuration)) return false;
      if (minFps != null && !(r.fps >= minFps)) return false;
      if (maxFps != null && !(r.fps <= maxFps)) return false;
      if (requireFps != null && r.renditions.every((v) => Math.abs((v.fps ?? 0) - requireFps) > 0.51)) return false;
      if (minRenditionHeight != null && !r.renditions.some((v) => (v.height ?? 0) >= minRenditionHeight)) return false;
    } else if (minRenditionHeight != null) {
      if (!(Math.max(r.width ?? 0, r.height ?? 0) >= minRenditionHeight)) return false;
    }
    if (minMp != null && !(r.megapixels >= minMp)) return false;
    if (maxRenditionHeight != null && !r.renditions.some((v) => (v.height ?? 0) <= maxRenditionHeight)) return false;
    if (minBytes != null && !(r.bytes >= minBytes)) return false;
    if (maxBytes != null && !(r.bytes <= maxBytes)) return false;
    return true;
  };
}

/** Narrow `best` to the largest rendition <= --max-rendition-height. Must run
 *  before --head probes so the probed file is the one actually chosen. */
function capBestRendition(record, opts) {
  if (opts.maxRenditionHeight == null || !record.best) return record;
  const cap = Number(opts.maxRenditionHeight);
  const fit = record.renditions.filter((v) => (v.height ?? 0) <= cap);
  if (fit.length) {
    record.best = fit.reduce((acc, v) => ((v.height ?? 0) > (acc.height ?? 0) ? v : acc), fit[0]);
  }
  return record;
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

function searchParams(opts, extra = {}) {
  return {
    query: opts.query,
    per_page: SEARCH_PAGE_SIZE,
    seo_tags: "true",
    orientation: opts.orientation,
    size: opts.size,
    people_count: opts.people,
    people_age: opts.peopleAge,
    date_from: opts.date,
    min_width: opts.minWidth,
    max_width: opts.maxWidth,
    min_height: opts.minHeight,
    max_height: opts.maxHeight,
    min_duration: opts.minDuration,
    max_duration: opts.maxDuration,
    frame_rate: opts.fps,
    resolution_name: opts.resolution,
    user_id: opts.userId,
    ...extra,
  };
}

const VIDEO_RESOLUTIONS = { "1080p": "1080p", "4k": "4K", "8k": "8K", "2160p": "4K", "4320p": "8K" };
const VIDEO_FPS = { "24": "24", "25": "25", "30": "30", "50": "50", "60": "60_plus", "60+": "60_plus" };
const ORIENTATIONS = ["landscape", "portrait", "square"];
const SIZES = ["small", "medium", "large"];
const DATES = ["last_24_hours", "last_week", "last_month", "last_year"];

function normalizeEnumFilters(opts) {
  if (opts.orientation && !ORIENTATIONS.includes(opts.orientation)) {
    throw new Error(`--orientation must be one of ${ORIENTATIONS.join(", ")}`);
  }
  if (opts.size && !SIZES.includes(opts.size)) {
    throw new Error(`--size must be one of ${SIZES.join(", ")}`);
  }
  if (opts.date && !DATES.includes(opts.date)) {
    throw new Error(`--date must be one of ${DATES.join(", ")}`);
  }
  if (opts.resolution) {
    const v = VIDEO_RESOLUTIONS[String(opts.resolution).toLowerCase()];
    if (!v) throw new Error("--resolution must be one of 1080p, 4K, 8K");
    opts.resolution = v;
  }
  if (opts.fps) {
    const v = VIDEO_FPS[String(opts.fps).toLowerCase()];
    if (!v) throw new Error("--fps must be one of 24, 25, 30, 50, 60");
    opts.fps = v;
  }
  return opts;
}

/** Async iterator over a paginated pexels list endpoint. */
async function* paginate(fetchPage, { startPage = 1, maxPages = SEARCH_MAX_PAGES, limit = Infinity, delay = 400 } = {}) {
  let page = startPage;
  let yielded = 0;
  let seen = 0;
  for (let i = 0; i < maxPages; i++) {
    const payload = await fetchPage(page);
    const rows = payload?.data ?? [];
    if (!rows.length) return;
    yield { page, rows, pagination: payload.pagination ?? null, meta: payload.meta ?? null };
    yielded += rows.length;
    seen++;
    if (yielded >= limit) return;
    const totalPages = payload?.pagination?.total_pages;
    if (totalPages && page >= totalPages) return;
    page++;
    if (i + 1 < maxPages) await sleep(delay + Math.random() * 250);
  }
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const CSV_COLUMNS = [
  "id", "type", "title", "pageUrl", "creator", "creatorId", "width", "height",
  "aspectRatio", "orientation", "megapixels", "duration", "fps", "quality",
  "license", "publishedAt", "bestQuality", "bestWidth", "bestHeight", "bestFps",
  "bestBytes", "bestFileType", "bestUrl", "downloadUrl", "thumbnail", "tags",
  "views", "downloads", "likes",
];

function flatten(record) {
  const b = record.best ?? {};
  return {
    id: record.id,
    type: record.type,
    title: record.title,
    pageUrl: record.pageUrl,
    creator: record.creator?.name ?? null,
    creatorId: record.creator?.id ?? null,
    width: record.width,
    height: record.height,
    aspectRatio: record.aspectRatio,
    orientation: record.orientation,
    megapixels: record.megapixels,
    duration: record.duration,
    fps: record.fps,
    quality: record.quality,
    license: record.license,
    publishedAt: record.publishedAt,
    bestQuality: b.quality ?? null,
    bestWidth: b.width ?? null,
    bestHeight: b.height ?? null,
    bestFps: b.fps ?? null,
    bestBytes: record.bytes ?? b.bytes ?? null,
    bestFileType: b.fileType ?? null,
    bestUrl: b.url ?? null,
    downloadUrl: record.downloadUrl,
    thumbnail: record.thumbnail,
    tags: (record.tags ?? []).join("; "),
    views: record.stats?.views ?? null,
    downloads: record.stats?.downloads ?? null,
    likes: record.stats?.likes ?? null,
  };
}

function csvCell(v) {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const publicRecord = (r) => {
  const { _details, ...rest } = r;
  return rest;
};

class Output {
  constructor(opts) {
    this.mode = opts.format; // jsonl | json | csv
    this.outPath = opts.out;
    this.downloadDir = opts.download;
    this.stream = null;
    this.records = [];
    this.count = 0;
  }

  async open() {
    const header =
      this.mode === "csv" ? CSV_COLUMNS.join(",") + "\n" : this.mode === "json" ? "[\n" : "";
    if (this.outPath) {
      await mkdir(path.dirname(path.resolve(this.outPath)), { recursive: true });
      this.stream = createWriteStream(this.outPath, { encoding: "utf8" });
      if (header) this.stream.write(header);
    } else if (header) {
      process.stdout.write(header);
    }
    if (this.downloadDir) await mkdir(this.downloadDir, { recursive: true });
  }

  async write(record, opts) {
    const rec = publicRecord(record);
    this.count++;

    let line;
    if (this.mode === "csv") {
      const flat = flatten(rec);
      line = CSV_COLUMNS.map((c) => csvCell(flat[c])).join(",") + "\n";
    } else if (this.mode === "json") {
      line = (this.count > 1 ? ",\n" : "") + JSON.stringify(rec, null, 2);
    } else {
      line = (opts.pretty ? JSON.stringify(rec, null, 2) : JSON.stringify(rec)) + "\n";
    }

    if (this.stream) this.stream.write(line);
    else process.stdout.write(line);
  }

  async close() {
    if (this.stream) {
      if (this.mode === "json") this.stream.write("\n]\n");
      await new Promise((res, rej) => this.stream.end((err) => (err ? rej(err) : res())));
    } else if (this.mode === "json") {
      process.stdout.write("\n]\n");
    }
  }
}

// ---------------------------------------------------------------------------
// Downloader
// ---------------------------------------------------------------------------

function extFor(rendition) {
  const u = (rendition.url || "").split("?")[0];
  const m = u.match(/\.([a-z0-9]{2,5})$/i);
  if (m) return m[1].toLowerCase();
  if (rendition.kind === "video") return "mp4";
  return "jpg";
}

function fileNameFor(record, rendition) {
  const slug = (record.slug || "media").replace(/[^a-z0-9._-]+/gi, "-").slice(0, 60);
  return `pexels-${record.type}-${record.id}-${slug}.${extFor(rendition)}`;
}

async function download(record, rendition, dir, opts) {
  if (!rendition?.url) return null;
  const file = path.join(dir, fileNameFor(record, rendition));
  if (!opts.overwrite) {
    try {
      await access(file);
      return { file, skipped: true };
    } catch {}
  }
  const res = await fetch(rendition.url, {
    headers: { "user-agent": UA, accept: "*/*", referer: `${SITE}/` },
    redirect: "follow",
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status} ${rendition.url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  return { file, skipped: false };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `
pexels-scraper — scrape pexels.com photos & videos straight from its own JSON API

USAGE
  node pexels-scraper.js <command> [options]

COMMANDS
  search <query>        Search photos and/or videos            -q/--query
  ids <id...>           Fetch specific media by id or page URL
  user <handle|id>      Every upload by a creator
  similar <id>          "Similar" media for a photo/video
  collection <id|slug>  Media inside a curated collection
  trending              Trending search terms (discovery helper)
  version               Print the version

COMMON OPTIONS
  --type photo|video|all      Media type for search/trending (default: video)
  --limit N                   Stop after N records (default: 24 for search)
  --max-pages N               Page cap (search is capped at 20 by Pexels)
  --page N                    First page to fetch (default 1)
  --out FILE                  Write to FILE (extension picks format: .jsonl/.json/.csv)
  --format jsonl|json|csv     Output format when --out has no known extension
  --pretty                    Indent JSONL records
  --delay MS                  Base delay between pages (default 400)
  --locale xx-xx              Localise titles/tags (e.g. de-de)

SERVER-SIDE FILTERS (applied by pexels.com)
  --orientation landscape|portrait|square
  --size small|medium|large          (photos: 4/12/24 MP · videos: SD/HD/4K)
  --date last_24_hours|last_week|last_month|last_year
  --people 0|1|2|3                   People count in the shot
  --min-width N  --max-width N       Pixels
  --min-height N --max-height N      Pixels
  --min-duration N --max-duration N  Seconds (videos)
  --fps 24|25|30|50|60               60 means "60+"
  --resolution 1080p|4K|8K           Videos
  --userId N                         Only this creator

LOCAL FILTERS (applied after download, exact)
  --aspect 16:9              Match an aspect ratio exactly
  --aspect-tolerance 0.02    Relative tolerance for --aspect (default 2%)
  --min-aspect N --max-aspect N
  --min-megapixels N                  Photos
  --min-fps N --max-fps N             Exact fps maths (e.g. 59.94 passes --min-fps 59)
  --require-fps N                     At least one rendition must be N fps (+-0.51)
  --min-rendition-height N            Must offer a rendition >= N px tall
  --max-rendition-height N            Pick the best rendition <= N px tall
  --min-bytes N --max-bytes N         File size filter (needs --head or --details)

ENRICHMENT
  --head                     Ask the CDN for each file's real byte size + mime
  --details                  Fetch /details per item (photo EXIF + file size, video fps)
  --stats                    Fetch views / downloads / likes per item
  --details-concurrency N    Parallel detail/stats calls (default 3)
  --download DIR             Download the chosen rendition into DIR
  --overwrite                Re-download files that already exist

EXAMPLES
  node pexels-scraper.js search -q "ocean waves" --limit 24 --head --out ocean.jsonl
  node pexels-scraper.js search -q "office" --type photo --aspect 16:9 --out office.csv
  node pexels-scraper.js search -q "skyline" --type video --resolution 4K --fps 60 --limit 10
  node pexels-scraper.js ids 855986 691668 --details --head --download ./media
  node pexels-scraper.js user @pixabay --type videos --limit 40 --out pixabay.jsonl
  node pexels-scraper.js similar 855986 --limit 12
`;

function camel(s) {
  return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function parseArgs(argv) {
  const out = { _: [] };
  const bools = new Set(["head", "details", "stats", "overwrite", "pretty", "help", "raw"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") { out.help = true; continue; }
    if (!a.startsWith("--") && !(a.startsWith("-") && a.length === 2 && a[1] !== "-")) {
      out._.push(a);
      continue;
    }
    let key, val;
    const body = a.replace(/^--?/, "");
    const eq = body.indexOf("=");
    if (eq !== -1) {
      key = body.slice(0, eq);
      val = body.slice(eq + 1);
    } else {
      key = body;
      const next = argv[i + 1];
      if (bools.has(key) || next === undefined || next.startsWith("-")) val = true;
      else { val = next; i++; }
    }
    const k = key.length === 1 ? { q: "query", o: "out", n: "limit" }[key] || key : camel(key);
    if (k in out) out[k] = [].concat(out[k], val);
    else out[k] = val;
  }
  return out;
}

function resolveFormat(opts) {
  if (opts.format) return String(opts.format).toLowerCase();
  if (opts.out) {
    const ext = path.extname(String(opts.out)).toLowerCase();
    if (ext === ".csv") return "csv";
    if (ext === ".json") return "json";
  }
  return "jsonl";
}

const num = (v) => (v === true || v === undefined || v === null ? undefined : Number(v));

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const command = opts._[0];

  if (!command || opts.help || command === "help") {
    process.stdout.write(HELP);
    return;
  }

  if (command === "version" || opts.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  normalizeEnumFilters(opts);
  const keep = makeFilters(opts);
  const limit = opts.limit != null ? Number(opts.limit) : command === "ids" ? Infinity : 24;
  const maxPages = opts.maxPages != null ? Number(opts.maxPages) : SEARCH_MAX_PAGES;
  const delay = opts.delay != null ? Number(opts.delay) : 400;
  const locale = opts.locale ? String(opts.locale).toLowerCase() : API_LOCALE;
  const type = String(opts.type || "video").toLowerCase();

  // `trending` is a one-shot dump, not a record stream — handle it before the
  // output stream is opened so it cannot be truncated by Output.open().
  if (command === "trending") {
    const payload = await apiGet("v3/search/trending", {
      type: opts.trendingType || "popular",
      limit: 50,
      media_type: type === "all" ? null : type === "video" ? "video" : "photo",
      geo_code: opts.country,
    });
    const text = JSON.stringify(payload.data ?? payload, null, 2) + "\n";
    if (opts.out) {
      const { writeFile } = await import("node:fs/promises");
      await mkdir(path.dirname(path.resolve(opts.out)), { recursive: true });
      await writeFile(opts.out, text);
      process.stderr.write(`  written ${opts.out}\n`);
    } else {
      process.stdout.write(text);
    }
    return;
  }

  const out = new Output({ ...opts, format: resolveFormat(opts) });
  await out.open();

  let written = 0;
  let scanned = 0;
  const started = Date.now();

  const emit = async (item, extra) => {
    scanned++;
    let record = normalize(item, extra);
    if (extra?.details) applyDetails(record, extra.details);
    if (extra?.stats) {
      record.stats = {
        views: extra.stats.views ?? null,
        downloads: extra.stats.downloads ?? null,
        likes: extra.stats.likes ?? null,
      };
    }
    // Byte-size probes must happen before filtering so --min-bytes/--max-bytes work.
    capBestRendition(record, opts);
    if (opts.head && record.best && !record.best.bytes) {
      const { bytes, contentType } = await probeSize(record.best.url);
      record.best.bytes = bytes;
      if (bytes && !record.bytes) record.bytes = bytes;
      if (contentType) record.best.fileType = contentType.split(";")[0];
    }
    if (!keep(record)) return;
    if (opts.download && record.best) {
      try {
        const r = await download(record, record.best, opts.download, opts);
        record.file = r?.file ?? null;
        record.fileSkipped = r?.skipped ?? false;
      } catch (err) {
        process.stderr.write(`  ! download ${record.id}: ${err.message}\n`);
        record.file = null;
      }
    }
    await out.write(record, opts);
    written++;
    process.stderr.write(
      `\r  ${written} kept / ${scanned} scanned${Number.isFinite(limit) ? ` (limit ${limit})` : ""}   `
    );
  };

  if (command === "search") {
    const query = opts.query || opts._.slice(1).join(" ");
    if (!query) throw new Error("search needs a query: --query \"ocean\" or `search ocean`");
    opts.query = query;

    const types = type === "all" ? ["photo", "video"] : [type];
    for (const t of types) {
      if (written >= limit) break;
      const fetchPage = (page) => {
        const params = searchParams(opts, { page });
        if (t !== "video") {
          // these filters only exist on the videos endpoint
          delete params.frame_rate;
          delete params.resolution_name;
          delete params.min_duration;
          delete params.max_duration;
        }
        return apiGet(`v3/search/${t === "video" ? "videos" : "photos"}`, params);
      };
      for await (const { page, rows, pagination } of paginate(fetchPage, {
        startPage: Number(opts.page ?? 1),
        maxPages,
        limit: limit - written,
        delay,
      })) {
        process.stderr.write(`\r  ${t} page ${page}${pagination?.total_results ? `/${pagination.total_results} results` : ""}      \n`);
        const enriched = await enrichRows(rows, opts);
        for (const { row, details, stats } of enriched) {
          if (written >= limit) break;
          await emit(row, { type: t, details, stats });
        }
        if (written >= limit) break;
      }
    }
  } else if (command === "ids") {
    const refs = opts._.slice(1);
    if (!refs.length) throw new Error("ids needs at least one media id or pexels.com URL");
    const ids = refs.map((r) => {
      const m = String(r).match(/(?:^|\/|-)(\d{1,12})(?=\/|$|\.|$)/);
      if (!m) throw new Error(`not a media id or pexels URL: ${r}`);
      return m[1];
    });
    const conc = opts.detailsConcurrency != null ? Number(opts.detailsConcurrency) : 3;
    const items = await mapLimit(ids, conc, async (id) => {
      const medium = await apiGet(`v3/media/${id}`, { seo_tags: "true" }, { locale });
      const [details, stats] = await Promise.all([
        opts.details || opts.head
          ? apiGet(`v3/media/${id}/details`).catch(() => null)
          : Promise.resolve(null),
        opts.stats
          ? apiGet(`v3/media/${id}/stats`).then((p) => p?.data?.attributes ?? null).catch(() => null)
          : Promise.resolve(null),
      ]);
      return { medium, details, stats };
    });
    for (const { medium, details, stats } of items) {
      if (written >= limit) break;
      await emit(medium.data, { details, stats });
    }
  } else if (command === "user") {
    const ref = opts._[1] || opts.user;
    if (!ref) throw new Error("user needs a handle (e.g. @pixabay), slug or numeric id");
    const who = String(ref).replace(/^@/, "").replace(/\/+$/, "");
    const sort = String(opts.sort || "recent");
    const mediaType = type === "all" ? null : type === "photo" ? "photos" : "videos";
    const fetchPage = (page) =>
      apiGet(`v3/users/${encodeURIComponent(who)}/media/${sort}`, {
        page, per_page: SEARCH_PAGE_SIZE, seo_tags: "true", type: mediaType,
      }, { locale });
    for await (const { page, rows } of paginate(fetchPage, { startPage: Number(opts.page ?? 1), maxPages: opts.maxPages != null ? maxPages : 400, limit: limit - written, delay })) {
      process.stderr.write(`\r  page ${page}      \n`);
      const enriched = await enrichRows(rows, opts);
      for (const { row, details, stats } of enriched) {
        if (written >= limit) break;
        await emit(row, { type: row.type, details, stats });
      }
      if (written >= limit) break;
    }
  } else if (command === "similar") {
    const ref = opts._[1];
    if (!ref) throw new Error("similar needs a media id");
    const id = String(ref).match(/(\d{1,12})/)?.[1] ?? String(ref);
    const fetchPage = (page) =>
      apiGet(`v3/media/${id}/similar`, { page, per_page: SEARCH_PAGE_SIZE, seo_tags: "true" }, { locale });
    for await (const { page, rows } of paginate(fetchPage, { startPage: Number(opts.page ?? 1), maxPages: 40, limit: limit - written, delay })) {
      process.stderr.write(`\r  page ${page}      \n`);
      const enriched = await enrichRows(rows, opts);
      for (const { row, details, stats } of enriched) {
        if (written >= limit) break;
        await emit(row, { type: row.type, details, stats });
      }
      if (written >= limit) break;
    }
  } else if (command === "collection") {
    const ref = opts._[1] || opts.collection;
    if (!ref) throw new Error("collection needs an id or slug (e.g. cwgidat)");
    const id = String(ref).replace(/\/+$/, "").split("/").pop();
    const fetchPage = (page) =>
      apiGet(`v3/collections/${encodeURIComponent(id)}/media`, { page, per_page: 80, seo_tags: "true" }, { locale });
    for await (const { page, rows } of paginate(fetchPage, { startPage: Number(opts.page ?? 1), maxPages: 100, limit: limit - written, delay })) {
      process.stderr.write(`\r  page ${page}      \n`);
      const enriched = await enrichRows(rows, opts);
      for (const { row, details, stats } of enriched) {
        if (written >= limit) break;
        await emit(row, { type: row.type, details, stats });
      }
      if (written >= limit) break;
    }
  } else {
    throw new Error(`unknown command "${command}" — try --help`);
  }

  await out.close();
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  process.stderr.write(
    `\n  done: ${written} records from ${scanned} scanned in ${secs}s` +
      (opts.out ? ` -> ${opts.out}` : "") +
      (opts.download ? ` (files in ${opts.download})` : "") +
      "\n"
  );
}

main().catch((err) => {
  process.stderr.write(`\n  error: ${err.message}\n`);
  process.exitCode = 1;
});
