// Vision test: a tiny picture with a random 4-character code. A model that can see reads it back;
// a model that can't, can't. So "can this agent look at the video?" is proven, not guessed.
// Also remembers which scenes were looked at (preview) since they last changed.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { ENGINE } from "./paths.mjs";

const STATE = path.join(ENGINE, ".tmp", "vision-test.json");
const CHARS = "ACEFHKLNPRTXY347"; // no look-alikes (0/O, 1/I, 5/S, 8/B...)

// 5x7 bitmap font, one string per row ("#" = ink)
const FONT = {
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  C: [" ####", "#    ", "#    ", "#    ", "#    ", "#    ", " ####"],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
  F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
  L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  N: ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
  P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "],
  3: ["#### ", "    #", "    #", " ### ", "    #", "    #", "#### "],
  4: ["#   #", "#   #", "#   #", "#####", "    #", "    #", "    #"],
  7: ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
};

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(td));
  return Buffer.concat([len, td, crc]);
};

/** PNG (RGB) of the code: dark letters on a light card, slightly tinted so it is a real picture. */
function codePng(code) {
  const scale = 6;
  const gap = 2 * scale;
  const pad = 3 * scale;
  const cw = 5 * scale;
  const ch = 7 * scale;
  const W = pad * 2 + code.length * cw + (code.length - 1) * gap;
  const H = pad * 2 + ch;
  const rows = [];
  for (let y = 0; y < H; y++) {
    const row = Buffer.alloc(1 + W * 3);
    row[0] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      let ink = false;
      const gx = x - pad;
      const gy = y - pad;
      if (gx >= 0 && gy >= 0 && gy < ch) {
        const i = Math.floor(gx / (cw + gap));
        const lx = gx - i * (cw + gap);
        if (i < code.length && lx < cw) ink = FONT[code[i]][Math.floor(gy / scale)][Math.floor(lx / scale)] === "#";
      }
      const o = 1 + x * 3;
      if (ink) [row[o], row[o + 1], row[o + 2]] = [24, 32, 52];
      else [row[o], row[o + 1], row[o + 2]] = [236 - (y % 7), 226, 200 + (x % 11)];
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const load = () => {
  try {
    return JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    return {};
  }
};
const save = (s) => {
  mkdirSync(path.dirname(STATE), { recursive: true });
  writeFileSync(STATE, JSON.stringify(s));
};

// only a hash of each code is stored, so reading the state file gives nothing away
const codeHash = (c) => createHash("sha256").update(`vision:${c}`).digest("hex").slice(0, 16);

/** New test: returns { code, png } and remembers (a hash of) the code for 3 hours. */
export function newVisionTest() {
  let code = "";
  for (let i = 0; i < 4; i++) code += CHARS[Math.floor(Math.random() * CHARS.length)];
  const s = load();
  s.tests = [...(s.tests || []).filter((t) => Date.now() - t.at < 3 * 3600e3), { hash: codeHash(code), at: Date.now() }].slice(-20);
  save(s);
  return { code, png: codePng(code) };
}

/** "seen" = the agent read a code we showed (proves vision); "blind" = it was shown one but couldn't read it; "untested" = never asked. */
export function checkVision(answer) {
  const tests = (load().tests || []).filter((t) => Date.now() - t.at < 3 * 3600e3);
  if (!tests.length) return "untested";
  const a = String(answer || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return a.length === 4 && tests.some((t) => t.hash === codeHash(a)) ? "seen" : "blind";
}

// ---- which scenes were looked at since they last changed (visual review)
const sceneHash = (scene) => createHash("sha1").update(JSON.stringify(scene)).digest("hex").slice(0, 12);
const seenFile = (slug) => path.join(ENGINE, ".tmp", `seen-${slug}.json`);
export function markSeen(slug, scenes) {
  let seen = {};
  try {
    seen = JSON.parse(readFileSync(seenFile(slug), "utf8"));
  } catch {
    /* first preview */
  }
  for (const s of scenes) seen[s.id] = sceneHash(s);
  mkdirSync(path.dirname(seenFile(slug)), { recursive: true });
  writeFileSync(seenFile(slug), JSON.stringify(seen));
}
/** ids of scenes that changed (or were never seen) since the last preview */
export function unseenScenes(slug, scenes) {
  let seen = {};
  try {
    seen = JSON.parse(readFileSync(seenFile(slug), "utf8"));
  } catch {
    /* none seen */
  }
  return scenes.filter((s) => seen[s.id] !== sceneHash(s)).map((s) => s.id);
}
