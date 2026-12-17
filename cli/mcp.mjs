#!/usr/bin/env node
// MCP server (stdio, zero dependencies) that gives agents typed tools for this repo,
// so they never compose shell commands or hand-edit big JSON files.
// opencode starts it from opencode.json; any MCP client can: `node cli/mcp.mjs`.
import { spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DESIGN, LOOKS, BLOCKS, TYPES, resolveSpecPath, validateSpec } from "./lib/spec.mjs";
import { resolvePhoto } from "./lib/picks.mjs";
import { resolveClip } from "./lib/webvideo.mjs";
import { checkVision, markSeen, newVisionTest, unseenScenes } from "./lib/vision.mjs";
import { approvalReport, approvalState, approve as recordApprovals, resetApprovals } from "./lib/approvals.mjs";
import { downloadImage } from "../tools/images/images.js";
import { notify } from "./lib/notify.mjs";
import { imageBlocks, picturePaths, withPictures } from "./lib/pictures.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPECS = path.join(ROOT, "specs");
const OUTPUTS = path.join(ROOT, "outputs");

// ------------------------------------------------------------------ helpers
// Every tool call runs in its own context, so when the user presses stop (MCP "notifications/cancelled")
// the scripts it started are really killed - with all their children (downloads, browsers).
const callContext = new AsyncLocalStorage();
const calls = new Map(); // request id -> { cancelled, children: Set }

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
  else {
    try {
      process.kill(-child.pid, "SIGTERM"); // whole process group
    } catch {
      child.kill("SIGTERM");
    }
  }
}
function cancelCall(id) {
  const c = calls.get(id);
  if (!c) return;
  c.cancelled = true;
  for (const ch of c.children) killTree(ch);
}
const isCancelled = () => Boolean(callContext.getStore()?.cancelled);

/** Run one of the repo's own scripts and return everything it printed. */
function runScript(rel, args, { timeoutMs = 15 * 60 * 1000 } = {}) {
  const ctx = callContext.getStore();
  if (ctx?.cancelled) return Promise.resolve({ code: 1, out: "(stopped by the user)" });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, rel), ...args], {
      cwd: ROOT,
      windowsHide: true,
      detached: process.platform !== "win32", // own process group, so a stop kills its children too
      env: { ...process.env, FORCE_COLOR: "0" },
    });
    ctx?.children.add(child);
    let out = "";
    // background jobs keep a live tail of what the script prints, so video_job can show progress
    const onData = (d) => {
      out += d;
      if (ctx?.job) ctx.job.tail = (ctx.job.tail + d).slice(-6000);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = setTimeout(() => {
      out += "\n(stopped: took too long)";
      killTree(child);
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      ctx?.children.delete(child);
      if (ctx?.cancelled) out += "\n(stopped by the user)";
      resolve({ code, out: out.replace(/\x1b\[[0-9;]*m/g, "").trim() });
    });
  });
}

/** Commands in script output -> the matching tool names, so agents keep using tools. */
const toToolHints = (text) =>
  text
    .replace(/npm run assets -- (\S+)/g, "video_find_media (spec: $1)")
    .replace(/npm run make -- (\S+) --restart/g, "video_make_video (spec: $1, restart: true)")
    .replace(/npm run make -- (\S+)/g, "video_make_video (spec: $1)")
    .replace(/npm run stop/g, "video_stop_render")
    .replace(/npm run check -- (\S+)/g, "video_check (spec: $1)")
    .replace(/npm run scenes -- (\S+)/g, "video_list_scenes (spec: $1)")
    .replace(/npm run pexels -- /g, "video_search_videos ")
    .replace(/npm run images -- /g, "video_search_photos ")
    .replace(/npm run status/g, "video_status")
    .replace(/npm run webvideos -- /g, "video_search_web_videos ")
    .replace(/npm run transcribe -- (\S+)/g, "video_transcribe (video: $1)")
    .replace(/npm run cut -- (\S+) --from (\S+) --to (\S+)(?: --aspect \S+)?/g, "video_cut_clip (video: $1, from: $2, to: $3)")
    .replace(/npm run cut\b/g, "video_cut_clip")
    .replace(/npm run ai-image -- /g, "video_ai_image ")
    .replace(/"clip" on a stock scene/g, '"clip" with video_update_scene on a stock scene');



function specFile(spec) {
  const p = resolveSpecPath(String(spec || "")) || resolveSpecPath(path.join("specs", `${String(spec || "").replace(/\.json$/, "")}.json`));
  if (!p) throw new Error(`spec "${spec}" not found. Start one with video_new_video. Specs: ${listSpecs().join(", ") || "none"}`);
  // relative path: shorter, and what the scripts then print back is easy to reuse
  return path.relative(ROOT, p).split(path.sep).join("/");
}
function listSpecs() {
  try {
    return readdirSync(SPECS).filter((f) => f.endsWith(".json")).map((f) => `specs/${f}`);
  } catch {
    return [];
  }
}

const readRaw = (file) => JSON.parse(readFileSync(path.resolve(ROOT, file), "utf8").replace(/^﻿/, ""));
const writeRaw = (file, raw) => {
  // a background job (video_find_media) is writing picks into this spec: don't overwrite them
  const busy = busyJob(file);
  if (busy) throw new Error(`${busy.id} (${busy.title}) is still writing this spec in the background. Wait for it (video_job with job: "${busy.id}") or stop it (video_cancel_job), then do this again.`);
  writeFileSync(path.resolve(ROOT, file), JSON.stringify(raw, null, 2) + "\n");
};

// ------------------------------------------------------------------ background jobs
// Long tools (find media, preview, cut, transcribe...) run as jobs: the call waits a short while, and if the
// job isn't done by then it answers "JOB J3 STARTED" so the model is free to talk to the user meanwhile.
// video_job / video_jobs / video_cancel_job read progress, collect the result, or stop it.
const JOB_WAIT_MS = Number(process.env.VIDEO_JOB_WAIT_MS || 20000);
const BACKGROUND = {
  find_media: { lock: true }, // writes picks into the spec
  preview_scenes: {},
  check: {},
  transcribe: {},
  cut_clip: {},
  watch: {},
  ai_image: {},
  brand_kit: {},
  search_web_videos: {},
  voice: {},
  make_video: {}, // the render: the job follows progress.json and hands over the VIDEO LINK
};
const jobs = new Map(); // "J3" -> job
let jobSeq = 0;
const elapsed = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60000)}m${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}s`);
const lastLine = (job) =>
  (job.tail || "")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split(/\r?\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop()
    ?.slice(0, 160) || "starting...";

function busyJob(file) {
  const f = path.resolve(ROOT, String(file));
  const mine = callContext.getStore()?.job;
  for (const j of jobs.values()) if (j.state === "running" && j.lock === f && j !== mine) return j;
  return null;
}

function startJob(tool, args, title) {
  const job = { id: `J${++jobSeq}`, tool: tool.name, title, args, started: Date.now(), ended: 0, state: "running", tail: "", result: null, read: false, lock: null, waiting: false };
  if (BACKGROUND[tool.name]?.lock && args.spec) {
    try {
      job.lock = path.resolve(ROOT, specFile(args.spec));
    } catch {
      /* bad spec: the tool says why */
    }
  }
  const ctx = { cancelled: false, children: new Set(), job };
  job.ctx = ctx;
  job.done = callContext
    .run(ctx, () => tool.run(args))
    .then(
      (out) => {
        job.state = ctx.cancelled ? "cancelled" : "done";
        job.result = out;
      },
      (e) => {
        job.state = ctx.cancelled ? "cancelled" : "failed";
        job.result = `ERROR: ${e.message}`;
      },
    )
    .finally(() => {
      job.ended = Date.now();
      // finished while the model was busy with something else: tell the user (the model only learns it when asked)
      // the render announces itself ("Video ready", click opens the video): no second balloon for it
      if (!job.waiting && job.state !== "cancelled" && job.tool !== "make_video") notify(`Video tool: ${job.title} ${job.state === "done" ? "finished" : "failed"}`, `Job ${job.id} - ask the agent for the result.`);
    });
  jobs.set(job.id, job);
  return job;
}

function cancelJob(job) {
  job.ctx.cancelled = true;
  for (const ch of job.ctx.children) killTree(ch);
}

/** The finished job's result as MCP content, with a one-line header. Marks it read. */
function jobResult(job) {
  job.read = true;
  const head = `JOB ${job.id} (${job.title}) ${job.state.toUpperCase()} after ${elapsed(job.ended - job.started)}:`;
  const out = job.result;
  if (Array.isArray(out)) return [{ type: "text", text: head }, ...out];
  return [{ type: "text", text: `${head}\n${String(out || "(no output)")}` }];
}

function jobRunning(job) {
  const lines = (job.tail || "").replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n|\r/).map((l) => l.trimEnd()).filter((l) => l.trim());
  return [
    `JOB ${job.id} (${job.title}) STILL RUNNING - ${elapsed(Date.now() - job.started)} so far.`,
    lines.length ? `Latest output:\n${lines.slice(-12).join("\n")}` : "(no output yet)",
    `Don't guess its result. Tell the user it is still running; you can keep talking and doing other steps that don't need it. Get the result later with video_job (job: "${job.id}").`,
  ].join("\n");
}

/** Find a scene by id ("51-stock") or position (51 or "#51"). Returns its index. */
function sceneIndex(raw, scene) {
  const scenes = raw.scenes || [];
  const s = String(scene ?? "").trim();
  let i = scenes.findIndex((x) => x && x.id === s);
  if (i < 0 && /^#?\d+$/.test(s)) i = Number(s.replace("#", "")) - 1;
  if (i < 0 || i >= scenes.length) throw new Error(`scene "${scene}" not found. Use an id like "${scenes[0]?.id ?? "01-stock"}" or a position 1-${scenes.length} (video_list_scenes shows them).`);
  return i;
}

/** Errors from the checker that are about one scene (by id), plus how many others exist. */
function problemsFor(file, id) {
  const raw = readRaw(file);
  const { errors, fixes } = validateSpec(raw, { file: path.basename(file) });
  const mine = errors.filter((e) => e.includes(`(${id},`) || e.includes(`"${id}"`));
  const notes = fixes.filter((e) => e.includes(`(${id},`) || e.includes(`"${id}"`));
  return { mine, notes, others: errors.length - mine.length };
}

const sceneSummary = (file, i) => {
  const raw = readRaw(file);
  const s = raw.scenes[i];
  const p = problemsFor(file, s.id);
  return [
    `scene #${i + 1} "${s.id}" now:`,
    JSON.stringify(s, null, 2),
    p.mine.length ? `\nPROBLEMS with this scene:\n${p.mine.map((e) => `- ${e}`).join("\n")}` : "\nthis scene is OK.",
    p.notes.length ? p.notes.map((e) => `note: ${e}`).join("\n") : "",
    p.others ? `(${p.others} problem(s) in other scenes - video_check lists them)` : "",
  ]
    .filter(Boolean)
    .join("\n");
};

