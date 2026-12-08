// User approvals: script, voice and every scene.
//
// Nothing is rendered on an agent's word alone. Each approval is stored with a
// fingerprint of what the user actually approved. Editing that thing (a spoken
// line, the voice, a scene, its media, the look) changes the fingerprint, so the
// old approval stops counting and the agent has to show the new version and ask
// again. Approvals live in outputs/<slug>/approvals.json (per video, not in git).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { OUTPUTS } from "./paths.mjs";

const stable = (v) => {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v)
        .filter((k) => v[k] !== undefined)
        .sort()
        .map((k) => [k, stable(v[k])]),
    );
  }
  return v;
};

/** Short stable fingerprint of any JSON value (key order does not matter). */
export const fingerprint = (value) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex").slice(0, 16);

export const approvalsPath = (slug) => path.join(OUTPUTS, String(slug || "").trim() || "_unknown", "approvals.json");

export function loadApprovals(slug) {
  const file = approvalsPath(slug);
  try {
    const raw = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveApprovals(slug, data) {
  const file = approvalsPath(slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...data, version: 1, updatedAt: new Date().toISOString() }, null, 2) + "\n");
}

const scenesOf = (raw) => (Array.isArray(raw?.scenes) ? raw.scenes : []);

/** What the user approves as "the script": the narration, scene by scene. */
const scriptPayload = (raw) => ({
  title: raw?.title || "",
  lines: scenesOf(raw).map((s) => ({ id: s.id, say: s.say })),
});

/** What the user hears: the exact lines, voice and speed. */
const voicePayload = (raw) => ({
  voice: raw?.voice || "",
  speed: raw?.speed ?? 1,
  lang: raw?.lang || "",
  lines: scenesOf(raw).map((s) => ({ id: s.id, say: s.say })),
});

/** What the user sees for one scene: everything that changes the picture or the words. */
const scenePayload = (raw, scene) => ({
  canvas: { width: raw?.width, height: raw?.height, aspect: raw?.aspect },
  look: raw?.look,
  accent: raw?.accent,
  design: raw?.design,
  brand: raw?.brand,
  subject: raw?.subject,
  scene,
});

export const scriptFingerprint = (raw) => fingerprint(scriptPayload(raw));
export const voiceFingerprint = (raw) => fingerprint(voicePayload(raw));
export const sceneFingerprint = (raw, scene) => fingerprint(scenePayload(raw, scene));

const approved = (saved, hash) => Boolean(saved && saved.hash === hash);

/**
 * Current state for a spec: which approvals still match the spec, what is missing.
 * Editing a line/scene invalidates only the approvals whose fingerprint changed.
 */
export function approvalState(raw) {
  const slug = String(raw?.slug || "").trim() || "_unknown";
  const data = loadApprovals(slug);
  const sh = scriptFingerprint(raw);
  const vh = voiceFingerprint(raw);
  const script = { hash: sh, approved: approved(data.script, sh), at: approved(data.script, sh) ? data.script.at : null };
  const voice = { hash: vh, approved: approved(data.voice, vh), at: approved(data.voice, vh) ? data.voice.at : null };
  const scenes = scenesOf(raw).map((scene, i) => {
    const hash = sceneFingerprint(raw, scene);
    const ok = approved(data.scenes?.[scene.id], hash);
    return { i: i + 1, id: scene.id, hash, approved: ok, at: ok ? data.scenes[scene.id].at : null };
  });
  const missing = [
    ...(script.approved ? [] : [{ kind: "script" }]),
    ...(voice.approved ? [] : [{ kind: "voice" }]),
    ...scenes.filter((s) => !s.approved).map((s) => ({ kind: "scene", id: s.id, i: s.i })),
  ];
  return { slug, script, voice, scenes, missing, allApproved: missing.length === 0 };
}

/** Find a scene by exact id ("07-stock"), position ("7" or "#7"), or id prefix ("7"). */
export function findScene(raw, wanted) {
  const scenes = scenesOf(raw);
  const w = String(wanted ?? "").trim();
  if (!w) return -1;
  const byId = scenes.findIndex((s) => String(s.id) === w);
  if (byId >= 0) return byId;
  const n = Number(w.replace(/^#/, ""));
  if (Number.isInteger(n) && n >= 1 && n <= scenes.length) return n - 1;
  return scenes.findIndex((s) => String(s.id).startsWith(`${w}-`) || String(s.id) === w);
}

/**
 * Record approvals. Only call after the user said yes in this conversation.
 * scenes: array of ids/positions, or allScenes: true.
 */
export function approve(raw, { script = false, voice = false, scenes = [], allScenes = false } = {}) {
  const slug = String(raw?.slug || "").trim() || "_unknown";
  const at = new Date().toISOString();
  const data = loadApprovals(slug);
  data.scenes = data.scenes && typeof data.scenes === "object" ? data.scenes : {};
  if (script) data.script = { hash: scriptFingerprint(raw), at };
  if (voice) data.voice = { hash: voiceFingerprint(raw), at };
  const wanted = allScenes ? scenesOf(raw).map((s) => s.id) : scenes;
  for (const w of wanted) {
    const i = findScene(raw, w);
    if (i < 0) throw new Error(`no scene "${w}" in ${slug}. Use its id ("07-stock") or position ("7").`);
    const scene = scenesOf(raw)[i];
    data.scenes[scene.id] = { hash: sceneFingerprint(raw, scene), at };
  }
  saveApprovals(slug, data);
  return approvalState(raw);
}

export function resetApprovals(slug) {
  const file = approvalsPath(slug);
  if (existsSync(file)) rmSync(file, { force: true });
}

const nextSteps = (state, spec) => {
  const steps = [];
  if (!state.script.approved) steps.push(`script: npm run script -- ${spec}  -> show it, ask, then npm run approve -- ${spec} --script`);
  if (!state.voice.approved) steps.push(`voice: npm run voice -- ${spec}  -> give the user the link, then npm run approve -- ${spec} --voice`);
  if (state.scenes.some((s) => !s.approved)) steps.push(`scenes: preview them, ask scene by scene, then npm run approve -- ${spec} --scene <id>`);
  return steps;
};

/** Plain-text approval status for the CLI and MCP tools. */
export function approvalReport(state, { spec = "specs/<slug>.json" } = {}) {
  const line = (ok, at) => (ok ? `APPROVED${at ? ` ${String(at).slice(0, 16).replace("T", " ")}` : ""}` : "MISSING");
  const missingScenes = state.scenes.filter((s) => !s.approved);
  const done = state.scenes.length - missingScenes.length;
  const out = [
    `APPROVALS - ${spec}`,
    `  script  ${line(state.script.approved, state.script.at)}`,
    `  voice   ${line(state.voice.approved, state.voice.at)}`,
    `  scenes  ${done}/${state.scenes.length} approved`,
  ];
  if (missingScenes.length) {
    const ids = missingScenes.map((s) => `#${s.i} ${s.id}`);
    out.push(`  waiting: ${ids.slice(0, 30).join(", ")}${ids.length > 30 ? `, ... (${ids.length} total)` : ""}`);
  }
  if (state.allApproved) {
    out.push("  ALL APPROVED - safe to render.");
  } else {
    out.push("", "Nothing is rendered until the user approved each missing item.", "next:");
    for (const s of nextSteps(state, spec)) out.push(`  - ${s}`);
  }
  return out.join("\n");
}
