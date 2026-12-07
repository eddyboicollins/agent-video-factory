import React from "react";
import { AbsoluteFill, Easing, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { SceneSpec, VideoSpec } from "./types";

/**
 * Ready-made animated blocks. A cheap model only fills plain data
 * ("items", "plans", "bars", "text"...) and the motion design is done here.
 * Everything stays in the top ~62% of the frame so captions never cover it.
 */
export const BLOCKS = ["browser", "phone", "features", "pricing", "toast", "search", "chart", "testimonial", "kinetic", "list", "timeline", "stats"] as const;

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = Easing.bezier(0.2, 0.8, 0.2, 1);
const back = Easing.out(Easing.back(1.4));
const isVideo = (src?: string) => Boolean(src && /\.(mp4|mov|webm|m4v)$/i.test(src));

type P = { scene: SceneSpec; spec: VideoSpec; fg: string; muted: string; accent: string; surface: string; hairline: string };

const useLayout = () => {
  const { width, height } = useVideoConfig();
  const base = Math.min(width, height);
  const vertical = height > width;
  const pad = Math.round(width * 0.07);
  // safe stage: above the caption band
  const top = Math.round(height * (vertical ? 0.12 : 0.1));
  const stageH = Math.round(height * (vertical ? 0.52 : 0.56));
  // landscape frames are wide: blocks are drawn a bit bigger there so they fill the screen
  return { width, height, base, vertical, pad, top, stageH, u: (base / 1080) * (vertical ? 1 : 1.25) };
};

const Media: React.FC<{ src?: string; style?: React.CSSProperties }> = ({ src, style }) => {
  if (!src) return <div style={{ ...style, background: "rgba(255,255,255,0.06)" }} />;
  const s = staticFile(src);
  return isVideo(src) ? (
    <OffthreadVideo muted src={s} style={{ objectFit: "cover", ...style }} />
  ) : (
    <Img src={s} style={{ objectFit: "cover", objectPosition: "top", ...style }} />
  );
};

const Stage: React.FC<{ children: React.ReactNode; align?: "center" | "start" }> = ({ children, align = "center" }) => {
  const { pad, top, stageH } = useLayout();
  return (
    <div style={{ position: "absolute", left: pad, right: pad, top, height: stageH, display: "flex", flexDirection: "column", justifyContent: align === "center" ? "center" : "flex-start" }}>
      {children}
    </div>
  );
};

const Title: React.FC<{ text?: string; fg: string; accent: string; kicker?: string }> = ({ text, fg, accent, kicker }) => {
  const frame = useCurrentFrame();
  const { u } = useLayout();
  if (!text && !kicker) return null;
  const p = interpolate(frame, [0, 14], [0, 1], { ...clamp, easing: ease });
  return (
    <div style={{ marginBottom: 28 * u, opacity: p, transform: `translateY(${(1 - p) * 20}px)` }}>
      {kicker ? <div style={{ color: accent, fontSize: 30 * u, fontWeight: 600, marginBottom: 10 * u }}>{kicker}</div> : null}
      {text ? <div style={{ color: fg, fontSize: 64 * u, fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.05 }}>{text}</div> : null}
    </div>
  );
};

// ------------------------------------------------------------ browser
const Browser: React.FC<P> = ({ scene, fg, muted, accent, surface, hairline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { u, stageH } = useLayout();
  const t = frame / fps;
  const dur = scene.durationInFrames / fps;
  const inP = interpolate(frame, [0, 18], [0, 1], { ...clamp, easing: ease });
  const scroll = interpolate(t, [0.6, dur], [0, 1], clamp);
  const clicks = (scene.clicks ?? []).map((c) => ({ x: c.x ?? 0.5, y: c.y ?? 0.5, at: c.at ?? 1 }));
  let cx = 0.5;
  let cy = 1.1;
  let ripple = 0;
  for (let i = 0; i < clicks.length; i++) {
    const c = clicks[i];
    const prev = i === 0 ? { x: 0.62, y: 1.1, at: Math.max(0, c.at - 0.9) } : clicks[i - 1];
    const k = interpolate(t, [Math.max(prev.at, c.at - 0.7), c.at], [0, 1], { ...clamp, easing: ease });
    if (t >= Math.max(prev.at, c.at - 0.7)) {
      cx = prev.x + (c.x - prev.x) * k;
      cy = prev.y + (c.y - prev.y) * k;
    }
    if (t >= c.at && t < c.at + 0.5) ripple = (t - c.at) / 0.5;
  }
  const bodyH = stageH * 0.86;
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ borderRadius: 18 * u, overflow: "hidden", background: surface, border: `1px solid ${hairline}`, boxShadow: "0 40px 100px rgba(0,0,0,0.5)", opacity: inP, transform: `translateY(${(1 - inP) * 60}px) scale(${0.94 + inP * 0.06})` }}>
        <div style={{ height: 52 * u, display: "flex", alignItems: "center", gap: 10 * u, padding: `0 ${20 * u}px`, borderBottom: `1px solid ${hairline}` }}>
          {["#ff5f57", "#febc2e", "#28c840"].map((c) => (
            <span key={c} style={{ width: 14 * u, height: 14 * u, borderRadius: "50%", background: c, opacity: 0.85 }} />
          ))}
          <div style={{ marginLeft: 16 * u, flex: 1, height: 30 * u, borderRadius: 8 * u, background: "rgba(255,255,255,0.06)", color: muted, fontSize: 18 * u, display: "flex", alignItems: "center", padding: `0 ${14 * u}px` }}>{scene.url ?? ""}</div>
        </div>
        {/* the window takes the screenshot's own shape (no empty band); very tall shots are capped and scroll */}
        <div
          style={{
            position: "relative",
            overflow: "hidden",
            ...(scene.mediaAspect && !isVideo(scene.src)
              ? { aspectRatio: String(Math.max(scene.mediaAspect, 0.75)), maxHeight: bodyH - 52 * u }
              : { height: bodyH - 52 * u }),
          }}
        >
          {isVideo(scene.src) ? (
            <Media src={scene.src} style={{ width: "100%", height: "100%" }} />
          ) : (
            // full width, never cropped at the sides; tall screenshots scroll slowly
            <Media
              src={scene.src}
              style={{
                width: "100%",
                height: "auto",
                objectFit: "contain",
                // only shots taller than the window scroll; others fit exactly
                transform: (scene.mediaAspect ?? 1) < 0.75 ? `translateY(-${scroll * 18}%)` : `scale(${1 + scroll * 0.04})`,
                transformOrigin: "50% 0%",
              }}
            />
          )}
          {clicks.length ? (
            <>
              <div style={{ position: "absolute", left: `${cx * 100}%`, top: `${cy * 100}%`, width: 70 * u * (0.4 + ripple), height: 70 * u * (0.4 + ripple), marginLeft: -35 * u * (0.4 + ripple), marginTop: -35 * u * (0.4 + ripple), borderRadius: "50%", border: `3px solid ${accent}`, opacity: ripple ? 1 - ripple : 0 }} />
              <svg viewBox="0 0 24 24" style={{ position: "absolute", left: `${cx * 100}%`, top: `${cy * 100}%`, width: 38 * u, height: 38 * u, filter: "drop-shadow(0 4px 8px rgba(0,0,0,0.5))" }}>
                <path d="M3 2l7 19 2.5-7.5L20 11z" fill="#fff" stroke="#111" strokeWidth="1.2" />
              </svg>
            </>
          ) : null}
        </div>
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ phone
const Phone: React.FC<P> = ({ scene, fg, accent, hairline }) => {
  const frame = useCurrentFrame();
  const { u, stageH, vertical } = useLayout();
  const inP = interpolate(frame, [0, 20], [0, 1], { ...clamp, easing: back });
  const float = Math.sin(frame / 22) * 8 * u;
  const h = stageH * (vertical ? 0.95 : 0.98);
  const w = h * 0.49;
  return (
    <Stage>
      <div style={{ display: "flex", alignItems: "center", gap: 60 * u, justifyContent: "center", flexDirection: vertical ? "column" : "row" }}>
        {!vertical && (scene.headline || scene.kicker) ? (
          <div style={{ maxWidth: "45%" }}>
            <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
          </div>
        ) : null}
        <div style={{ width: w, height: h, borderRadius: w * 0.16, padding: w * 0.035, background: "#0b0b0d", border: `2px solid ${hairline}`, boxShadow: "0 50px 120px rgba(0,0,0,0.6)", transform: `translateY(${(1 - inP) * 120 + float}px) rotate(${(1 - inP) * -6}deg)`, opacity: Math.min(1, inP * 1.5) }}>
          <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: w * 0.13, overflow: "hidden", background: "#111" }}>
            <Media src={scene.src} style={{ width: "100%", height: "100%" }} />
            <div style={{ position: "absolute", top: w * 0.03, left: "50%", width: w * 0.3, height: w * 0.075, marginLeft: -w * 0.15, borderRadius: 999, background: "#000" }} />
          </div>
        </div>
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ features
const Features: React.FC<P> = ({ scene, fg, muted, accent, surface, hairline }) => {
  const frame = useCurrentFrame();
  const { u, vertical } = useLayout();
  const items = (scene.items ?? []).slice(0, 4);
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ display: "grid", gridTemplateColumns: vertical ? "1fr" : `repeat(${Math.min(items.length, 4)}, 1fr)`, gap: 20 * u }}>
        {items.map((it, i) => {
          const p = interpolate(frame, [6 + i * 6, 22 + i * 6], [0, 1], { ...clamp, easing: ease });
          return (
            <div key={i} style={{ background: surface, border: `1px solid ${hairline}`, borderRadius: 18 * u, padding: 28 * u, opacity: p, transform: `translateY(${(1 - p) * 40}px)` }}>
              <div style={{ color: accent, fontSize: 24 * u, fontWeight: 700, marginBottom: 12 * u }}>{String(i + 1).padStart(2, "0")}</div>
              <div style={{ color: fg, fontSize: 38 * u, fontWeight: 700, letterSpacing: "-0.02em", marginBottom: 8 * u }}>{it.title}</div>
              {it.text ? <div style={{ color: muted, fontSize: 28 * u, lineHeight: 1.35 }}>{it.text}</div> : null}
            </div>
          );
        })}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ pricing
