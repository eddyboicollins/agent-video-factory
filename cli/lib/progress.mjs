// Progress + time-left tracking for `npm run make`.
// Writes outputs/<slug>/progress.json (read by `npm run status`) and prints
// "PROGRESS 45% | about 2 min left | voice 12/27" lines while it runs.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const fmtLeft = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) return "estimating";
  if (sec < 45) return "less than a minute left";
  const m = Math.round(sec / 60);
  return m <= 1 ? "about 1 min left" : `about ${m} min left`;
};

/** Clickable link for a local file (spaces and backslashes handled). */
export const fileLink = (file) => pathToFileURL(file).href;

/**
 * budgets: rough seconds per stage, e.g. { pexels: 20, voice: 60, trim: 2, render: 90, verify: 5 }.
 * Stage order = object key order.
 */
export function createProgress(outDir, slug, budgets) {
  const file = path.join(outDir, "progress.json");
  const stages = Object.keys(budgets);
  const total = Object.values(budgets).reduce((a, b) => a + b, 0) || 1;
  const frac = Object.fromEntries(stages.map((s) => [s, 0]));
  const started = Date.now();
  let lastPrint = 0;
  let lastPct = -1;
  let state = { slug, status: "running", percent: 0, etaSeconds: null, step: stages[0], detail: "", startedAt: new Date(started).toISOString() };

  const write = () => {
    state.updatedAt = new Date().toISOString();
    try {
      writeFileSync(file, JSON.stringify(state, null, 2));
    } catch {
      /* output folder not ready yet */
    }
  };

  const compute = () => {
    const doneBudget = stages.reduce((n, s) => n + budgets[s] * frac[s], 0);
    const pct = Math.min(99, Math.floor((doneBudget / total) * 100));
    const elapsed = (Date.now() - started) / 1000;
    // scale the remaining budget by how fast we've actually been going
    const speed = doneBudget > 10 ? Math.min(4, Math.max(0.3, elapsed / doneBudget)) : 1;
    const eta = Math.max(0, (total - doneBudget) * speed);
    return { pct, eta };
  };

  return {
    /** stage progress 0..1 plus a short human label like "voice 12/27" */
    set(stage, value, detail = "") {
      if (!(stage in frac)) return;
      frac[stage] = Math.max(frac[stage], Math.min(1, value));
      for (const s of stages.slice(0, stages.indexOf(stage))) frac[s] = 1;
      const { pct, eta } = compute();
      state = { ...state, percent: pct, etaSeconds: Math.round(eta), step: stage, detail: detail || stage };
      write();
      const now = Date.now();
      if (pct !== lastPct && (now - lastPrint > 8000 || pct - lastPct >= 10 || value >= 1)) {
        lastPrint = now;
        lastPct = pct;
        console.log(`PROGRESS ${pct}% | ${fmtLeft(eta)} | ${state.detail}`);
      }
    },
    done(video, pass) {
      state = { ...state, status: pass ? "done" : "failed", percent: 100, etaSeconds: 0, step: "done", detail: pass ? "verify passed" : "verify failed", video, link: fileLink(video) };
      write();
    },
    fail(reason) {
      state = { ...state, status: "failed", detail: reason };
      write();
    },
  };
}
