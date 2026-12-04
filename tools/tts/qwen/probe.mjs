// raw protocol probe — dumps the exact SSE frames
import { writeFile } from "node:fs/promises";

const SPACE = "https://qwen-qwen3-tts.hf.space";
const API = `${SPACE}/gradio_api`;
const H = { "user-agent": "Mozilla/5.0", origin: SPACE, referer: SPACE + "/" };
const session = Math.random().toString(36).slice(2, 13);
const order = process.argv[2] || "join-first";

async function openStream() {
  const r = await fetch(`${API}/queue/data?session_hash=${session}`, {
    headers: { ...H, accept: "text/event-stream" },
    signal: AbortSignal.timeout(45000),
  });
  console.log("stream open", r.status, r.headers.get("content-type"));
  return r;
}

async function join() {
  const r = await fetch(`${API}/queue/join`, {
    method: "POST",
    headers: { ...H, "content-type": "application/json" },
    body: JSON.stringify({
      data: ["probe text", "English", "Ryan", "", "1.7B"],
      event_data: null,
      fn_index: 2,
      trigger_id: 49,
      session_hash: session,
    }),
  });
  const t = await r.text();
  console.log("join", r.status, t);
  return JSON.parse(t).event_id;
}

let sse, eventId;
if (order === "stream-first") {
  sse = await openStream();
  eventId = await join();
} else {
  eventId = await join();
  sse = await openStream();
}

const body = await sse.text();
console.log("---- raw SSE ----");
console.log(body);
await writeFile("probe-sse.txt", body);
