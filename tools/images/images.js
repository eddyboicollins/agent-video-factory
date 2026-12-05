#!/usr/bin/env node
/**
 * images.js — find real photos of specific things, no API keys, no browser.
 *
 *   node images.js search -q "Omaha beach landing 1944"           # text table
 *   node images.js search -q "..." --json --limit 10              # JSON lines
 *   node images.js search -q "..." --source free                  # licensed-free only
 *   node images.js download <imageUrl> -o out.jpg                 # validated download
 *
 * Sources (plain HTTP, zero dependencies, Node >= 18):
 *   commons    Wikimedia Commons  - history, places, people; licence + description
 *   openverse  Openverse          - Flickr/museums, Creative Commons; licence
 *   archive    Internet Archive   - old photos, scans; licence when given
 *   ddg        DuckDuckGo Images  - the whole web (like Google Images); size + page
 *   bing       Bing Images        - whole-web fallback
 * --source: all (default) | free (commons, openverse, archive) | web (ddg, bing) | one name
 *
 * Each result: source, title, description, width, height, format, license, free,
 * author, page, image, thumb. Watermarked stock sites (Getty, Alamy, Shutterstock...)
 * are dropped. Web results usually have NO free licence: check `page` before publishing.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const UA_BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const UA_BOT = "agent-video-factory/2.0 (open-source video tool; images.js)";
const WATERMARKED = /(alamy|gettyimages|shutterstock|istockphoto|dreamstime|123rf|depositphotos|adobestock|stock\.adobe|bigstockphoto|agefotostock|vectorstock|pond5|canstockphoto|fotolia|superstock|mediastorehouse|pinimg|lookaside|fbsbx)\./i;
const FREE_SOURCES = ["commons", "openverse", "archive"];
const WEB_SOURCES = ["ddg", "bing"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (s) =>
  String(s ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

async function get(url, { bot = false, headers = {}, timeout = 20000, retries = 1 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, {
        // Wikimedia asks scripts to identify themselves and throttles browser-looking ones
        headers: { "user-agent": bot || /(^|\.)(wikimedia|wikipedia)\.org$/.test(new URL(url).hostname) ? UA_BOT : UA_BROWSER, "accept-language": "en-US,en;q=0.8", ...headers },
        signal: AbortSignal.timeout(timeout),
        redirect: "follow",
      });
      if ((r.status === 429 || r.status >= 500) && attempt < retries) {
        await sleep(Math.min(8000, (Number(r.headers.get("retry-after")) || 0) * 1000 || 2000 * (attempt + 1)));
        continue;
      }
      return r;
    } catch (e) {
      if (attempt >= retries) throw e;
      await sleep(1000);
    }
  }
}

// ------------------------------------------------------------------ sources
async function commons(q, limit) {
  const u =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6" +
    `&gsrsearch=${encodeURIComponent(q)}&gsrlimit=${Math.min(limit, 40)}` +
    "&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1920";
  const j = await (await get(u, { bot: true })).json();
  return Object.values(j.query?.pages || {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => {
      const ii = p.imageinfo?.[0] || {};
      const md = ii.extmetadata || {};
      const lic = strip(md.LicenseShortName?.value);
      return {
        source: "commons",
        title: p.title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, ""),
        description: strip(md.ImageDescription?.value).slice(0, 300),
        categories: strip(md.Categories?.value).split("|").join(", ").slice(0, 300),
        width: ii.width,
        height: ii.height,
        format: (ii.mime || "").split("/")[1] || "",
        license: lic || "see page",
        free: /public domain|cc0|cc[- ]by|pd/i.test(lic),
        author: strip(md.Artist?.value).slice(0, 80),
        date: strip(md.DateTimeOriginal?.value).slice(0, 40),
        page: ii.descriptionurl,
        // a JPG/PNG render at <=1920 wide, works for TIFF/SVG originals too
        image: ii.thumburl || ii.url,
        imageWidth: ii.thumbwidth || ii.width,
        imageHeight: ii.thumbheight || ii.height,
        thumb: (ii.thumburl || ii.url || "").replace(/\/\d+px-/, "/320px-"),
      };
    })
    .filter((r) => /jpeg|png|webp|tiff|gif/.test(r.format));
}

async function openverse(q, limit) {
  const u = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${Math.min(limit, 20)}`;
  const j = await (await get(u, { bot: true })).json();
  return (j.results || []).map((r) => ({
    source: "openverse",
    title: strip(r.title),
    description: strip((r.tags || []).map((t) => t.name).slice(0, 8).join(", ")),
    width: r.width,
    height: r.height,
    format: r.filetype || "",
    license: `${String(r.license || "").toUpperCase()} ${r.license_version || ""}`.trim(),
    free: !/nc|nd/i.test(r.license || ""),
    author: strip(r.creator).slice(0, 80),
    date: "",
    page: r.foreign_landing_url,
    image: r.url,
    thumb: r.thumbnail,
  }));
}

async function archive(q, limit) {
  const n = Math.min(limit, 8);
  const u = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(`(${q}) AND mediatype:image`)}&fl[]=identifier&fl[]=title&fl[]=description&fl[]=licenseurl&rows=${n}&output=json`;
  const docs = (await (await get(u)).json()).response?.docs || [];
  const out = [];
  for (const d of docs) {
    try {
      const md = await (await get(`https://archive.org/metadata/${d.identifier}`, { timeout: 12000 })).json();
      const files = (md.files || []).filter((f) => /\.(jpe?g|png)$/i.test(f.name) && !/thumb|__ia_/i.test(f.name));
      files.sort((a, b) => Number(b.size || 0) - Number(a.size || 0));
      const f = files[0];
      if (!f) continue;
      const lic = d.licenseurl || md.metadata?.licenseurl || "";
      out.push({
        source: "archive",
        title: strip(d.title).slice(0, 120),
        description: strip(Array.isArray(d.description) ? d.description[0] : d.description).slice(0, 300),
        width: f.width ? Number(f.width) : null,
        height: f.height ? Number(f.height) : null,
        format: f.name.split(".").pop().toLowerCase().replace("jpg", "jpeg"),
        license: lic ? lic.replace(/^https?:\/\//, "") : "unknown (check page)",
        free: /publicdomain|creativecommons\.org\/(licenses\/by\/|licenses\/by-sa|publicdomain)/i.test(lic),
        author: strip(md.metadata?.creator).slice(0, 80),
        date: strip(md.metadata?.date).slice(0, 40),
        page: `https://archive.org/details/${d.identifier}`,
        image: `https://archive.org/download/${d.identifier}/${encodeURIComponent(f.name)}`,
        thumb: `https://archive.org/services/img/${d.identifier}`,
      });
    } catch {
      /* skip this item */
    }
  }
  return out;
}

