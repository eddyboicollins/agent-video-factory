#!/usr/bin/env node
/**
 * Fetch public-domain / freely-licensed WWII photos from Wikimedia Commons.
 *
 *   node scripts/fetch-ww2-images.mjs [--review]
 *
 * Writes images to assets-src/ww2/<key>.jpg and a manifest with attribution.
 * `--review` only prints the top candidates per key and downloads nothing.
 */

import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets-src", "ww2");
const MANIFEST = path.join(OUT, "manifest.json");
const REVIEW = process.argv.includes("--review");
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) || "").replace("--only=", "").split(",").filter(Boolean);
const UA = "WW2DocVideoBot/1.0 (educational history video; contact: creator@example.com)";

// key -> search spec. `prefer` boosts titles, `avoid` rejects titles.
const SPECS = [
  { key: "versailles", term: "Treaty of Versailles signing Hall of Mirrors 1919", prefer: ["versailles", "signing"] },
  { key: "luftwaffe", file: "File:Heinkel He 111 during the Battle of Britain.jpg", term: "Heinkel He 111", prefer: ["heinkel"] },
  { key: "hyperinflation", file: "File:In a Berlin Bank LCCN2014716642.jpg", term: "Weimar hyperinflation", prefer: ["berlin", "bank"] },
  { key: "breadline", file: "File:Unemployed men queued outside a depression soup kitchen opened in Chicago by Al Capone, 02-1931 - NARA - 541927.jpg", term: "soup kitchen Great Depression", prefer: ["soup", "unemployed"] },
  { key: "britain_army", file: "File:The British Army in France 1940 F4625.jpg", term: "British Army France 1940", prefer: ["british", "1940"] },
  { key: "depression", term: "Migrant Mother Dorothea Lange", prefer: ["migrant mother", "lange"] },
  { key: "hitler_rally", term: "Nuremberg rally Hitler 1934", prefer: ["nuremberg", "rally", "hitler"] },
  { key: "mussolini", term: "Benito Mussolini 1930s portrait", prefer: ["mussolini"] },
  { key: "japan_military", term: "Imperial Japanese Army soldiers 1930s", prefer: ["japanese", "soldiers"] },
  { key: "blitzkrieg", file: "File:6th Panzer Div 1940 HU111379.jpg", term: "6th Panzer Division 1940", prefer: ["panzer", "1940"] },
  { key: "dunkirk", term: "Dunkirk evacuation 1940 British soldiers", prefer: ["dunkirk", "evacuation"] },
  { key: "battle_britain", term: "Battle of Britain RAF pilots 1940", prefer: ["pilot", "raf", "1940"], avoid: ["museum", "capel", "gate guardian"] },
  { key: "london_blitz", term: "London Blitz bombing 1940 ruins", prefer: ["blitz", "london"] },
  { key: "churchill", term: "Winston Churchill 1941 portrait", prefer: ["churchill"], avoid: ["yalta", "conference", "street", "straße", "teheran", "cairo"] },
  { key: "barbarossa", term: "Operation Barbarossa German soldiers 1941 Russia", prefer: ["barbarossa", "russia", "1941"] },
  { key: "leningrad", term: "Siege of Leningrad 1942 blockade", prefer: ["leningrad", "water", "blockade"], avoid: ["children", "wounded"] },
  { key: "stalingrad", term: "Battle of Stalingrad 1942 ruins", prefer: ["stalingrad"] },
  { key: "pearl_harbor", term: "USS Arizona burning Pearl Harbor 1941", prefer: ["arizona", "pearl harbor"] },
  { key: "midway", term: "Battle of Midway 1942 aircraft carrier", prefer: ["midway", "carrier"] },
  { key: "iwo_flag", term: "Raising the Flag on Iwo Jima Rosenthal", prefer: ["flag", "iwo jima"] },
  { key: "pacific_marines", term: "Iwo Jima Marines 1945", prefer: ["marines", "iwo jima"] },
  { key: "dday", term: "Into the Jaws of Death Omaha Beach D-Day", prefer: ["jaws of death", "omaha"] },
  { key: "normandy", term: "Normandy landings 1944 troops beach", prefer: ["normandy", "landing"] },
  { key: "paris", term: "Liberation of Paris 1944 crowd", prefer: ["paris", "liberation"] },
  { key: "berlin", term: "Berlin 1945 ruins Reichstag", prefer: ["berlin", "reichstag"] },
  { key: "ve_day", term: "VE Day 1945 celebration London", prefer: ["ve day", "victory"] },
  { key: "holocaust", term: "Auschwitz Birkenau gate entrance", prefer: ["auschwitz", "birkenau"] },
  { key: "hiroshima", term: "Atomic bomb mushroom cloud Hiroshima 1945", prefer: ["hiroshima", "mushroom"], avoid: ["1to1", "cropped1to1"] },
  { key: "nagasaki", term: "Nagasaki atomic bombing 1945 mushroom cloud", prefer: ["nagasaki"] },
  { key: "surrender", term: "Japanese surrender USS Missouri 1945", prefer: ["surrender", "missouri"] },
  { key: "nuremberg", term: "Nuremberg trials defendants dock 1946", prefer: ["nuremberg", "trials"] },
  { key: "un", term: "United Nations Conference San Francisco 1945", prefer: ["united nations", "san francisco"] },
  { key: "cold_war", term: "Berlin Wall 1961 Cold War", prefer: ["berlin wall"] },
  { key: "refugees", term: "World War II refugees displaced persons 1945", prefer: ["refugee", "displaced"] },
  { key: "poppies", term: "remembrance poppy field", prefer: ["poppy", "poppies"] },
  { key: "memorial", term: "World War II memorial cemetery", prefer: ["memorial", "cemetery"] },
];

