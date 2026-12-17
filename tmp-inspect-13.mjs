import { launch } from "./cli/lib/cdp.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const file = pathToFileURL(path.resolve("my-video/.tmp/lint-m2w-mail2win-13-end.html")).href;
const b = await launch({ width: 1080, height: 1920 });
try {
  await b.navigate(file);
  await b.eval("document.fonts.ready.then(() => true)");
  const out = await b.eval(`(() => {
    const host = document.getElementById('host');
    const root = host.shadowRoot;
    window.__check(2.0);
    const info = {};
    for (const sel of ['.logo', '.tag', '.meta']) {
      const el = root.querySelector(sel);
      if (!el) { info[sel] = 'MISSING'; continue; }
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      info[sel] = { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), opacity: cs.opacity, color: cs.color, text: (el.textContent||'').trim().slice(0,50) };
    }
    return info;
  })()`);
  console.log(JSON.stringify(out, null, 2));
} finally {
  b.close();
}
