import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import type { SceneSpec, VideoSpec } from "./types";

/**
 * CSS design screens. Every non-Pexels scene gets one backdrop + one headline
 * motion. If the spec doesn't pick them ("style" / "motion"), they rotate
 * automatically: consecutive design screens never look the same, and the
 * starting point depends on the video's slug so two videos differ too.
 */
export const STYLES = ["grid", "rings", "stripes", "dots", "blocks", "orbit", "ghost"] as const;
export const MOTIONS = ["rise", "slide", "type", "pop"] as const;
export type DesignStyle = (typeof STYLES)[number];
export type HeadlineMotion = (typeof MOTIONS)[number];

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = Easing.bezier(0.2, 0.8, 0.2, 1);
const back = Easing.out(Easing.back(1.7));

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h);
};

export function pickDesign(spec: VideoSpec, scene: SceneSpec): { style: DesignStyle; motion: HeadlineMotion } {
  const css = spec.scenes.filter((s) => s.type !== "stock" && s.type !== "photo");
  const k = Math.max(0, css.findIndex((s) => s.id === scene.id));
  const h = hash(spec.slug);
  const style = (STYLES as readonly string[]).includes(scene.style ?? "")
    ? (scene.style as DesignStyle)
    : STYLES[(h + k * 3) % STYLES.length]; // step 3 is coprime with 7: no repeats in a row
  const motion = (MOTIONS as readonly string[]).includes(scene.motion ?? "")
    ? (scene.motion as HeadlineMotion)
    : MOTIONS[(Math.floor(h / 7) + k) % MOTIONS.length];
  return { style, motion };
}

/** Accent rule that draws in at the top-left; shared by most styles. */
const Rule: React.FC<{ accent: string }> = ({ accent }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const p = interpolate(frame, [0, 18], [0, 1], { ...clamp, easing: ease });
  return (
    <div
      style={{
        position: "absolute",
        left: Math.round(width * 0.06),
        top: Math.round(height * 0.12),
        height: 6,
        width: `${p * 18}%`,
        background: accent,
        borderRadius: 3,
      }}
    />
  );
};

