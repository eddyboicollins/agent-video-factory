// One scrollable page with every scene picture, in order.
// A chat client that cannot render images (text-only model, phone without the file panel) still gets
// the whole storyboard this way: it opens like any file, browser.tabs.open({ path }).
import { writeFileSync } from "node:fs";
import path from "node:path";

const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** files: still paths, lines: "#3 03-stock | clip ... | "the sentence"" in the same order */
export function writeGallery({ file, title, files, lines }) {
  const cards = files.map((f, i) => {
    const line = String(lines[i] || "");
    const cut = line.indexOf("|");
    const head = cut > 0 ? line.slice(0, cut).trim() : line.trim();
    const rest = cut > 0 ? line.slice(cut + 1).trim() : "";
    return `<figure><img src="${esc(path.basename(f))}" loading="lazy" alt="${esc(head)}"><figcaption><b>${esc(head)}</b><br>${esc(rest)}</figcaption></figure>`;
  });
  const html = [
    "<!doctype html><meta charset=\"utf-8\">",
    `<title>Storyboard - ${esc(title)}</title>`,
    "<style>",
    "body{background:#101010;color:#ededed;font:15px/1.45 system-ui,'Segoe UI',sans-serif;margin:0;padding:24px}",
    "h1{font-size:20px;margin:0 0 4px}.sub{color:#9a9a9a;margin:0 0 22px}",
    ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:16px}",
    "figure{margin:0;background:#1b1b1b;border-radius:12px;overflow:hidden}",
    "img{width:100%;display:block}figcaption{padding:10px 12px;font-size:13px;color:#c9c9c9}",
    "figcaption b{color:#e4572e}",
    "</style>",
    `<h1>${esc(title)}</h1>`,
    `<p class="sub">${files.length} scene(s) - what each one shows, in order. Nothing here is final.</p>`,
    `<div class="grid">${cards.join("")}</div>`,
    "",
  ].join("\n");
  writeFileSync(file, html);
  return file;
}