async function ddg(q, limit) {
  const html = await (await get(`https://duckduckgo.com/?q=${encodeURIComponent(q)}&iax=images&ia=images`)).text();
  const vqd = html.match(/vqd=["']?([\d-]+)/)?.[1];
  if (!vqd) throw new Error("no search token (DuckDuckGo changed?)");
  const r = await get(`https://duckduckgo.com/i.js?l=wt-wt&o=json&q=${encodeURIComponent(q)}&vqd=${vqd}&f=,,,,,&p=1`, {
    headers: { referer: "https://duckduckgo.com/", accept: "application/json" },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return (j.results || []).slice(0, limit).map((x) => ({
    source: "ddg",
    title: strip(x.title),
    description: "",
    width: x.width,
    height: x.height,
    format: x.encoding_format || "",
    license: "unknown (web image - check page)",
    free: false,
    author: "",
    date: (x.discovery_date || "").slice(0, 10),
    page: x.url,
    image: x.image,
    thumb: x.thumbnail,
  }));
}

async function bing(q, limit) {
  const html = await (await get(`https://www.bing.com/images/async?q=${encodeURIComponent(q)}&first=0&count=${Math.min(limit, 35)}&mmasync=1&setlang=en`)).text();
  const out = [];
  const blocks = html.split('<li data-idx').slice(1);
  for (const b of blocks) {
    const m = b.match(/ m="([^"]+)"/);
    if (!m) continue;
    let d;
    try {
      d = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
    } catch {
      continue;
    }
    const size = b.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/);
    out.push({
      source: "bing",
      title: strip(d.t),
      description: strip(d.desc).slice(0, 300),
      width: size ? Number(size[1]) : null,
      height: size ? Number(size[2]) : null,
      format: (d.murl.match(/\.(jpe?g|png|webp)(\?|$)/i)?.[1] || "").toLowerCase().replace("jpg", "jpeg"),
      license: "unknown (web image - check page)",
      free: false,
      author: "",
      date: "",
      page: d.purl,
      image: d.murl,
      thumb: d.turl,
    });
  }
  return out.slice(0, limit);
}

const SOURCES = { commons, openverse, archive, ddg, bing };

// ------------------------------------------------------------------ search
export async function searchImages(q, { source = "all", limit = 20, minWidth = 0, orientation = "any", onError } = {}) {
  const names =
    source === "all" ? [...FREE_SOURCES, ...WEB_SOURCES] : source === "free" ? FREE_SOURCES : source === "web" ? WEB_SOURCES : String(source).split(",");
  const settled = await Promise.allSettled(names.map((n) => (SOURCES[n] ? SOURCES[n](q, limit) : Promise.reject(new Error(`unknown source ${n}`)))));
  let all = [];
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") all.push(...s.value);
    else onError?.(names[i], s.reason?.message || String(s.reason));
  });
  const seen = new Set();
  all = all.filter((r) => {
    if (!r.image || WATERMARKED.test(r.image) || WATERMARKED.test(r.page || "")) return false;
    const key = r.image.replace(/[?#].*$/, "");
    if (seen.has(key)) return false;
    seen.add(key);
    if (minWidth && r.width && r.width < minWidth) return false;
    if (orientation !== "any" && r.width && r.height) {
      const land = r.width >= r.height;
      if ((orientation === "landscape") !== land) return false;
    }
    return true;
  });
  return all.map((r) => ({ ...r, aspect: r.width && r.height ? Number((r.width / r.height).toFixed(2)) : null }));
}

// ------------------------------------------------------------------ download + real size
/** Width/height from the first bytes of a JPEG, PNG, WebP or GIF. */
export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { format: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf.length > 10 && buf.toString("ascii", 0, 3) === "GIF") return { format: "gif", width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const kind = buf.toString("ascii", 12, 16);
    if (kind === "VP8X") return { format: "webp", width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { format: "webp", width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const b = buf.readUInt32LE(21);
      return { format: "webp", width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { format: "jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Download an image, check it really is one, return { file, width, height, format, bytes }. */
export async function downloadImage(url, outPath) {
  const r = await get(url, { timeout: 30000, retries: 2, headers: { accept: "image/avif,image/webp,image/png,image/jpeg,*/*;q=0.5", referer: new URL(url).origin + "/" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const info = imageSize(buf);
  if (!info) throw new Error("not a JPEG/PNG/WebP/GIF image");
  if (info.format === "gif") throw new Error("GIF not supported");
  const ext = info.format === "jpeg" ? "jpg" : info.format;
  const file = outPath.replace(/\.[a-z0-9]+$/i, "") + "." + ext;
  await mkdir(dirname(resolve(file)), { recursive: true });
  await writeFile(file, buf);
  return { file, ...info, bytes: buf.length };
}

// ------------------------------------------------------------------ CLI
function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-q" || a === "--query") o.query = argv[++i];
    else if (a === "-o" || a === "--out") o.out = argv[++i];
    else if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) o[k] = true;
      else o[k] = argv[++i];
    } else o._.push(a);
  }
  return o;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isMain) {
  const o = parseArgs(process.argv.slice(2));
  const cmd = o._[0];
  try {
    if (cmd === "search") {
      const q = o.query || o._.slice(1).join(" ");
      if (!q) throw new Error('search needs -q "words"');
      const res = await searchImages(q, {
        source: o.source || "all",
        limit: Number(o.limit || 20),
        minWidth: Number(o["min-width"] || 0),
        orientation: o.orientation || "any",
        onError: (s, m) => process.stderr.write(`  (${s} failed: ${m})\n`),
      });
      if (o.json) for (const r of res) process.stdout.write(JSON.stringify(r) + "\n");
      else {
        res.forEach((r, i) => {
          process.stdout.write(
            `${String(i + 1).padStart(2)}. [${r.source}] ${r.title.slice(0, 70)}\n` +
              `    ${r.width ?? "?"}x${r.height ?? "?"} ${r.format} | licence: ${r.license}${r.free ? " (free)" : ""}${r.author ? ` | by ${r.author.slice(0, 40)}` : ""}\n` +
              (r.description ? `    ${r.description.slice(0, 140)}\n` : "") +
              `    image: ${r.image}\n    page:  ${r.page}\n`,
          );
        });
        if (!res.length) process.stdout.write("  no images found - try fewer, more common words\n");
      }
    } else if (cmd === "download") {
      const url = o._[1];
      if (!url || !o.out) throw new Error("download needs <url> -o <file>");
      const d = await downloadImage(url, o.out);
      process.stdout.write(`saved ${d.file} (${d.width}x${d.height} ${d.format}, ${(d.bytes / 1024).toFixed(0)} KB)\n`);
    } else {
      process.stdout.write('usage:\n  node images.js search -q "words" [--source all|free|web|commons|openverse|archive|ddg|bing] [--limit 20] [--min-width 1000] [--orientation landscape|portrait] [--json]\n  node images.js download <url> -o file\n');
    }
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exitCode = 1;
  }
}