export const DesignBackdrop: React.FC<{
  style: DesignStyle;
  bg: string;
  accent: string;
  hairline: string;
  durationInFrames: number;
  ghost?: string;
}> = ({ style, bg, accent, hairline, durationInFrames, ghost }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const base = Math.min(width, height);
  const dur = Math.max(1, durationInFrames);
  const t = frame / dur; // 0 -> 1 across the scene
  const intro = interpolate(frame, [0, 20], [0, 1], { ...clamp, easing: ease });

  let layer: React.ReactNode = null;

  if (style === "grid") {
    const cell = Math.round(base / 9);
    const drift = t * cell * 0.5;
    layer = (
      <AbsoluteFill
        style={{
          backgroundImage: `linear-gradient(${hairline} 1px, transparent 1px), linear-gradient(90deg, ${hairline} 1px, transparent 1px)`,
          backgroundSize: `${cell}px ${cell}px`,
          backgroundPosition: `${drift}px ${drift}px`,
          opacity: 0.6 * intro,
        }}
      />
    );
  }

  if (style === "rings") {
    const cx = width * 0.82;
    const cy = height * 0.78;
    layer = (
      <AbsoluteFill>
        {[0, 1, 2, 3, 4].map((i) => {
          const phase = (t * 1.6 + i / 5) % 1;
          const r = base * (0.12 + phase * 0.9);
          return (
            <div
              key={i}
              style={{
                position: "absolute",
                left: cx - r,
                top: cy - r,
                width: r * 2,
                height: r * 2,
                borderRadius: "50%",
                border: `2px solid ${accent}`,
                opacity: (1 - phase) * 0.28 * intro,
              }}
            />
          );
        })}
      </AbsoluteFill>
    );
  }

  if (style === "stripes") {
    const band = Math.round(base * 0.06);
    layer = (
      <AbsoluteFill>
        <AbsoluteFill
          style={{
            backgroundImage: `repeating-linear-gradient(135deg, ${accent}14 0px, ${accent}14 ${band}px, transparent ${band}px, transparent ${band * 2}px)`,
            backgroundPosition: `${t * band * 4}px 0px`,
            opacity: intro,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: Math.round(width * 0.012),
            height: `${intro * 100}%`,
            background: accent,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (style === "dots") {
    const gap = Math.round(base / 22);
    const sx = interpolate(t, [0, 1], [15, 85]);
    const sy = interpolate(t, [0, 1], [70, 35]);
    const dots = (c: string) => `radial-gradient(${c} 2px, transparent 2.5px)`;
    layer = (
      <AbsoluteFill>
        <AbsoluteFill style={{ backgroundImage: dots(hairline), backgroundSize: `${gap}px ${gap}px`, opacity: 0.9 * intro }} />
        <AbsoluteFill
          style={{
            backgroundImage: dots(accent),
            backgroundSize: `${gap}px ${gap}px`,
            WebkitMaskImage: `radial-gradient(circle at ${sx}% ${sy}%, black 0%, transparent ${Math.round(28 + intro * 10)}%)`,
            maskImage: `radial-gradient(circle at ${sx}% ${sy}%, black 0%, transparent ${Math.round(28 + intro * 10)}%)`,
            opacity: 0.7,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (style === "blocks") {
    const wipe = interpolate(frame, [0, 16], [0, 1], { ...clamp, easing: ease });
    const panelW = width * 0.36;
    layer = (
      <AbsoluteFill>
        <div
          style={{
            position: "absolute",
            right: 0,
            top: 0,
            bottom: 0,
            width: panelW * wipe,
            background: `${accent}1c`,
          }}
        />
        <div
          style={{
            position: "absolute",
            right: panelW * wipe,
            top: 0,
            bottom: 0,
            width: Math.max(4, Math.round(width * 0.006)),
            background: accent,
            opacity: wipe,
          }}
        />
        <div
          style={{
            position: "absolute",
            right: panelW * 0.18,
            bottom: height * 0.1,
            width: panelW * 0.5,
            height: panelW * 0.5,
            border: `2px solid ${accent}55`,
            transform: `rotate(${t * 40}deg) scale(${wipe})`,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (style === "orbit") {
    const R = base * 0.42;
    const cx = width * 0.8;
    const cy = height * 0.55;
    const a = t * Math.PI * 1.4 - Math.PI / 2;
    const dot = Math.round(base * 0.028);
    layer = (
      <AbsoluteFill>
        <div
          style={{
            position: "absolute",
            left: cx - R,
            top: cy - R,
            width: R * 2,
            height: R * 2,
            borderRadius: "50%",
            border: `2px solid ${hairline}`,
            opacity: intro,
            transform: `scale(${0.85 + intro * 0.15})`,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: cx - R * 0.62,
            top: cy - R * 0.62,
            width: R * 1.24,
            height: R * 1.24,
            borderRadius: "50%",
            border: `1px dashed ${accent}55`,
            transform: `rotate(${-t * 90}deg)`,
            opacity: intro,
          }}
        />
        <div
          style={{
            position: "absolute",
            left: cx + Math.cos(a) * R - dot / 2,
            top: cy + Math.sin(a) * R - dot / 2,
            width: dot,
            height: dot,
            borderRadius: "50%",
            background: accent,
            opacity: intro,
          }}
        />
      </AbsoluteFill>
    );
  }

  if (style === "ghost") {
    const word = (ghost || "").replace(/\*/g, "").split(/\s+/).filter(Boolean).slice(0, 2).join(" ") || "•";
    layer = (
      <AbsoluteFill style={{ justifyContent: "flex-end" }}>
        <div
          style={{
            whiteSpace: "nowrap",
            fontSize: Math.round(base * 0.5),
            fontWeight: 900,
            letterSpacing: "-0.06em",
            lineHeight: 0.9,
            color: "transparent",
            WebkitTextStroke: `2px ${accent}`,
            opacity: 0.16 * intro,
            transform: `translateX(${interpolate(t, [0, 1], [width * 0.05, -width * 0.25])}px)`,
            marginBottom: Math.round(height * 0.04),
          }}
        >
          {word.toUpperCase()}
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: bg, overflow: "hidden" }}>
      {layer}
      {style !== "stripes" && style !== "blocks" ? <Rule accent={accent} /> : null}
    </AbsoluteFill>
  );
};

/** Headline with 4 entrance motions. Words wrapped in *stars* are drawn in the accent colour. */
export const Headline: React.FC<{
  text: string;
  motion: HeadlineMotion;
  color: string;
  accent: string;
  size: number;
  align: "center" | "left";
  width: number;
}> = ({ text, motion, color, accent, size, align, width }) => {
  const frame = useCurrentFrame();
  const words = text.split(/\s+/).filter(Boolean).map((w) => {
    const hot = /^\*.*\*[.,!?;:]*$/.test(w) || /^\*[^*]+\*/.test(w);
    return { text: w.replace(/\*/g, ""), hot };
  });
  const box: React.CSSProperties = {
    maxWidth: width,
    textAlign: align,
    fontSize: size,
    fontWeight: 800,
    lineHeight: 1.06,
    letterSpacing: "-0.035em",
    color,
  };

  if (motion === "type") {
    const full = words.map((w) => w.text).join(" ");
    const shown = Math.floor(interpolate(frame, [2, 2 + full.length * 1.1], [0, full.length], clamp));
    let used = 0;
    const caret = Math.floor(frame / 8) % 2 === 0 || shown < full.length;
    return (
      <div style={box}>
        {words.map((w, i) => {
          const start = used;
          used += w.text.length + 1;
          const part = w.text.slice(0, Math.max(0, shown - start));
          return (
            <span key={i} style={{ color: w.hot ? accent : color }}>
              {part}
              {i < words.length - 1 && shown > start + w.text.length ? " " : ""}
            </span>
          );
        })}
        <span style={{ display: "inline-block", width: "0.08em", height: "0.9em", marginLeft: "0.05em", background: accent, opacity: caret ? 1 : 0, transform: "translateY(0.1em)" }} />
      </div>
    );
  }

  return (
    <div style={box}>
      {words.map((w, i) => {
        const c = w.hot ? accent : color;
        const gapR = i < words.length - 1 ? "0.26em" : 0;
        if (motion === "slide") {
          const p = interpolate(frame, [i * 2.5, i * 2.5 + 12], [0, 1], { ...clamp, easing: ease });
          return (
            <span key={i} style={{ display: "inline-block", overflow: "hidden", verticalAlign: "bottom", marginRight: gapR, paddingBottom: "0.06em" }}>
              <span style={{ display: "inline-block", color: c, transform: `translateY(${(1 - p) * 105}%)` }}>{w.text}</span>
            </span>
          );
        }
        if (motion === "pop") {
          const p = interpolate(frame, [i * 2, i * 2 + 12], [0, 1], { ...clamp, easing: back });
          return (
            <span key={i} style={{ display: "inline-block", color: c, marginRight: gapR, opacity: Math.min(1, p * 2), transform: `scale(${0.4 + p * 0.6})`, transformOrigin: "50% 80%" }}>
              {w.text}
            </span>
          );
        }
        // rise
        const d = -4 + i * 1.2;
        const p = interpolate(frame, [d, d + 8], [0, 1], { ...clamp, easing: ease });
        return (
          <span key={i} style={{ display: "inline-block", color: c, marginRight: gapR, opacity: p, transform: `translateY(${(1 - p) * 26}px)`, filter: `blur(${(1 - p) * 7}px)` }}>
            {w.text}
          </span>
        );
      })}
    </div>
  );
};
