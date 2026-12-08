#!/usr/bin/env node
/**
 * kokoro-tts.mjs - the Kokoro voices (af_heart, am_michael, bf_emma, ff_siwis...) straight in Node.
 * Same Kokoro-82M model snipsound runs in the browser, but no browser: no profile lock,
 * no "no blob produced", several videos can record at once. ~4 s per line on a normal CPU.
 * The model (~90 MB) downloads once into tools/tts/kokoro/.cache.
 * Other languages (ff_siwis = French): same model; the voice file (~0.5 MB) downloads once into .cache/voices,
 * and the pronunciation comes from espeak-ng compiled to WebAssembly (npm "espeak-ng") - offline, no browser.
 *
 *   node kokoro-tts.mjs voices
 *   node kokoro-tts.mjs speak "Hello there." --voice af_heart --speed 1 -o hi.wav
 *   node kokoro-tts.mjs speak "Bonjour !" --voice ff_siwis -o fr.wav
 *   node kokoro-tts.mjs phonemes "Bonjour !" --lang fr-fr     # what the model is given (debug)
 *   node kokoro-tts.mjs batch jobs.json      # [{ text, out, voice, speed }] - prints "TTS i/n ok ..." per line
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

// English voices of Kokoro v1.0 (kokoro-js pronounces en-us / en-gb itself)
export const KOKORO_VOICES = [
  "af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
];
// Kokoro v1.0 voices in other languages -> espeak-ng language. More can be added the same way
// (e.g. ef_dora: "es", if_sara: "it") - and to isKokoroVoice in cli/lib/paths.mjs.
export const KOKORO_LANG_VOICES = { ff_siwis: "fr-fr" };
export const ALL_VOICES = [...KOKORO_VOICES, ...Object.keys(KOKORO_LANG_VOICES)];

const VOICE_DIR = path.join(HERE, ".cache", "voices");
const voiceCache = new Map();
/** A non-English voice's style vectors (510 x 256 floats): downloaded once, then read from disk. */
async function voiceData(id) {
  if (voiceCache.has(id)) return voiceCache.get(id);
  const file = path.join(VOICE_DIR, `${id}.bin`);
  if (!existsSync(file)) {
    const url = `https://huggingface.co/${MODEL}/resolve/main/voices/${id}.bin`;
    const res = await fetch(url).catch((e) => ({ ok: false, status: e.message }));
    if (!res.ok) throw new Error(`voice ${id} is not downloaded yet and the download failed (${res.status}) - it needs internet once`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length % (256 * 4)) throw new Error(`voice ${id}: unexpected file size ${buf.length}`);
    mkdirSync(VOICE_DIR, { recursive: true });
    writeFileSync(`${file}.part`, buf);
    renameSync(`${file}.part`, file);
  }
  const data = new Float32Array(new Uint8Array(readFileSync(file)).buffer);
  voiceCache.set(id, data);
  return data;
}

// espeak-ng (WASM): text -> IPA, the symbols Kokoro was trained on. Punctuation is kept between the
// pieces (like Kokoro's own Python pipeline), so pauses and questions still sound right.
const PUNCT = /([.,!?;:…—–"()]+)/;
const PUNCT_ONLY = /^[.,!?;:…—–"()]+$/;
async function espeakIpa(text, lang) {
  const { default: ESpeakNg } = await import("espeak-ng");
  const e = await ESpeakNg({ arguments: ["--phonout", "out", "-q", "--ipa=3", "-v", lang, text], print: () => {}, printErr: () => {} });
  return e.FS.readFile("out", { encoding: "utf8" });
}
export async function phonemize(text, lang) {
  const clean = String(text)
    .replace(/[«“„]/g, '"')
    .replace(/[»”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  let out = "";
  for (const part of clean.split(PUNCT)) {
    if (!part || !part.trim()) continue;
    if (PUNCT_ONLY.test(part.trim())) {
      out = out.trimEnd() + part.trim().replace(/–/g, "—") + " ";
      continue;
    }
    const words = part.trim().replace(/^-+/, "");
    if (!words) continue;
    const ipa = (await espeakIpa(words, lang))
      .replace(/[\r\n]+/g, " ")
      .replace(/[-_^͡]/g, "") // espeak word joiners / ties are not Kokoro symbols
      .replace(/\s+/g, " ")
      .trim();
    if (ipa) out += ipa + " ";
  }
  return out.trim();
}

let ttsPromise;
async function load() {
  if (!ttsPromise) {
    ttsPromise = (async () => {
      const { env } = await import("@huggingface/transformers");
      env.cacheDir = path.join(HERE, ".cache");
      mkdirSync(env.cacheDir, { recursive: true });
      // model already downloaded: never touch the network again (fully offline from here on)
      if (existsSync(path.join(env.cacheDir, ...MODEL.split("/"), "onnx"))) env.allowRemoteModels = false;
      const { KokoroTTS } = await import("kokoro-js");
      return KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "cpu" });
    })();
  }
  return ttsPromise;
}

/** Non-English Kokoro voice: our own pronunciation + voice file, then the same model call kokoro-js makes. */
async function generateLang(tts, text, voice, speed) {
  const ps = await phonemize(text, KOKORO_LANG_VOICES[voice]);
  if (!ps) throw new Error("nothing to say after pronunciation");
  const { Tensor, RawAudio } = await import("@huggingface/transformers");
  const { input_ids } = tts.tokenizer(ps, { truncation: true });
  const data = await voiceData(voice);
  const n = Math.min(Math.max(input_ids.dims.at(-1) - 2, 0), 509);
  const { waveform } = await tts.model({
    input_ids,
    style: new Tensor("float32", data.slice(256 * n, 256 * n + 256), [1, 256]),
    speed: new Tensor("float32", [speed], [1]),
  });
  return new RawAudio(waveform.data, 24000);
}

async function speak(text, { voice = "af_heart", speed = 1, out }) {
  if (!ALL_VOICES.includes(voice)) throw new Error(`voice ${voice} is not a local Kokoro voice (${ALL_VOICES.join(", ")})`);
  const tts = await load();
  const sp = Number(speed) || 1;
  const audio = KOKORO_LANG_VOICES[voice] ? await generateLang(tts, String(text), voice, sp) : await tts.generate(String(text), { voice, speed: sp });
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
    console.log(ALL_VOICES.join("\n"));
    return;
  }
  if (cmd === "phonemes") {
    console.log(await phonemize(rest[0], opt("--lang", "fr-fr")));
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
  console.log("usage: kokoro-tts.mjs voices | speak <text> [--voice af_heart|ff_siwis] [--speed 1] [-o out.wav] | phonemes <text> [--lang fr-fr] | batch <jobs.json>");
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(String(e?.message || e));
    process.exit(1);
  });
}