const Pricing: React.FC<P> = ({ scene, fg, muted, accent, surface, hairline }) => {
  const frame = useCurrentFrame();
  const { u, vertical } = useLayout();
  const plans = (scene.plans ?? []).slice(0, 3);
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ display: "grid", gridTemplateColumns: vertical ? "1fr" : `repeat(${plans.length}, 1fr)`, gap: 20 * u, alignItems: "center" }}>
        {plans.map((pl, i) => {
          const p = interpolate(frame, [6 + i * 7, 24 + i * 7], [0, 1], { ...clamp, easing: back });
          const hot = Boolean(pl.highlight);
          return (
            <div key={i} style={{ background: surface, border: `${hot ? 3 : 1}px solid ${hot ? accent : hairline}`, borderRadius: 20 * u, padding: (vertical ? 22 : 32) * u, opacity: Math.min(1, p * 1.4), transform: `scale(${(hot ? 1.04 : 1) * (0.9 + p * 0.1)})` }}>
              <div style={{ color: hot ? accent : muted, fontSize: 26 * u, fontWeight: 700 }}>{pl.name}</div>
              <div style={{ color: fg, fontSize: (vertical ? 56 : 72) * u, fontWeight: 800, letterSpacing: "-0.03em", margin: `${8 * u}px 0` }}>
                {pl.price}
                <span style={{ color: muted, fontSize: 24 * u, fontWeight: 500 }}>{pl.period ? ` / ${pl.period}` : ""}</span>
              </div>
              {(pl.features ?? []).slice(0, vertical ? 2 : 4).map((f, k) => (
                <div key={k} style={{ color: fg, fontSize: 24 * u, padding: `${6 * u}px 0`, borderTop: `1px solid ${hairline}` }}>
                  <span style={{ color: accent, marginRight: 10 * u }}>✓</span>
                  {f}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ toast
const Toast: React.FC<P> = ({ scene, fg, muted, accent, surface, hairline }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { u } = useLayout();
  const items = (scene.items ?? []).slice(0, 4);
  const dur = scene.durationInFrames / fps;
  const gap = Math.max(0.35, (dur - 0.6) / Math.max(1, items.length));
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ display: "flex", flexDirection: "column", gap: 16 * u }}>
        {items.map((it, i) => {
          const at = (0.3 + i * gap) * fps;
          const p = interpolate(frame, [at, at + 12], [0, 1], { ...clamp, easing: back });
          return (
            <div key={i} style={{ display: "flex", gap: 18 * u, alignItems: "center", background: surface, border: `1px solid ${hairline}`, borderRadius: 22 * u, padding: `${20 * u}px ${24 * u}px`, boxShadow: "0 20px 50px rgba(0,0,0,0.4)", opacity: Math.min(1, p * 1.5), transform: `translateY(${(1 - p) * -50}px) scale(${0.92 + p * 0.08})` }}>
              <div style={{ width: 54 * u, height: 54 * u, borderRadius: 14 * u, background: accent, flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ color: fg, fontSize: 30 * u, fontWeight: 700 }}>{it.title}</div>
                {it.text ? <div style={{ color: muted, fontSize: 26 * u, lineHeight: 1.3 }}>{it.text}</div> : null}
              </div>
            </div>
          );
        })}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ search
const Search: React.FC<P> = ({ scene, fg, muted, accent, surface, hairline }) => {
  const frame = useCurrentFrame();
  const { u } = useLayout();
  const text = scene.text ?? scene.headline ?? "";
  const typed = Math.floor(interpolate(frame, [6, 6 + text.length * 1.6], [0, text.length], clamp));
  const doneAt = 6 + text.length * 1.6;
  const results = (scene.results ?? []).slice(0, 4);
  return (
    <Stage>
      {scene.kicker ? <div style={{ color: accent, fontSize: 30 * u, fontWeight: 600, marginBottom: 18 * u }}>{scene.kicker}</div> : null}
      <div style={{ display: "flex", alignItems: "center", gap: 18 * u, background: surface, border: `2px solid ${accent}`, borderRadius: 999, padding: `${22 * u}px ${32 * u}px`, boxShadow: "0 30px 80px rgba(0,0,0,0.45)" }}>
        <svg viewBox="0 0 24 24" style={{ width: 36 * u, height: 36 * u, flexShrink: 0 }}>
          <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke={muted} strokeWidth="2.2" />
          <path d="M15.5 15.5L21 21" stroke={muted} strokeWidth="2.2" strokeLinecap="round" />
        </svg>
        <div style={{ color: fg, fontSize: 40 * u, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden" }}>
          {text.slice(0, typed)}
          <span style={{ display: "inline-block", width: 3 * u, height: 40 * u, marginLeft: 4 * u, background: accent, verticalAlign: "middle", opacity: Math.floor(frame / 8) % 2 === 0 || typed < text.length ? 1 : 0 }} />
        </div>
      </div>
      <div style={{ marginTop: 18 * u, display: "flex", flexDirection: "column", gap: 10 * u }}>
        {results.map((r, i) => {
          const p = interpolate(frame, [doneAt + 4 + i * 4, doneAt + 14 + i * 4], [0, 1], { ...clamp, easing: ease });
          return (
            <div key={i} style={{ color: fg, fontSize: 30 * u, padding: `${16 * u}px ${28 * u}px`, borderRadius: 16 * u, background: "rgba(255,255,255,0.04)", border: `1px solid ${hairline}`, opacity: p, transform: `translateY(${(1 - p) * 16}px)` }}>
              {r}
            </div>
          );
        })}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ chart
const Chart: React.FC<P> = ({ scene, fg, muted, accent, hairline }) => {
  const frame = useCurrentFrame();
  const { u } = useLayout();
  const bars = (scene.bars ?? []).slice(0, 7);
  const max = Math.max(1, ...bars.map((b) => Number(b.value) || 0));
  const last = bars.length - 1;
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ display: "flex", alignItems: "flex-end", gap: 18 * u, height: 360 * u, borderBottom: `2px solid ${hairline}` }}>
        {bars.map((b, i) => {
          const p = interpolate(frame, [6 + i * 4, 30 + i * 4], [0, 1], { ...clamp, easing: ease });
          const v = Number(b.value) || 0;
          const hot = i === last || b.highlight;
          return (
            <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%" }}>
              <div style={{ color: hot ? accent : fg, fontSize: 26 * u, fontWeight: 700, marginBottom: 8 * u, opacity: p }}>
                {Math.round(v * p).toLocaleString("en-US")}
                {scene.unit ?? ""}
              </div>
              <div style={{ width: "100%", height: `${(v / max) * 82 * p}%`, borderRadius: `${10 * u}px ${10 * u}px 0 0`, background: hot ? accent : "rgba(255,255,255,0.18)" }} />
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", gap: 18 * u, marginTop: 10 * u }}>
        {bars.map((b, i) => (
          <div key={i} style={{ flex: 1, textAlign: "center", color: muted, fontSize: 22 * u }}>{b.label}</div>
        ))}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ testimonial
const Testimonial: React.FC<P> = ({ scene, fg, muted, accent }) => {
  const frame = useCurrentFrame();
  const { u } = useLayout();
  const p = interpolate(frame, [0, 18], [0, 1], { ...clamp, easing: ease });
  const a = interpolate(frame, [14, 28], [0, 1], { ...clamp, easing: ease });
  return (
    <Stage>
      <div style={{ color: accent, fontSize: 180 * u, lineHeight: 0.6, fontFamily: "Georgia, serif", opacity: p }}>“</div>
      <div style={{ color: fg, fontSize: 56 * u, fontWeight: 600, lineHeight: 1.25, letterSpacing: "-0.015em", fontFamily: "Georgia, 'Times New Roman', serif", opacity: p, transform: `translateY(${(1 - p) * 24}px)` }}>{scene.quote}</div>
      <div style={{ marginTop: 30 * u, opacity: a }}>
        <span style={{ color: fg, fontSize: 30 * u, fontWeight: 700 }}>{scene.author}</span>
        {scene.role ? <span style={{ color: muted, fontSize: 28 * u }}>{` · ${scene.role}`}</span> : null}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ kinetic
const Kinetic: React.FC<P> = ({ scene, fg, accent }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { u, vertical } = useLayout();
  const words = (scene.words ?? (scene.headline ?? "").split(/\s+/)).filter(Boolean).slice(0, 8);
  const dur = scene.durationInFrames / fps;
  const per = Math.max(0.25, (dur - 0.4) / Math.max(1, words.length));
  return (
    <Stage>
      <div style={{ display: "flex", flexWrap: "wrap", gap: `${10 * u}px ${26 * u}px`, alignItems: "baseline" }}>
        {words.map((w, i) => {
          const at = i * per * fps;
          const p = interpolate(frame, [at, at + 8], [0, 1], { ...clamp, easing: back });
          const hot = /^\*.*\*$/.test(w) || i === words.length - 1;
          return (
            <span key={i} style={{ display: "inline-block", color: hot ? accent : fg, fontSize: (vertical ? 120 : 140) * u, fontWeight: 900, letterSpacing: "-0.045em", lineHeight: 0.95, opacity: Math.min(1, p * 2), transform: `scale(${0.3 + p * 0.7}) translateY(${(1 - p) * 30}px)`, transformOrigin: "50% 80%" }}>
              {w.replace(/\*/g, "")}
            </span>
          );
        })}
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ list (numbered: top 3, steps, reasons)
const List: React.FC<P> = ({ scene, fg, muted, accent, hairline }) => {
  const frame = useCurrentFrame();
  const { u } = useLayout();
  const items = (scene.items ?? []).slice(0, 5);
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      {items.map((it, i) => {
        const p = interpolate(frame, [4 + i * 6, 16 + i * 6], [0, 1], { ...clamp, easing: ease });
        return (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 28 * u, padding: `${16 * u}px 0`, borderTop: i ? `1px solid ${hairline}` : "none", opacity: p, transform: `translateX(${(1 - p) * 40}px)` }}>
            <div style={{ color: accent, fontSize: 78 * u, fontWeight: 900, letterSpacing: "-0.05em", width: 96 * u, flexShrink: 0, lineHeight: 1 }}>{String(i + 1).padStart(2, "0")}</div>
            <div>
              <div style={{ color: fg, fontSize: 46 * u, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.15 }}>{it.title}</div>
              {it.text ? <div style={{ color: muted, fontSize: 30 * u, marginTop: 6 * u, lineHeight: 1.3 }}>{it.text}</div> : null}
            </div>
          </div>
        );
      })}
    </Stage>
  );
};

// ------------------------------------------------------------ timeline (dates / steps in order)
const Timeline: React.FC<P> = ({ scene, fg, muted, accent, hairline }) => {
  const frame = useCurrentFrame();
  const { u, vertical } = useLayout();
  const items = (scene.items ?? []).slice(0, vertical ? 5 : 5);
  const line = interpolate(frame, [0, 10 + items.length * 7], [0, 1], { ...clamp, easing: ease });
  const dot = 22 * u;
  if (vertical) {
    return (
      <Stage>
        <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
        <div style={{ position: "relative", paddingLeft: 56 * u }}>
          <div style={{ position: "absolute", left: dot / 2 - 2, top: 8 * u, width: 4, height: `${line * 100}%`, background: hairline }} />
          {items.map((it, i) => {
            const p = interpolate(frame, [6 + i * 7, 18 + i * 7], [0, 1], { ...clamp, easing: ease });
            return (
              <div key={i} style={{ position: "relative", marginBottom: 30 * u, opacity: p, transform: `translateY(${(1 - p) * 20}px)` }}>
                <div style={{ position: "absolute", left: -56 * u, top: 10 * u, width: dot, height: dot, borderRadius: "50%", background: accent, transform: `scale(${p})` }} />
                <div style={{ color: accent, fontSize: 34 * u, fontWeight: 800 }}>{it.title}</div>
                {it.text ? <div style={{ color: fg, fontSize: 40 * u, lineHeight: 1.25, marginTop: 4 * u }}>{it.text}</div> : null}
              </div>
            );
          })}
        </div>
      </Stage>
    );
  }
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ position: "relative", marginTop: 40 * u }}>
        <div style={{ position: "absolute", left: 0, top: dot / 2 - 2, height: 4, width: `${line * 100}%`, background: hairline }} />
        <div style={{ display: "flex", gap: 24 * u }}>
          {items.map((it, i) => {
            const p = interpolate(frame, [6 + i * 7, 18 + i * 7], [0, 1], { ...clamp, easing: ease });
            return (
              <div key={i} style={{ flex: 1, opacity: p, transform: `translateY(${(1 - p) * 24}px)` }}>
                <div style={{ width: dot, height: dot, borderRadius: "50%", background: accent, transform: `scale(${p})`, marginBottom: 22 * u }} />
                <div style={{ color: accent, fontSize: 52 * u, fontWeight: 800, letterSpacing: "-0.02em" }}>{it.title}</div>
                {it.text ? <div style={{ color: fg, fontSize: 36 * u, lineHeight: 1.3, marginTop: 8 * u }}>{it.text}</div> : null}
              </div>
            );
          })}
        </div>
      </div>
    </Stage>
  );
};

// ------------------------------------------------------------ stats (2-4 big numbers side by side)
const Stats: React.FC<P> = ({ scene, fg, muted, accent, surface, hairline }) => {
  const frame = useCurrentFrame();
  const { u, vertical } = useLayout();
  const items = (scene.items ?? []).slice(0, 4);
  return (
    <Stage>
      <Title text={scene.headline} kicker={scene.kicker} fg={fg} accent={accent} />
      <div style={{ display: "grid", gridTemplateColumns: vertical ? "1fr 1fr" : `repeat(${Math.max(1, items.length)}, 1fr)`, gap: 22 * u }}>
        {items.map((it, i) => {
          const p = interpolate(frame, [4 + i * 5, 20 + i * 5], [0, 1], { ...clamp, easing: back });
          // count up the number inside the value ("$4.2B", "87%", "1,200")
          const m = String(it.title).match(/^(\D*)([\d,.]+)(.*)$/);
          const n = m ? Number(m[2].replace(/,/g, "")) : NaN;
          const dec = m && m[2].includes(".") ? m[2].split(".")[1].length : 0;
          const shown = m && Number.isFinite(n) ? `${m[1]}${(n * Math.min(1, p)).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec })}${m[3]}` : it.title;
          return (
            <div key={i} style={{ background: surface, border: `1px solid ${hairline}`, borderRadius: 20 * u, padding: `${30 * u}px ${28 * u}px`, opacity: Math.min(1, p * 1.5), transform: `scale(${0.85 + Math.min(1, p) * 0.15})` }}>
              <div style={{ color: accent, fontSize: 86 * u, fontWeight: 900, letterSpacing: "-0.04em", lineHeight: 1 }}>{shown}</div>
              {it.text ? <div style={{ color: muted, fontSize: 28 * u, marginTop: 12 * u, lineHeight: 1.3 }}>{it.text}</div> : null}
            </div>
          );
        })}
      </div>
    </Stage>
  );
};

const MAP: Record<string, React.FC<P>> = { browser: Browser, phone: Phone, features: Features, pricing: Pricing, toast: Toast, search: Search, chart: Chart, testimonial: Testimonial, kinetic: Kinetic, list: List, timeline: Timeline, stats: Stats };

export const BlockScene: React.FC<P> = (props) => {
  const C = MAP[props.scene.block ?? ""] ?? Features;
  return (
    <AbsoluteFill>
      <C {...props} />
    </AbsoluteFill>
  );
};
