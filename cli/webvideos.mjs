#!/usr/bin/env node
// npm run webvideos -- "spacex starship landing" [--site youtube|tiktok|x|facebook|instagram] [--limit 10]
// npm run webvideos -- V7K2Q            (or a link: details of one video - length, captions, size)
// Lists real videos from the web with a short CODE each. Then: npm run transcribe -- CODE, npm run cut -- CODE ...
import { SITES, clock, resolveVideo, saveVideos, ytdlp } from "./lib/webvideo.mjs";

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const query = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")).join(" ").trim();
const site = String(opt("--site", "youtube")).toLowerCase().replace("twitter", "x");
const limit = Math.min(20, Number(opt("--limit", 10)) || 10);

if (!query) {
  console.log('usage: npm run webvideos -- "words" [--site youtube|tiktok|x|facebook|instagram] [--limit 10]');
  console.log("       npm run webvideos -- V7K2Q   (details of one video)");
  process.exit(1);
}

const num = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n ?? "?"));

try {
  // ---- one video: details
  if (/^V[0-9A-Z]{4}$/i.test(query) || /^https?:\/\//i.test(query)) {
    const v = resolveVideo(query);
    const j = JSON.parse(await ytdlp(["-J", "--skip-download", v.url]));
    const subs = Object.keys(j.subtitles || {}).filter((k) => k !== "live_chat");
    const auto = Object.keys(j.automatic_captions || {}).filter((k) => /^(en|fr|es|de|ar|pt|it)(-|$)/.test(k));
    saveVideos([{ url: v.url, title: j.title, duration: j.duration, uploader: j.uploader || j.channel, site: j.extractor_key }]);
    console.log(`${v.code} "${j.title}"\n  ${v.url}`);
    console.log(`  by ${j.uploader || j.channel || "?"} | ${j.extractor_key} | ${j.duration ? clock(j.duration) : "?"} | ${j.width || "?"}x${j.height || "?"} | ${num(j.view_count)} views | ${j.upload_date || ""}`);
    console.log(`  captions: ${subs.length ? subs.join(", ") : "none"}${auto.length ? ` | auto: ${auto.slice(0, 6).join(", ")}` : ""}`);
    if (j.description) console.log(`  about: ${j.description.replace(/\s+/g, " ").slice(0, 300)}`);
    console.log(`\nNext: npm run transcribe -- ${v.code}   (what is said, with times)`);
    console.log(`      npm run cut -- ${v.code} --from 1:05 --to 1:12 --aspect 9:16   (a clip for a scene)`);
    process.exit(0);
  }

  // ---- search
  let list = [];
  if (site === "youtube") {
    const j = JSON.parse(await ytdlp(["-J", "--flat-playlist", `ytsearch${limit}:${query}`]));
    list = (j.entries || []).map((e) => ({
      url: e.url?.startsWith("http") ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
      title: e.title,
      duration: e.duration,
      uploader: e.channel || e.uploader,
      views: e.view_count,
      site: "YouTube",
    }));
  } else if (SITES[site]) {
    // these sites have no public search: find the post with your web search tool, then pass its link here
    const domain = { tiktok: "tiktok.com", x: "x.com", facebook: "facebook.com", instagram: "instagram.com" }[site];
    console.log(`${SITES[site]} has no open search. Use your web search tool: "site:${domain} ${query}"`);
    console.log("Then pass the video's link (it gets a CODE): npm run webvideos -- https://...");
    console.log(`Or search YouTube here (most clips are there too): npm run webvideos -- "${query}"`);
    process.exit(0);
  } else {
    console.log(`unknown --site "${site}". Use: ${Object.keys(SITES).join(", ")}`);
    process.exit(1);
  }

  if (!list.length) {
    console.log(`WEB VIDEOS: nothing found on ${SITES[site]} for "${query}". Try other words${site !== "youtube" ? " or --site youtube" : ""}.`);
    console.log("Found a video link with your web search tool? Pass the link itself: npm run webvideos -- https://...");
    process.exit(1);
  }
  saveVideos(list);
  console.log(`${list.length} ${SITES[site]} videos for "${query}":\n`);
  list.forEach((v, i) => {
    const meta = [v.duration ? clock(v.duration) : null, v.uploader, v.views ? `${num(v.views)} views` : null].filter(Boolean).join(" | ");
    console.log(`${i + 1}. ${v.code} "${String(v.title || "").slice(0, 90)}"${meta ? `\n   ${meta}` : ""}\n   ${v.url}`);
  });
  console.log("\nUse the CODE (e.g. " + list[0].code + "), never copy links by hand:");
  console.log(`  npm run transcribe -- ${list[0].code}   (what is said, with times - find the moment you need)`);
  console.log(`  npm run cut -- ${list[0].code} --from 0:42 --to 0:49 --aspect 9:16   (cut that moment into a clip)`);
  console.log("Use footage only when the video is about it (news, a quote, a moment); credit is added to the video's credits.");
} catch (e) {
  console.log(`WEB VIDEOS FAILED: ${e.message}`);
  process.exit(1);
}
