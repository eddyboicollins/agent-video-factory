#!/usr/bin/env node
/**
 * kokoro-tts.mjs - the Kokoro voices (af_heart, am_michael, bf_emma...) straight in Node.
 * Same Kokoro-82M model snipsound runs in the browser, but no browser: no profile lock,
 * no "no blob produced", several videos can record at once. ~4 s per line on a normal CPU.
 * The model (~90 MB) downloads once into tools/tts/kokoro/.cache.
 *
 *   node kokoro-tts.mjs voices
 *   node kokoro-tts.mjs speak "Hello there." --voice af_heart --speed 1 -o hi.wav
 *   node kokoro-tts.mjs batch jobs.json      # [{ text, out, voice, speed }] - prints "TTS i/n ok ..." per line
 */
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

// English voices of Kokoro v1.0 (kokoro-js speaks en-us / en-gb only; other languages use snipsound)
export const KOKORO_VOICES = [
  "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
];

let ttsPromise;
async function load() {
  if (!ttsPromise) {
    ttsPromise = (async () => {
      const { env } = await import("@huggingface/transformers");
      env.cacheDir = path.join(HERE, ".cache");
      mkdirSync(env.cacheDir, { recursive: true });
      const { KokoroTTS } = await import("kokoro-js");
      return KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "cpu" });
    })();
  }
  return ttsPromise;
}

async function speak(text, { voice = "af_heart", speed = 1, out }) {
  if (!KOKORO_VOICES.includes(voice)) throw new Error(`voice ${voice} is not a Kokoro English voice`);
  const tts = await load();
  const audio = await tts.generate(String(text), { voice, speed: Number(speed) || 1 });
  if (!audio?.audio?.length) throw new Error("no audio produced");
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  await audio.save(out);
  return audio.audio.length / audio.sampling_rate;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (name, def) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : def;
  };
  if (cmd === "voices") {
    console.log(KOKORO_VOICES.join("\n"));
    return;
  }
  if (cmd === "speak") {
    const out = opt("-o", "speech.wav");
    const sec = await speak(rest[0], { voice: opt("--voice", "af_heart"), speed: opt("--speed", 1), out });
    console.log(`ok ${sec.toFixed(2)}s audio -> ${out}`);
    return;
  }
  if (cmd === "batch") {
    const jobs = JSON.parse(await readFile(rest[0], "utf8"));
    let failed = 0;
    for (const [i, j] of jobs.entries()) {
      const t = Date.now();
      try {
        const sec = await speak(j.text, { voice: j.voice || "af_heart", speed: j.speed ?? 1, out: j.out });
        console.log(`TTS ${i + 1}/${jobs.length} ok ${sec.toFixed(2)}s audio, ${((Date.now() - t) / 1000).toFixed(1)}s -> ${j.out}`);
      } catch (e) {
        failed++;
        console.log(`TTS ${i + 1}/${jobs.length} FAIL Error: ${String(e?.message || e).split("\n")[0]}`);
      }
    }
    process.exitCode = failed ? 1 : 0;
    return;
  }
  console.log("usage: kokoro-tts.mjs voices | speak <text> [--voice af_heart] [--speed 1] [-o out.wav] | batch <jobs.json>");
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(String(e?.message || e));
    process.exit(1);
  });
}