const AVOID = ["map", "flag of", "logo", "stamp", "banknote", "poster", "cartoon", "diagram", "chart", "medal", "coin", "cover", "book"];

function score(page, spec) {
  const info = page.imageinfo?.[0];
  if (!info) return -1e9;
  if (!/^image\/(jpeg|png)$/.test(info.mime || "")) return -1e9;
  if ((info.width || 0) < 900) return -1e9;
  const t = (page.title || "").toLowerCase();
  const avoid = AVOID.concat(spec.avoid || []);
  if (avoid.some((w) => t.includes(w))) return -1e9;
  let s = 0;
  const ratio = (info.width || 1) / (info.height || 1);
  if (ratio >= 1.15) s += 4; // landscape preferred
  else if (ratio >= 0.9) s += 1;
  s += Math.min(4, (info.width || 0) / 800);
  for (const p of spec.prefer || []) if (t.includes(p.toLowerCase())) s += 6;
  return s;
}

async function query(term) {
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*" +
    "&generator=search&gsrnamespace=6&gsrlimit=12&gsrsort=relevance" +
    "&gsrsearch=" + encodeURIComponent(term) +
    "&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1920";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const j = await res.json();
      const pages = j.query?.pages ? Object.values(j.query.pages) : [];
      return pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  return [];
}

function clean(html = "") {
  return String(html).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

async function queryExact(title) {
  const url =
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*" +
    "&titles=" + encodeURIComponent(title) +
    "&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1920";
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const j = await res.json();
  return j.query?.pages ? Object.values(j.query.pages) : [];
}

async function downloadImage(fileUrl, dest) {
  const cleanUrl = fileUrl.split("?")[0];
  const dlHeaders = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    Referer: "https://commons.wikimedia.org/",
  };
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    for (const u of attempt === 0 ? [cleanUrl, fileUrl] : [cleanUrl]) {
      try {
        const res = await fetch(u, { headers: dlHeaders });
        if (!res.ok) { lastErr = new Error("download HTTP " + res.status); continue; }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 8000) { lastErr = new Error("file too small " + buf.length); continue; }
        await writeFile(dest, buf);
        return buf.length;
      } catch (e) { lastErr = e; }
    }
    await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
  }
  throw lastErr;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  let manifest = {};
  try {
    manifest = JSON.parse(await readFile(MANIFEST, "utf-8"));
  } catch {}

  const report = [];
  for (const spec of SPECS) {
    if (ONLY.length && !ONLY.includes(spec.key)) continue;
    let pages = [];
    try {
      pages = spec.file ? await queryExact(spec.file) : await query(spec.term);
    } catch (e) {
      report.push(`${spec.key}: QUERY FAILED ${e.message}`);
      continue;
    }
    const ranked = pages
      .map((p) => ({ p, s: score(p, spec) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);

    report.push(`\n=== ${spec.key} (${spec.term}) ===`);
    ranked.slice(0, 5).forEach(({ p, s }, i) => {
      report.push(`  [${i}] ${s.toFixed(1)} ${p.title}`);
    });
    if (!ranked.length) {
      report.push("  (no suitable image)");
      continue;
    }
    if (REVIEW) continue;

    const pick = ranked[0].p;
    const info = pick.imageinfo[0];
    const fileUrl = info.thumburl || info.url;
    const ext = /png$/i.test(info.mime) ? "png" : "jpg";
    const dest = path.join(OUT, `${spec.key}.${ext}`);
    try {
      const bytes = await downloadImage(fileUrl, dest);
      const md = info.extmetadata || {};
      manifest[spec.key] = {
        file: `assets-src/ww2/${spec.key}.${ext}`,
        title: pick.title,
        page: info.descriptionurl,
        artist: clean(md.Artist?.value),
        license: clean(md.LicenseShortName?.value),
        credit: clean(md.Credit?.value),
      };
      report.push(`  -> SAVED ${spec.key}.${ext} (${(bytes / 1024).toFixed(0)} KB)`);
      await new Promise((r) => setTimeout(r, 650));
    } catch (e) {
      report.push(`  -> DOWNLOAD FAILED ${e.message}`);
    }
  }

  report.push("\n---- manifest keys: " + Object.keys(manifest).sort().join(", "));
  await writeFile(path.join(OUT, "fetch-report.txt"), report.join("\n"), "utf-8");
  if (!REVIEW) await writeFile(MANIFEST, JSON.stringify(manifest, null, 2), "utf-8");
  console.log(report.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