/** Follow outputs/<slug>/progress.json until the render ends; the job's tail carries live progress. */
async function followRender(slug, head) {
  const file = path.join(OUTPUTS, slug, "progress.json");
  const job = callContext.getStore()?.job;
  const started = Date.now();
  for (let i = 0; i < 2400; i++) {
    if (isCancelled()) return `${head}\n\n(stopped - the render was left running; video_stop_render stops it)`;
    let p = null;
    try {
      p = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      /* no progress yet */
    }
    if (p) {
      if (job) job.tail = `render ${p.slug}: ${p.percent}% (${p.detail}) - ${p.status}`;
      if (p.status === "done")
        return `${head}\n\nRENDER DONE (${elapsed(Date.now() - started)}): the video is ready.\nVIDEO LINK: [Open the video](${p.link})\nShow the user the link (open the file for them with browser.tabs.open({ path }) on desktop) and ask what they want next.`;
      if (p.status === "failed")
        return `${head}\n\nRENDER FAILED at ${p.step} - ${p.detail}\nFix what it names, then call video_make_video again: finished work is reused.`;
      if (p.status === "cancelled") return `${head}\n\nRENDER STOPPED at ${p.percent}%. Call video_make_video again when the user wants a new render.`;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return `${head}\n\nStill rendering after 2 h. Check with video_status, or stop it with video_stop_render.`;
}

// ------------------------------------------------------------------ tools
const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const specArg = str('the spec, e.g. "specs/my-video.json" or just "my-video"');
const sceneArg = str('scene id like "07-stock", or its position like "7"');

const TOOLS = [
  {
    name: "vision_test",
    description:
      "FIRST call of every new video, before anything else: shows you a tiny picture with a 4-character code. Read the code and pass it as \"vision\" to video_new_video. No picture reached you, or you can't read it? Pass \"none\" - that's fine, the video is made without looking at pictures.",
    // never an empty "properties": some clients drop it and strict servers then reject every request
    inputSchema: { type: "object", properties: { note: str("optional, anything") } },
    run: async () => {
      const t = newVisionTest();
      return [
        { type: "text", text: 'VISION TEST: read the 4 characters in this picture and pass them as "vision" to video_new_video. If no picture reached you, pass "none".' },
        { type: "image", data: t.png.toString("base64"), mimeType: "image/png" },
      ];
    },
  },
  {
    name: "new_video",
    description:
      "Step 1 - but ONLY after you asked the user with your question tool (the one that shows clickable options): angle/hook, length+platform, SOURCE MIX (stock only / stock + real photos / web clips + stock + photos + motion screens) and tone. Creates the video spec with the right number of scenes for the length. Pass the user's answers as \"asked\". This video is approval-gated: script -> voice -> every scene -> render (video_script, video_voice, video_approve).",
    inputSchema: {
      type: "object",
      properties: {
        topic: str("what the video is about, a few words"),
        platform: str("where it goes: youtube (16:9) or shorts / tiktok / reels / instagram (9:16)", { enum: ["youtube", "shorts", "tiktok", "reels", "instagram"] }),
        length: str('how long, as the user said it: "45", "90", "1:30", "3-4m", "180-240" (a range uses the middle)'),
        subject: str(
          'IMPORTANT when the video is about one specific named thing - a game, person, product, brand, film, city or event (e.g. "GTA 6", "Elon Musk", "iPhone 17", "Eiffel Tower"). Half the footage then becomes real photos of it, and photo searches include it automatically. Leave empty only for general topics (e.g. "why the sea is salty").',
        ),
        facts: str(
          'What you found with your web search tool BEFORE calling this: real dates, numbers, names, quotes, and where from. Required for news, recent events, people, products, games. For a timeless topic (e.g. "why the sea is salty") write "timeless topic".',
        ),
        asked: str(
          'REQUIRED: what you asked the user with your question tool (clickable options) and what they picked, e.g. "angle: funny roast | length: 60s | platform: tiktok | source mix: stock + real photos | voice: male". Ask BEFORE calling this, in every new video, even if the request looks complete (then offer your plan as options to confirm). The source-mix options are: "Stock videos only", "Stock + real photos from the web", "Web video clips (YouTube/TikTok/X...) + stock + photos + motion screens".',
        ),
        vision: str('REQUIRED: the 4 characters you read in the picture from video_vision_test (e.g. "K3XA"), or "none" if no picture reached you'),
        review: str(
          'Only if you read the vision code: what the USER chose in your question - "visual" (you look at every scene as a picture before rendering: slower, more tokens, more accurate) or "blind" (no looking: faster, cheaper).',
          { enum: ["visual", "blind"] },
        ),
      },
      required: ["topic", "platform", "length", "facts", "asked", "vision"],
    },
    run: async ({ topic, platform, length, subject, facts, asked, vision, review }) => {
      // can this agent see? proven by reading a code from a picture, never assumed
      const sight = checkVision(vision);
      if (sight === "untested") {
        return "NOT CREATED - first call video_vision_test (it shows you a tiny picture with a code), then pass what you read as \"vision\" (or \"none\" if no picture reached you).";
      }
      if (sight === "seen" && review !== "visual" && review !== "blind") {
        return [
          "NOT CREATED - you CAN see images, so the user decides how careful this video is.",
          "Add one question to your question tool round (clickable options), e.g.:",
          '"Should I look at every scene as a picture before rendering? It takes longer and uses more tokens, but catches wrong footage and bad text."',
          '  - "Yes, look at every scene (recommended)"  - "No, go blind (faster, cheaper)"',
          'Then call video_new_video again with "review": "visual" or "blind" (what the user picked).',
        ].join("\n");
      }
      const reviewMode = sight === "seen" ? review : "blind";
      // every new video starts with the user's choices: refuse until they were asked
      const a = String(asked || "").trim();
      if (a.length < 20 || /^(none|n\/?a|no|skip|not asked|nothing|-|\.+)$/i.test(a) || /\b(didn'?t|did not|not) ask/i.test(a)) {
        return [
          "NOT CREATED - ask the user first.",
          "Use your question tool (the one with clickable options - in opencode it is called \"question\") ONCE, with 2-4 short questions, each with 2-4 options plus your recommended pick first. Good questions:",
          "- angle / hook (offer 2-3 concrete angles for THIS topic)",
          "- length and platform (e.g. 45s TikTok / 60s Shorts / 3 min YouTube)",
          '- source mix (offer all: "Stock videos only" / "Stock + real photos from the web" / "Web video clips (YouTube/TikTok/X...) + stock + photos + motion screens") and style (serious, hype, funny, documentary)',
          "- voice language/gender if unclear",
          "Need facts to ask good questions (news, a person, a game, \"latest\")? Web search FIRST, then ask with options built from what you found.",
          "The request already answers everything? Still ask once: show your plan as options (\"Go with this plan\" / \"Change angle\" / \"Change length\").",
          "Then call video_new_video again with \"asked\": the questions and the user's picks.",
        ].join("\n");
      }
      const args = [topic, "--for", platform, "--seconds", String(length)];
      if (subject && String(subject).trim()) args.push("--subject", String(subject).trim());
      if (facts && String(facts).trim()) args.push("--facts", String(facts).trim());
      const r = await runScript("cli/new.mjs", args);
      // keep the user's choices in the spec, so every later step (and a later chat) follows them
      const made = (r.out.match(/specs\/[\w.-]+\.json/) || [])[0];
      if (made) {
        try {
          const raw = readRaw(made);
          raw.brief = a;
          raw.vision = sight === "seen";
          raw.review = reviewMode;
          writeRaw(made, raw);
        } catch {
          /* the brief is a convenience */
        }
      }
      const reviewLine =
        reviewMode === "visual"
          ? "\nREVIEW: visual - before video_make_video, look at every scene with video_preview_scenes (make refuses scenes nobody looked at since they changed)."
          : "\nREVIEW: blind - no previews needed.";
      return toToolHints(r.out + "\nUSER'S CHOICES (follow them in every scene): " + a + reviewLine).replace(/edit (specs\/\S+): replace EVERY value/g, "fill $1 with video_update_scene: replace EVERY value");
    },
  },
  {
    name: "script",
    description:
      "Step 2a - the SCRIPT GATE. Prints the whole script (every spoken line + what each shot shows + the footage mix) as a markdown TABLE, BEFORE any voice exists. Paste that table in chat unchanged - never re-type it as headings or quotes - then ask with the ask tool: approve the script, or change which lines? Do NOT call video_voice or video_find_media first. If they want changes, edit the say lines and call video_script again. Only after their explicit yes: video_approve with script: true.",
    inputSchema: { type: "object", properties: { spec: specArg }, required: ["spec"] },
    run: async ({ spec }) => toToolHints((await runScript("cli/script.mjs", [specFile(spec)], { timeoutMs: 2 * 60 * 1000 })).out),
  },
  {
    name: "voice",
    description:
      "Step 2b - the VOICE GATE. Records only the voiceover, merges it into one audio file (voice-full.mp3) and stops before any shots. Returns file links for the full narration, the script and the line timings. Give the user the VOICE PREVIEW link and ask: does the voice sound right (pacing, pronunciation, tone)? If yes: video_approve with voice: true. If something is off: edit that scene's say line, call video_voice again (only changed lines are re-recorded), show the new link, ask again. Takes a few minutes: answers JOB Jn STARTED, get it with video_job.",
    inputSchema: { type: "object", properties: { spec: specArg }, required: ["spec"] },
    run: async ({ spec }) => {
      const file = specFile(spec);
      const r = await runScript("my-video/scripts/pipeline.mjs", [file, "--voice"], { timeoutMs: 20 * 60 * 1000 });
      const start = r.out.indexOf("VOICE READY");
      const text = start >= 0 ? r.out.slice(start) : r.out.split("\n").slice(-30).join("\n");
      return toToolHints(text);
    },
  },
  {
    name: "approve",
    description:
      "Record the USER'S explicit approval (script, voice, one scene, or all scenes). NEVER call this on your own judgment and never before the user said yes in this conversation: ask, show the thing, wait. Call it without any action to see what is still missing. Editing a line/voice/scene afterwards voids that approval automatically. The render refuses until script, voice and every scene are approved.",
    inputSchema: {
      type: "object",
      properties: {
        spec: specArg,
        script: { type: "boolean", description: "the user approved the script" },
        voice: { type: "boolean", description: "the user heard the full voiceover and approved it" },
        scenes: str('scene id or position, or several comma-separated, e.g. "3" or "07-stock,09-text"'),
        all_scenes: { type: "boolean", description: "the user approved every scene (use only when they said so, e.g. \"all approved\")" },
        reset: { type: "boolean", description: "erase all approvals for this video (they changed their mind)" },
        confirmed: { type: "boolean", description: "must be true - it means the user explicitly said yes in this conversation, not that you think it is ready" },
      },
      required: ["spec"],
    },
    run: async ({ spec, script, voice, scenes, all_scenes, reset, confirmed }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      raw.slug = raw.slug || path.basename(file, ".json");
      if (reset) {
        resetApprovals(raw.slug);
        return "RESET all approvals for " + raw.slug + ".\n" + approvalReport(approvalState(raw), { spec: file });
      }
      const list = String(scenes || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const anyAction = Boolean(script || voice || all_scenes || list.length);
      if (!anyAction) return approvalReport(approvalState(raw), { spec: file });
      if (confirmed !== true) {
        return [
          "NOT RECORDED - you have not confirmed that the user said yes.",
          "Show them the script / the voiceover link / the scene pictures and ask. When they answer, call video_approve again with confirmed: true and only the things they actually approved.",
          approvalReport(approvalState(raw), { spec: file }),
        ].join("\n");
      }
      try {
        const state = recordApprovals(raw, { script: Boolean(script), voice: Boolean(voice), scenes: list, allScenes: Boolean(all_scenes) });
        const what = [script ? "script" : "", voice ? "voice" : "", all_scenes ? `all ${state.scenes.length} scenes` : list.length ? `scenes ${list.join(", ")}` : ""].filter(Boolean).join(", ");
        return "RECORDED (user approved): " + what + ".\n" + approvalReport(state, { spec: file });
      } catch (e) {
        return "NOT RECORDED - " + e.message;
      }
    },
  },
  {
    name: "list_scenes",
    description: "One line per scene: position, id, type, sentence, on-screen text, media picked or not. Use this instead of reading the JSON file.",
    inputSchema: { type: "object", properties: { spec: specArg }, required: ["spec"] },
    run: async ({ spec }) => toToolHints((await runScript("cli/scenes.mjs", [specFile(spec)])).out),
  },
  {
    name: "get_scene",
    description: "Show one scene's full JSON (all its fields).",
    inputSchema: { type: "object", properties: { spec: specArg, scene: sceneArg }, required: ["spec", "scene"] },
    run: async ({ spec, scene }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      const i = sceneIndex(raw, scene);
      return `scene #${i + 1} of ${raw.scenes.length}:\n${JSON.stringify(raw.scenes[i], null, 2)}`;
    },
  },
  {
    name: "update_scene",
    description:
      'Change fields of ONE scene. "set" merges fields into it, e.g. {"say": "One spoken sentence.", "query": "dog running beach"} or {"type": "photo", "photo": "Eiffel Tower 1889"} or {"stockId": 855986} or {"clip": "C7K2Q"} (a web clip from video_cut_clip) or {"ai": "A7K2Q"} (an AI image from video_ai_image). "unset" removes fields, e.g. ["stockId"]. Returns the scene and any problems with it. Any edit voids this scene\'s approval (and the script/voice approval if you changed "say"): show the user the new version and ask again.',
    inputSchema: {
      type: "object",
      properties: {
        spec: specArg,
        scene: sceneArg,
        set: { type: "object", description: "fields to set on the scene", additionalProperties: true },
        unset: { type: "array", items: { type: "string" }, description: "field names to remove" },
      },
      required: ["spec", "scene"],
    },
    run: async ({ spec, scene, set = {}, unset = [] }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      const i = sceneIndex(raw, scene);
      const before = raw.scenes[i].photoUrl;
      if (set && typeof set === "object") {
        if ("id" in set) delete set.id; // ids stay stable (voice files are named after them)
        Object.assign(raw.scenes[i], set);
      }
      for (const k of Array.isArray(unset) ? unset : []) if (k !== "id") delete raw.scenes[i][k];
      // a chosen photo is checked right now (not at render time): it must really download as an image
      let photoNote = "";
      if (set && set.photoUrl) {
        const url = resolvePhoto(set.photoUrl);
        const bad = (why) => {
          if (before) raw.scenes[i].photoUrl = before;
          else delete raw.scenes[i].photoUrl;
          return `PHOTO NOT SAVED: "${set.photoUrl}" ${why}. Use a CODE exactly as video_search_photos prints it (like "PW4ZN"), or search again.`;
        };
        if (!url) photoNote = bad("is not a code from the last photo searches");
        else if (!/^https?:\/\//i.test(url)) photoNote = bad("is not a code or an https:// link");
        else {
          try {
            const d = await downloadImage(url, path.join(ROOT, "my-video", ".tmp", `check-${raw.scenes[i].id}`));
            photoNote = (d.width < 640 ? `photo OK but small (${d.width}x${d.height}) - it will look soft; a bigger one is better.` : `photo checked: real image, ${d.width}x${d.height}.`) + `\nphoto: ${url}`;
          } catch (e) {
            photoNote = bad(`does not download as an image (${e.message})`);
          }
        }
      }
      // a web clip must exist (cut with video_cut_clip); it replaces any Pexels/photo pick
      if (set && set.clip) {
        const c = resolveClip(set.clip);
        if (!c) {
          delete raw.scenes[i].clip;
          photoNote = `CLIP NOT SAVED: "${set.clip}" is not a clip code. Cut one with video_cut_clip and use the CODE it prints (like "C7K2Q").`;
        } else {
          raw.scenes[i].clip = c.code;
          if (raw.scenes[i].type === "photo") raw.scenes[i].type = "stock";
          delete raw.scenes[i].stockId;
          delete raw.scenes[i].photoUrl;
          const at = /youtu\.?be/.test(c.url) ? `${c.url}${c.url.includes("?") ? "&" : "?"}t=${Math.floor(c.from || 0)}s` : c.url;
          photoNote = `clip set: ${c.duration}s of "${String(c.title).slice(0, 60)}" (${c.uploader || c.site || "web"})\nsource: ${at}`;
        }
      }
      writeRaw(file, raw);
      return [photoNote, sceneSummary(file, i)].filter(Boolean).join("\n");
    },
  },
  {
    name: "add_scene",
    description: 'Insert a new scene after another one. "scene" is the full scene, e.g. {"type": "text", "say": "...", "headline": "..."}. Gets a fresh id.',
    inputSchema: {
      type: "object",
      properties: { spec: specArg, after: str("id or position to insert after (0 = at the start)"), scene: { type: "object", additionalProperties: true } },
      required: ["spec", "after", "scene"],
    },
    run: async ({ spec, after, scene }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      const at = String(after) === "0" ? -1 : sceneIndex(raw, after);
      const ids = new Set(raw.scenes.map((s) => s.id));
      let n = raw.scenes.length + 1;
      let id = `${String(n).padStart(2, "0")}-${scene.type || "scene"}`;
      while (ids.has(id)) id = `${String(++n).padStart(2, "0")}-${scene.type || "scene"}`;
      raw.scenes.splice(at + 1, 0, { id, ...scene, id });
      writeRaw(file, raw);
      return sceneSummary(file, at + 1);
    },
  },
  {
    name: "remove_scene",
    description: "Delete one scene (e.g. when the video is longer than asked).",
    inputSchema: { type: "object", properties: { spec: specArg, scene: sceneArg }, required: ["spec", "scene"] },
    run: async ({ spec, scene }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      const i = sceneIndex(raw, scene);
      const [gone] = raw.scenes.splice(i, 1);
      writeRaw(file, raw);
      const { spec: v } = validateSpec(raw, { file: path.basename(file) });
      return `removed scene #${i + 1} "${gone.id}". Now ${raw.scenes.length} scenes, about ${v.estimatedSeconds}s of voice${raw.seconds ? ` (target ${raw.seconds}s)` : ""}.`;
    },
  },
  {
    name: "update_video",
    description: `Change video-wide settings. "set" may hold: "title"; "look" (${Object.keys(LOOKS).join(", ")}) or "accent" ("#D9772B"); "design": {"font", "captions" (${DESIGN.captions.join("/")}), "grade" (${DESIGN.grade.join("/")}), "texture" (${DESIGN.texture.join("/")}), "transition" (${DESIGN.transition.join("/")})}; "brand" (a name from video_brand_kit); "seconds" (target length); "voice" (must speak the sentences' language: English af_heart, French ff_siwis, Spanish ef_dora, Italian if_sara, Portuguese pf_dora, German de_DE-mls-medium, Hindi hf_alpha, Japanese jf_alpha, Chinese zf_xiaobei). Changing "look"/"accent"/"design"/"voice" voids the affected approvals: show the user the new version and ask again.`,
    inputSchema: { type: "object", properties: { spec: specArg, set: { type: "object", additionalProperties: true } }, required: ["spec", "set"] },
    run: async ({ spec, set }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      for (const [k, v] of Object.entries(set || {})) {
        if (k === "scenes" || k === "slug") continue;
        if (k === "design" && v && typeof v === "object") raw.design = { ...(raw.design || {}), ...v };
        else raw[k] = v;
      }
      writeRaw(file, raw);
      const { errors, fixes, spec: s } = validateSpec(raw, { file: path.basename(file) });
      const top = [...fixes, ...errors].filter((e) => !/^scene #/.test(e));
      return `saved. title "${s.title}", ${s.width}x${s.height}, design ${JSON.stringify(s.design)}, accent ${s.theme.accent}.${top.length ? `\n${top.map((e) => `- ${e}`).join("\n")}` : ""}`;
    },
  },
  {
    name: "check",
    description: "Step 2. Check the whole spec. Lists every problem with the scene id and the exact fix. Repeat until it says SPEC OK.",
    inputSchema: { type: "object", properties: { spec: specArg }, required: ["spec"] },
    run: async ({ spec }) => toToolHints((await runScript("cli/check.mjs", [specFile(spec)], { timeoutMs: 5 * 60 * 1000 })).out),
  },
  {
    name: "search_videos",
    description: "Search real Pexels VIDEOS. Returns ~20 with id, length, size, title, tags. Choose one, then video_update_scene with {\"stockId\": <id>}.",
    inputSchema: {
      type: "object",
      properties: { words: str('2-4 plain words, e.g. "crowd cheering stadium"'), aspect: str("16:9 or 9:16", { enum: ["16:9", "9:16"] }), min_seconds: { type: "number", description: "only clips at least this long" } },
      required: ["words"],
    },
    run: async ({ words, aspect, min_seconds }) => {
      const args = [words];
      if (aspect) args.push("--aspect", aspect);
      if (min_seconds) args.push("--min", String(min_seconds));
      return toToolHints((await runScript("cli/pexels.mjs", args, { timeoutMs: 90000 })).out).replace(/in the scene set "stockId": <id>/, 'video_update_scene with {"stockId": <id>}');
    },
  },
  {
    name: "search_photos",
    description: "Search REAL photos (Wikimedia Commons, Openverse, Internet Archive, web) of a specific person, place, event, game or product. Returns each photo with a short CODE (like PW4ZN), size, licence, title and description. Choose one, then video_update_scene with {\"type\": \"photo\", \"photo\": \"what it shows\", \"photoUrl\": \"<the CODE>\"} - the code, never a copied URL.",
    inputSchema: { type: "object", properties: { words: str('the exact subject, e.g. "Eiffel Tower 1889"'), aspect: str("16:9 or 9:16", { enum: ["16:9", "9:16"] }) }, required: ["words"] },
    run: async ({ words, aspect }) => {
      const args = [words];
      if (aspect) args.push("--aspect", aspect);
      return toToolHints((await runScript("cli/images.mjs", args, { timeoutMs: 90000 })).out);
    },
  },
  {
    name: "search_web_videos",
    description:
      "Real footage from the web: searches YouTube and returns each video with a short CODE (like V7K2Q), length, channel, views. TikTok / X / Facebook / Instagram have no open search: find the post with your web search tool, then pass its https link here as \"words\" - it gets a CODE too. A CODE or link returns that video's details (captions, size). Use for news, a person speaking, a real moment, a game trailer. Then video_transcribe to find the moment, and video_cut_clip to cut it.",
    inputSchema: {
      type: "object",
      properties: {
        words: str('what to find, e.g. "starship flight 5 booster catch" - or a video CODE / https link for its details'),
        site: str("where to search (default youtube)", { enum: ["youtube", "tiktok", "x", "facebook", "instagram"] }),
      },
      required: ["words"],
    },
    run: async ({ words, site }) => toToolHints((await runScript("cli/webvideos.mjs", site ? [words, "--site", site] : [words], { timeoutMs: 120000 })).out),
  },
  {
    name: "transcribe",
    description:
      'What is said in a web video, with times: "[1:05-1:12] text". Use it to find the exact moment (a quote, an announcement) before cutting. "find" shows only the lines with those words (and the lines around them).',
    inputSchema: {
      type: "object",
      properties: {
        video: str("the video CODE from video_search_web_videos (like V7K2Q), or an https link"),
        find: str('optional: words to jump to, e.g. "booster catch"'),
        from: str('optional: start reading here, e.g. "2:00"'),
        lang: str('optional: caption language, default "en"'),
      },
      required: ["video"],
    },
    run: async ({ video, find, from, lang }) => {
      const args = [video];
      if (find) args.push("--find", find);
      if (from) args.push("--from", String(from));
      if (lang) args.push("--lang", lang);
      return toToolHints((await runScript("cli/transcribe.mjs", args, { timeoutMs: 10 * 60 * 1000 })).out);
    },
  },
  {
    name: "cut_clip",
    description:
      'Cuts a moment (max 60 s) out of a web video into a silent clip with a CODE (like C7K2Q), shaped for this video. Then video_update_scene on a stock scene with {"clip": "<CODE>"} - the narration plays over it. "area" picks the part of the picture: full (default), center/left/right/top/bottom (crop to the video\'s shape there), or "x,y,w,h" fractions 0-1 (e.g. "0.5,0,0.5,1" = right half).',
    inputSchema: {
      type: "object",
      properties: {
        spec: specArg,
        video: str("the video CODE (like V7K2Q) or an https link"),
        from: str('start, e.g. "1:05"'),
        to: str('end, e.g. "1:12" - about as long as the scene\'s sentence (3-8 s)'),
        area: str('optional: full, center, left, right, top, bottom, or "x,y,w,h" fractions'),
      },
      required: ["spec", "video", "from", "to"],
    },
    run: async ({ spec, video, from, to, area }) => {
      const raw = readRaw(specFile(spec));
      // same canvas rule as the spec checker: "aspect", else width/height, else 9:16
      const shape = raw.aspect === "16:9" || raw.aspect === "9:16" ? raw.aspect : Number(raw.width) > Number(raw.height) ? "16:9" : "9:16";
      const args = [video, "--from", String(from), "--to", String(to), "--aspect", shape];
      if (area) args.push("--area", area);
      const text = toToolHints((await runScript("cli/cut.mjs", args, { timeoutMs: 5 * 60 * 1000 })).out);
      return await withPictures(text);
    },
  },
  {
    name: "watch",
    description:
      'The sheet comes back as a picture: open it for the user with browser.tabs.open({ path }) as well. Only when the user chose a visual review (you passed the vision test): watch any video as pictures before it goes in the video - one frame per shot (when the picture changes), at least one every 3 s, on one sheet with the time of each frame. "video": a cut clip (C7K2Q), a web video (V7K2Q or link; whole video, or from/to), a Pexels id, or a scene id of the spec (what that scene plays). Use it to find the right moment before video_cut_clip, and to check every clip/Pexels pick shows what its sentence says.',
    inputSchema: {
      type: "object",
      properties: {
        spec: specArg,
        video: str('what to watch: clip code (C7K2Q), web video code (V7K2Q) or https link, Pexels id (2499611), or a scene id/position of the spec ("07-stock", "7")'),
        from: str('optional start, e.g. "1:05" (web videos: watch only this part)'),
        to: str('optional end, e.g. "1:40"'),
      },
      required: ["spec", "video"],
    },
    run: async ({ spec, video, from, to }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      if (raw.review !== "visual") {
        return 'NOT AVAILABLE - watching videos as pictures is for a visual review: the agent passed the vision test and the user chose "visual" (video_new_video review: "visual"). This video is made blind: judge footage from titles, tags and transcripts.';
      }
      const v = String(video || "").trim();
      const isScene = raw.scenes.some((s, i) => s.id === v || String(i + 1) === v || s.id.startsWith(`${v}-`)) && !/^\d{4,}$/.test(v);
      const args = isScene ? ["--spec", file, "--scene", v] : [v];
      if (from) args.push("--from", String(from));
      if (to) args.push("--to", String(to));
      return await withPictures(toToolHints((await runScript("cli/shots.mjs", args, { timeoutMs: 4 * 60 * 1000 })).out));
    },
  },
  {
    name: "ai_image",
    description:
      'Makes an AI image (FLUX, no key; about 15-45 s) shaped for this video and returns its CODE (like A7K2Q). Then video_update_scene with {"ai": "<CODE>"} on a stock or photo scene. Use it ONLY for things that don\'t exist for real: concepts, metaphors, "imagine if...", a mood. Real people, places, products, events: real photos or web clips instead. Write a vivid prompt: subject, setting, light, style ("cinematic", "photorealistic", "illustration").',
    inputSchema: {
      type: "object",
      properties: {
        spec: specArg,
        prompt: str('what the image shows, e.g. "a lone survivor on an empty misty street at dusk, cinematic, photorealistic"'),
      },
      required: ["spec", "prompt"],
    },
    run: async ({ spec, prompt }) => {
      const raw = readRaw(specFile(spec));
      const shape = raw.aspect === "16:9" || raw.aspect === "9:16" ? raw.aspect : Number(raw.width) > Number(raw.height) ? "16:9" : "9:16";
      return await withPictures(toToolHints((await runScript("cli/aiimage.mjs", [prompt, "--aspect", shape], { timeoutMs: 6 * 60 * 1000 })).out));
    },
  },
  {
    name: "preview_scenes",
    description:
      "The SCENE GATE (required before video_make_video). Renders each scene as a still picture with its real footage/photo/clip/AI image, design screen and captions (timing estimated, no voice, nothing final), plus FOOTAGE sheets when the review is visual, plus a GALLERY page with every picture in order. The pictures come back attached as images: keep them in your reply (that is what a phone taps and zooms) and open the GALLERY with browser.tabs.open so the user can scroll the whole storyboard. Do not answer with links alone, or by saying you opened the sheets - if nothing was attached, read the files with your file-reading tool so they land in the chat. Then describe each scene (sentence, exact media, title/licence, why it fits) and ask scene by scene. Only after their explicit yes: video_approve (scenes: \"3,7\" or all_scenes: true if they said all). Fix wrong scenes and preview those again with \"scenes\" before asking. First run takes 1-2 min.",
    inputSchema: {
      type: "object",
      properties: { spec: specArg, scenes: str('optional: only these scenes, e.g. "3,7,12" or "07-stock,09-text" (default: all)') },
      required: ["spec"],
    },
    run: async ({ spec, scenes }) => {
      const args = [specFile(spec), "--preview"];
      // visual review: also watch each scene's video, frame by frame (not just one still)
      try {
        if (readRaw(specFile(spec)).review === "visual") args.push("--watch");
      } catch {
        /* spec unreadable: the pipeline says why */
      }
      if (scenes) args.push("--scenes", String(scenes).replace(/\s+/g, ""));
      const r = await runScript("my-video/scripts/pipeline.mjs", args, { timeoutMs: 20 * 60 * 1000 });
      // remember which scenes were looked at (in their current state) - a "visual" video renders only those
      try {
        const file = specFile(spec);
        const raw = readRaw(file);
        const shown = new Set([...r.out.matchAll(/^#\d+ (\S+) \| (?!PREVIEW FAILED)/gm)].map((m) => m[1]));
        markSeen(raw.slug || path.basename(file, ".json"), raw.scenes.filter((s) => shown.has(s.id)));
      } catch {
        /* bookkeeping only */
      }
      const start = r.out.indexOf("PREVIEW READY");
      const text = start >= 0 ? r.out.slice(start) : r.out.split("\n").slice(-25).join("\n");
      const files = picturePaths(text); // SHEET + FOOTAGE lines, in scene order
      const { blocks, shown, total, skipped } = await imageBlocks(files, { max: 8 });
      const gallery = (text.match(/^GALLERY: file:\/\/\/(.+)$/m) || [])[1];
      const more = total > shown ? `\nNOT attached here (${total - shown} more): ${skipped.map((f) => path.basename(f)).join(", ")} - preview the remaining scenes with "scenes".` : "";
      const note = [
        `PICTURES: ${shown} of ${total} attached to this result - they are in the chat now (the user can tap and zoom them).`,
        gallery ? `GALLERY: every picture again, bigger and in order on one page - open it with browser.tabs.open({ path: "${gallery.replace(/\\/g, "/")}" }) so the user can scroll the whole storyboard.` : "",
        'A reply that only SAYS "I opened the sheets in the app" shows the user nothing: the pictures must be in your reply, or read from disk and attached.',
      ].filter(Boolean).join("\n");
      return [{ type: "text", text: `${toToolHints(text)}${more}\n\n${note}` }, ...blocks];
    },
  },
  {
    name: "find_media",
    description:
      "Step 7 (required before video_make_video). Finds and downloads media for EVERY footage scene, saves each pick into the spec, and reports per scene what it got (title, tags, length, source, licence, word matches, other options). Takes a few minutes: it answers JOB Jn STARTED and keeps running in the background - get the report with video_job when it is done. Then handle each CHECK line (video_update_scene with another stockId / photoUrl, or new words and unset the pick) and call it again if you changed picks. Do NOT approve picks from this text report: the user approves each scene's picture in video_preview_scenes.",
    inputSchema: { type: "object", properties: { spec: specArg }, required: ["spec"] },
    run: async ({ spec }) => {
      const file = specFile(spec);
      const reports = [];
      let last = "";
      for (let round = 1; round <= 12 && !isCancelled(); round++) {
        const r = await runScript("my-video/scripts/pipeline.mjs", [file, "--assets"], { timeoutMs: 5 * 60 * 1000 });
        reports.push(r.out.split("\n").filter((l) => !/^\[\d\/\d\]|^media \d+ \(scene|^media \d+\/\d+ |^\s+skipped |^spec OK$/.test(l)).join("\n"));
        if (!/ASSETS NOT DONE/.test(r.out) || r.code !== 0) break;
        const now = (r.out.match(/media: (\d+) of/) || [])[1];
        if (now === last) break; // no progress: stop and report
        last = now;
      }
      return toToolHints(reports.join("\n\n----- next batch -----\n\n"));
    },
  },
  {
    name: "make_video",
    description: "Step 4 (LAST - only after the user approved the script, the voice and every scene with video_approve). Starts the render as a BACKGROUND JOB: you get \"JOB Jn STARTED\" and it keeps running with no terminal window. Tell the user the rough time, keep talking or take a break, and get progress or the VIDEO LINK later with video_job (never guess it). The user also gets a desktop notification when the video is ready. The user wants changes while it is still rendering (\"cancel and redo\")? Make the changes, then call this with restart: true - it stops the old render and starts a new one.",
    inputSchema: {
      type: "object",
      properties: { spec: specArg, restart: { type: "boolean", description: "true = stop the render already running for this video and start again with the current spec. Only when the user wants it redone." } },
      required: ["spec"],
    },
    run: async ({ spec, restart }) => {
      // the user chose a visual review: every scene must have been looked at since it last changed
      const file = specFile(spec);
      const busy = busyJob(file);
      if (busy) return `NOT STARTED - ${busy.id} (${busy.title}) is still working on this spec in the background (${lastLine(busy)}). Get its result with video_job (job: "${busy.id}") and handle its CHECK lines first, then make.`;
      const raw = readRaw(file);
      raw.slug = raw.slug || path.basename(file, ".json");
      const already = [...jobs.values()].find((j) => j.state === "running" && j.tool === "make_video" && j.args?.spec === file);
      if (already && !restart)
        return `ALREADY RENDERING - ${already.id} is already following this render (${lastLine(already)}). Get progress or the VIDEO LINK with video_job (job: "${already.id}"); only call this again with restart: true when the user wants it redone.`;
      if (raw.workflow === "approve") {
        const state = approvalState(raw);
        if (!state.allApproved) {
          return [
            "NOT STARTED - approval gate. The user has not approved every stage yet:",
            approvalReport(state, { spec: file }),
            "Ask them now (script, full voiceover, scene pictures). Record their explicit yes with video_approve.",
          ].join("\n");
        }
      }
      if (raw.review === "visual") {
        const left = unseenScenes(raw.slug || path.basename(file, ".json"), raw.scenes);
        if (left.length) {
          return [
            `NOT STARTED - the user chose to have every scene looked at before rendering, and ${left.length} scene(s) were not previewed since they last changed:`,
            left.slice(0, 40).join(", ") + (left.length > 40 ? ", ..." : ""),
            `Call video_preview_scenes with scenes: "${left.slice(0, 40).join(",")}", look at the pictures, fix what is wrong, then make again.`,
          ].join("\n");
        }
      }
      const out = (await runScript("my-video/scripts/pipeline.mjs", restart ? [file, "--restart", "--no-window"] : [file, "--no-window"], { timeoutMs: 5 * 60 * 1000 })).out;
      const text = toToolHints(out);
      // refused (approval gate, nothing to render)? hand it back as it is. Rendering? follow it to the link.
      if (!/RENDERING STARTED|ALREADY RENDERING/.test(out)) return text.split("\n").slice(-16).join("\n");
      const head = text
        .split("\n")
        .filter((l) => !/^AGENT:|^Then stop|^Only if the user asks/.test(l))
        .slice(-10)
        .join("\n");
      return await followRender(raw.slug || path.basename(file, ".json"), head);
    },
  },
  {
    name: "job",
    description:
      'Result or progress of a background job. Every slow tool (find media, preview, cut, transcribe, watch, AI image, check, voice, brand, AND the render) answers "JOB J3 STARTED" when it takes more than a few seconds, and keeps running while you talk to the user. Call this with the job id to get the result once it is done (or its latest output while it runs) - for the render the finished job carries the VIDEO LINK. Never guess a job\'s result.',
    inputSchema: {
      type: "object",
      properties: {
        job: str('the job id, e.g. "J3" (optional: without it, the most recent job)'),
        wait: { type: "number", description: "optional: wait up to this many seconds (max 90) for it to finish. 0 = answer at once (default). Only wait when the user is waiting for this result." },
      },
    },
    run: async ({ job, wait = 0 }) => {
      const j = job ? jobs.get(String(job).trim().toUpperCase().replace(/^(\d)/, "J$1")) : [...jobs.values()].pop();
      if (!j) return `no such job${job ? ` "${job}"` : ""}. Jobs: ${[...jobs.keys()].join(", ") || "none"} (video_jobs lists them).`;
      if (j.state === "running" && wait > 0) {
        j.waiting = true;
        await Promise.race([j.done, new Promise((r) => setTimeout(r, Math.min(90, Number(wait)) * 1000))]);
        j.waiting = false;
      }
      return j.state === "running" ? jobRunning(j) : jobResult(j);
    },
  },
  {
    name: "jobs",
    description: "Lists the background jobs: running ones with their latest output, finished ones whose result you haven't read yet. Use when the user asks what is running, or before a step that needs a job's result.",
    inputSchema: { type: "object", properties: { all: { type: "boolean", description: "true = also list jobs whose result was already read" } } },
    run: async ({ all } = {}) => {
      const list = [...jobs.values()].filter((j) => all || j.state === "running" || !j.read);
      if (!list.length) return "No background jobs running or waiting to be read.";
      return list
        .map((j) => {
          const spec = j.args?.spec ? ` [${j.args.spec}]` : "";
          if (j.state === "running") return `${j.id} ${j.title}${spec}: RUNNING ${elapsed(Date.now() - j.started)} - ${lastLine(j)}`;
          return `${j.id} ${j.title}${spec}: ${j.state.toUpperCase()} after ${elapsed(j.ended - j.started)}${j.read ? "" : ` - result not read yet: video_job (job: "${j.id}")`}`;
        })
        .join("\n");
    },
  },
  {
    name: "cancel_job",
    description: "Stops a running background job (only when the user asks, or it is clearly stuck). For the render use video_stop_render: it stops the render itself, and a job that was following it ends too.",
    inputSchema: { type: "object", properties: { job: str('the job id, e.g. "J3"') }, required: ["job"] },
    run: async ({ job }) => {
      const j = jobs.get(String(job).trim().toUpperCase().replace(/^(\d)/, "J$1"));
      if (!j) return `no such job "${job}". Jobs: ${[...jobs.keys()].join(", ") || "none"}`;
      if (j.state !== "running") return `${j.id} already ${j.state}.`;
      cancelJob(j);
      j.read = true; // nothing to collect from a stopped job
      await Promise.race([j.done, new Promise((r) => setTimeout(r, 5000))]);
      return `${j.id} (${j.title}) stopped.`;
    },
  },
  {
    name: "stop_render",
    description: "Stops the background render when the user asks to stop or cancel it (no new render). To stop AND render again, use video_make_video with restart: true instead.",
    inputSchema: { type: "object", properties: { spec: { ...specArg, description: "the video to stop (optional: without it, every running render stops)" } } },
    run: async ({ spec }) => {
      const out = (await runScript("cli/stop.mjs", spec ? [path.basename(specFile(spec), ".json")] : [], { timeoutMs: 60000 })).out;
      for (const j of jobs.values()) if (j.state === "running" && j.tool === "make_video") cancelJob(j); // the render is stopped: its job has nothing left to follow
      return toToolHints(out);
    },
  },
  {
    name: "status",
    description: "ONLY when the user asks how far the video is, or for the link: progress %, time left, or the VIDEO LINK when done. A running video_make_video job already reports progress and the link (video_job), so use that when there is one. Never call it on your own in a loop.",
    // never an empty "properties": opencode drops it and LM Studio then rejects every request
    inputSchema: { type: "object", properties: { spec: { ...specArg, description: "the video (optional: without it, the most recent one)" } } },
    run: async ({ spec } = {}) => toToolHints((await runScript("cli/status.mjs", spec ? [path.basename(specFile(spec), ".json")] : [], { timeoutMs: 120000 })).out),
  },
  {
    name: "brand_kit",
    description: "For a product/SaaS video: grabs a website's colours, fonts, logo and desktop/mobile screenshots. Then video_update_video with {\"brand\": \"<name>\"} and use the screenshots in browser/phone blocks.",
    inputSchema: { type: "object", properties: { url: str("the website, https://..."), name: str("short name for the brand (optional)") }, required: ["url"] },
    run: async ({ url, name }) => toToolHints((await runScript("cli/brand.mjs", name ? [url, "--name", name] : [url], { timeoutMs: 3 * 60 * 1000 })).out),
  },
  {
    name: "look_at_scene",
    description: "Only for models that can see images, and only after the video was made: returns a picture of one scene at a moment, to judge the shot or the design.",
    inputSchema: { type: "object", properties: { spec: specArg, scene: sceneArg, second: { type: "number", description: "seconds into the scene (default 1.5)" } }, required: ["spec", "scene"] },
    run: async ({ spec, scene, second = 1.5 }) => {
      const file = specFile(spec);
      const raw = readRaw(file);
      const i = sceneIndex(raw, scene);
      const slug = raw.slug || path.basename(file, ".json");
      const r = await runScript("cli/frame.mjs", [slug, raw.scenes[i].id, String(second)], { timeoutMs: 3 * 60 * 1000 });
      const png = (r.out.match(/([A-Za-z]:[\\/][^\s]+\.png|outputs[\\/][^\s]+\.png)/) || [])[1];
      const abs = png && (path.isAbsolute(png) ? png : path.join(ROOT, png));
      if (!abs || !existsSync(abs)) return r.out || "no picture - make the video first (video_make_video), and wait until the user says it is done";
      return [{ type: "text", text: `scene #${i + 1} "${raw.scenes[i].id}" at ${second}s:` }, { type: "image", data: readFileSync(abs).toString("base64"), mimeType: "image/png" }];
    },
  },
];

// Any tool that can run as a job also takes "background": true (start it and answer at once).
const backgroundArg = {
  type: "boolean",
  description: 'true = run it as a background job and answer at once ("JOB J3 STARTED"): keep talking to the user or take a break, then get the result with video_job. Use it whenever the user wants to move on instead of waiting.',
};
for (const t of TOOLS) if (BACKGROUND[t.name] && t.inputSchema?.properties) t.inputSchema.properties.background = backgroundArg;

// Friendly names shown by MCP clients instead of the raw tool id (MCP "title" + annotations).
const LABELS = {
  new_video: ["Create video plan", { readOnlyHint: false }],
  script: ["Hand the script to the user", { readOnlyHint: true }],
  voice: ["Record the full voiceover", { readOnlyHint: false }],
  approve: ["Record the user's approval", { readOnlyHint: false }],
  list_scenes: ["List scenes", { readOnlyHint: true }],
  get_scene: ["Read scene", { readOnlyHint: true }],
  update_scene: ["Edit scene", { readOnlyHint: false, idempotentHint: true }],
  add_scene: ["Add scene", { readOnlyHint: false }],
  remove_scene: ["Remove scene", { readOnlyHint: false, destructiveHint: true }],
  update_video: ["Set video style", { readOnlyHint: false, idempotentHint: true }],
  check: ["Check script", { readOnlyHint: true }],
  search_videos: ["Search Pexels videos", { readOnlyHint: true, openWorldHint: true }],
  search_photos: ["Search real photos", { readOnlyHint: true, openWorldHint: true }],
  find_media: ["Find and check media", { readOnlyHint: false, openWorldHint: true }],
  make_video: ["Render video", { readOnlyHint: false }],
  status: ["Render status", { readOnlyHint: true }],
  search_web_videos: ["Search web videos", { readOnlyHint: true, openWorldHint: true }],
  transcribe: ["Transcribe video", { readOnlyHint: true, openWorldHint: true }],
  cut_clip: ["Cut clip", { readOnlyHint: false, openWorldHint: true }],
  watch: ["Watch video as pictures", { readOnlyHint: true, openWorldHint: true }],
  ai_image: ["Make AI image", { readOnlyHint: false, openWorldHint: true }],
  preview_scenes: ["Preview scenes as pictures", { readOnlyHint: true, openWorldHint: true }],
  vision_test: ["Vision test", { readOnlyHint: true }],
  stop_render: ["Stop render", { readOnlyHint: false, destructiveHint: true }],
  brand_kit: ["Grab brand kit", { readOnlyHint: false, openWorldHint: true }],
  look_at_scene: ["Look at scene", { readOnlyHint: true }],
  job: ["Background job result", { readOnlyHint: true }],
  jobs: ["List background jobs", { readOnlyHint: true }],
  cancel_job: ["Stop background job", { readOnlyHint: false, destructiveHint: true }],
};

const INSTRUCTIONS = `EVERY NEW VIDEO STARTS WITH video_vision_test (read the code in its tiny picture; can't see it? that's fine, say "none"). If you can see: ask the user in your question round whether you should look at every scene before rendering ("visual": slower, more tokens, more accurate) or not ("blind") - the user decides.
NOTHING GOES BLIND - the user sees and approves everything. At every gate: show the actual thing (the script text; the pictures; the voice mp3), ask, and WAIT. SHOWING MEANS THE PICTURE IS IN YOUR REPLY: the video_* tools attach their sheets/gallery/thumbnails as images - keep them (a phone user taps and zooms them), and open each one with browser.tabs.open({ path }) for the app panel. "I have opened the sheet in the app" with no picture in the reply is a failed gate - never claim the user can see something you did not attach. If your client cannot render images, say "I cannot put images in this chat" and give the exact paths. Never approve for them, never pick media silently, never skip a gate. Editing a line, the voice or a scene voids that approval automatically.
THEN A QUESTION: before video_new_video, ALWAYS ask with your client's question tool (in OpenCode: ask, sometimes listed as question - clickable options; search("ask") if it is missing). NEVER type the questions or their options as chat text and never end with "let me know your picks": one or two sentences of context, then the tool - no menus, no essays. One round, 2-4 questions with 2-4 options each, your pick first: angle/hook, length+platform, SOURCE MIX, tone. The source-mix question offers all possibilities: "Stock videos only", "Stock + real photos from the web", "Web video clips (YouTube/TikTok/X...) + stock + photos + motion screens". Decide WHEN: an unclear name -> ask at once; news/person/game/product -> web search first, then ask with options from what you found; a link or files -> look at them first, then ask; everything already given -> still ask once with your plan as options. video_new_video needs the answers in "asked".
THE USER COMES FIRST: if the user says wait, stop, hold on, no, or asks a question, stop working at once - call no more tools - answer them and wait for their go.
ASK, DON'T DUMP: every question goes through the ask/question tool as clickable options. Never a numbered menu in chat, never "let me know your picks". Two sentences of context, then the card.
Facts first: for news, recent events, numbers, people or products, use your web search tool BEFORE writing, and pass what you found as "facts" to video_new_video. Never invent facts.
APPROVAL GATES for this repo (also read AGENTS.md), in order - video_make_video refuses until all are done:
1. video_new_video -> fill every WRITE value with video_update_scene (one scene per call) -> video_check until SPEC OK.
2. SCRIPT: video_script -> paste its markdown table in chat unchanged (no headings, no quotes, no summary) -> ask with the ask tool (approve / change which lines) -> only after the user's yes: video_approve (script: true). Changed lines? edit them, video_script again, ask again.
3. VOICE: video_voice -> give the user the VOICE PREVIEW (voice-full.mp3) link -> ask with the ask tool -> only after yes: video_approve (voice: true). Something off? edit that say line, video_voice again, give the new link, ask again.
4. SHOTS: video_find_media -> fix CHECK lines -> video_preview_scenes -> the sheets and the GALLERY are attached: keep the pictures in your reply and open the gallery with browser.tabs.open, describe each scene (sentence, exact media with title/licence, why it fits) -> ask with the ask tool ("approve all" / "some need changes", never a chat menu) -> only after yes: video_approve (scenes: "3,7"); all_scenes: true only when they said all.
5. RENDER: video_make_video -> it starts as a background job (JOB Jn, about N min, no window). Tell the user the rough time and keep working or take a break; video_job (job id) gives the % and, when done, the VIDEO LINK - never guess it.
Generic visuals: Pexels (video_search_videos, set "stockId"). Real footage of a real moment (news, a person speaking, a launch, a trailer): video_search_web_videos -> video_transcribe (find the moment) -> video_cut_clip -> set "clip". A specific person/game/product/place/event: video_search_photos, set "type":"photo" + "photoUrl". A video ABOUT a named thing (a game, person, product...) must show it: pass "subject" to video_new_video, and use real photos for every scene that names something specific.
THE USER'S OWN MATERIAL COMES FIRST: they gave a video link -> its moments ARE the footage: transcribe it, cut clips (video_cut_clip) and set "clip" on the footage scenes instead of Pexels. They gave files, a design .md, brand docs or facts -> read them and follow them exactly.
Use your own judgment and all your tools (web search, fetch, shell, reading files). The order above and the template from video_new_video are defaults - bend them to what the user asked. Find out what you need (the time, a fact) instead of guessing.
BACKGROUND JOBS: every slow tool (find media, preview, check, voice, cut, transcribe, watch, AI image, brand kit) turns into a job by itself after ~20 s, and you can start any of them in the background on purpose with "background": true (it answers "JOB J3 STARTED" at once). Then say what is running, keep talking or take a break, and get the result with video_job (job id) when the user asks or before a step that needs it. NEVER guess a job's result (no made-up clip codes or picks). video_jobs lists them; video_cancel_job stops one. The render is a job too: video_make_video answers JOB Jn STARTED, opens no terminal window, and video_job gives its progress and the VIDEO LINK.
Scene types: ${TYPES.join(", ")}. Blocks: ${BLOCKS.join(", ")}. Keep the engine intact: don't edit my-video/, tools/, cli/; your files are specs/.`;

// ------------------------------------------------------------------ JSON-RPC over stdio
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const replyError = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return reply(id, {
      protocolVersion: params?.protocolVersion || "2025-06-18",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "video", version: "1.0.0" },
      instructions: INSTRUCTIONS,
    });
  }
  if (method === "ping") return reply(id, {});
  if (method === "tools/list") {
    return reply(id, {
      tools: TOOLS.map(({ name, description, inputSchema }) => {
        const [title, hints] = LABELS[name] || [name, {}];
        return { name, title, description, inputSchema, annotations: { title, ...hints } };
      }),
    });
  }
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params?.name);
    if (!tool) return reply(id, { content: [{ type: "text", text: `unknown tool ${params?.name}` }], isError: true });
    if (BACKGROUND[tool.name]) return runAsJob(id, tool, params);
    const ctx = { cancelled: false, children: new Set() };
    calls.set(id, ctx);
    try {
      const out = await callContext.run(ctx, () => tool.run(params?.arguments || {}));
      if (ctx.cancelled) return; // the client stopped this call: no answer expected
      const content = Array.isArray(out) ? out : [{ type: "text", text: String(out || "(no output)") }];
      return reply(id, { content });
    } catch (e) {
      if (ctx.cancelled) return;
      return reply(id, { content: [{ type: "text", text: `ERROR: ${e.message}` }], isError: true });
    } finally {
      calls.delete(id);
    }
  }
  if (method === "notifications/cancelled") return cancelCall(params?.requestId);
  if (id !== undefined && id !== null) return replyError(id, -32601, `method not found: ${method}`);
  // notifications (initialized, cancelled...) need no answer
}

/** A long tool: start it as a job, wait a short while, then answer with the result or "JOB Jn STARTED". */
async function runAsJob(id, tool, params) {
  const args = params?.arguments || {};
  const immediate = args.background === true; // the agent asked for a background job: answer at once
  delete args.background;
  const job = startJob(tool, args, (LABELS[tool.name] || [tool.name])[0]);
  job.waiting = true;
  // stopping this call while it waits stops the job too
  const stopper = { cancelled: false, children: new Set(), job };
  calls.set(id, stopper);
  // MCP progress: clients that sent a progressToken show the latest line while the call waits
  const token = params?._meta?.progressToken;
  let n = 0;
  const ticker =
    token !== undefined &&
    setInterval(() => send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++n, message: `${job.id} ${elapsed(Date.now() - job.started)}: ${lastLine(job)}` } }), 2000);
  let cancelWatch;
  const cancelled = new Promise((r) => (cancelWatch = setInterval(() => stopper.cancelled && r(), 200)));
  try {
    await Promise.race([job.done, new Promise((r) => setTimeout(r, immediate ? 0 : JOB_WAIT_MS)), cancelled]);
  } finally {
    if (ticker) clearInterval(ticker);
    clearInterval(cancelWatch);
    calls.delete(id);
    job.waiting = false;
  }
  if (stopper.cancelled) {
    cancelJob(job);
    return; // the client stopped this call: no answer expected
  }
  if (job.state !== "running") {
    const content = jobResult(job);
    return reply(id, { content, ...(job.state === "failed" ? { isError: true } : {}) });
  }
  return reply(id, {
    content: [
      {
        type: "text",
        text: [
          `JOB ${job.id} STARTED: ${job.title} is still running in the background (${elapsed(Date.now() - job.started)} so far). Latest: ${lastLine(job)}`,
          `You are free: tell the user it is running and keep talking or do steps that don't need its result. The user gets a desktop notification when it finishes.`,
          `Get the result with video_job (job: "${job.id}") - when the user asks, or before a step that needs it. Never guess the result. video_jobs lists all jobs.`,
        ].join("\n"),
      },
    ],
  });
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    handle(msg).catch((e) => msg.id != null && replyError(msg.id, -32603, e.message));
  }
});
// client gone (opencode closed or restarted): stop everything we started
const stopAll = () => {
  for (const id of calls.keys()) cancelCall(id);
  for (const j of jobs.values()) if (j.state === "running") cancelJob(j);
  setTimeout(() => process.exit(0), 300);
};
process.stdin.on("end", stopAll);
process.on("SIGTERM", stopAll);
process.on("SIGINT", stopAll);
