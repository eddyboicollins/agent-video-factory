import { readFile } from "node:fs/promises";

/** Duration of a PCM WAV in seconds (null if not a WAV). No FFmpeg needed. */
export async function probeWav(file) {
  try {
    const buf = await readFile(file);
    if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
    let pos = 12;
    let byteRate = 0;
    while (pos + 8 <= buf.length) {
      const id = buf.toString("ascii", pos, pos + 4);
      const size = buf.readUInt32LE(pos + 4);
      if (id === "fmt ") byteRate = buf.readUInt32LE(pos + 16);
      if (id === "data") {
        const bytes = Math.min(size, buf.length - pos - 8);
        return byteRate ? bytes / byteRate : null;
      }
      pos += 8 + size + (size % 2);
    }
    return null;
  } catch {
    return null;
  }
}
