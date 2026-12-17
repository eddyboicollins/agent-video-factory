// quick checks of the new helpers against real files. Deletes itself.
import { statSync } from "node:fs";
import { imageBlocks, picturePaths } from "./cli/lib/pictures.mjs";
import { writeGallery } from "./cli/lib/gallery.mjs";
import { describeShot } from "./cli/lib/media.mjs";

const dir = "outputs/philippines-travel-and-hidden-gems/preview";
const text = [
  "PREVIEW READY: 10 of 10",
  `SHEET 1: file:///${dir}/sheet-1.jpg`.replace(/\//g, "/"),
  `FOOTAGE 1 (scenes #1 #2 #3): file:///${dir}/footage-1.jpg`,
  `GALLERY: file:///${dir}/gallery.html`,
].join("\n");

const paths = picturePaths(text);
console.log("picturePaths:", paths.map((p) => `${p.split("/").pop()} (${Math.round(statSync(p).size / 1024)} KB)`));

const { blocks, shown, total, skipped } = await imageBlocks(paths, { max: 8 });
console.log("imageBlocks: shown", shown, "of", total, "| blocks", blocks.length, "| skipped", skipped.length);
console.log("first block:", blocks[0].mimeType, Math.round(blocks[0].data.length / 1024), "KB base64");

const files = ["001-01-stock.png", "002-02-stock.png"].map((f) => `${dir}/${f}`);
const gallery = writeGallery({
  file: `${dir}/gallery-test.html`,
  title: "Philippines Travel And Hidden Gems",
  files,
  lines: ["#1 01-stock | web clip CZEYS - 0:08-0:15 | \"Scattered across Southeast Asia...\"", "#2 02-stock | web clip CS25U | \"Most travelers start in Palawan...\""],
});
console.log("gallery:", gallery, Math.round(statSync(gallery).size / 1024), "KB");

console.log("describeShot clip:", describeShot({ clip: "CZEYS", query: "Philippines aerial islands" }));
console.log("describeShot stock:", describeShot({ type: "stock", query: "city at night", stockId: 12345 }));
console.log("describeShot photo:", describeShot({ type: "photo", photo: "Banaue Rice Terraces, Ifugao", photoUrl: "PW4ZN" }));
console.log("describeShot design:", describeShot({ type: "text", headline: "7,641 islands" }));
