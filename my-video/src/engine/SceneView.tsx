import React from "react";
import {
  AbsoluteFill,
  Easing,
  Img,
  OffthreadVideo,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { inter } from "../fonts";
import { CaptionTrack } from "./CaptionTrack";
import { DesignBackdrop, Headline, pickDesign } from "./designs";
import type { HeadlineMotion } from "./designs";
import type { Column, SceneSpec, VideoSpec } from "./types";

const ease = Easing.bezier(0.2, 0.8, 0.2, 1);

const clamp = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;

const CountValue: React.FC<{ value: string; color: string; size: number }> = ({
  value,
  color,
  size,
}) => {
  const frame = useCurrentFrame();
  const match = value.match(/^([^0-9]*)([0-9][0-9.,]*)(.*)$/);
  const progress = interpolate(frame, [2, 32], [0, 1], {
    ...clamp,
    easing: ease,
  });

  if (!match) {
    return (
      <div style={{ fontSize: size, fontWeight: 700, color, letterSpacing: "-0.05em", lineHeight: 1 }}>
        {value}
      </div>
    );
  }

  const [, prefix, digits, suffix] = match;
  const target = Number(digits.replace(/,/g, ""));
  const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
  const current = (target * progress).toFixed(decimals);
  const formatted = decimals === 0 ? Number(current).toLocaleString("en-US") : current;

  return (
    <div style={{ fontSize: size, fontWeight: 700, color, letterSpacing: "-0.05em", lineHeight: 1 }}>
      {prefix}
      {formatted}
      {suffix}
    </div>
  );
};

/** A still photo that moves like footage: slow push + drift; odd shapes sit on a blurred copy instead of being cropped. */
const PhotoLayer: React.FC<{ scene: SceneSpec; index: number }> = ({ scene, index }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const t = interpolate(frame, [0, Math.max(1, scene.durationInFrames)], [0, 1], clamp);
  const src = staticFile(scene.src as string);
  const frameAspect = width / height;
  const a = scene.mediaAspect || frameAspect;
  const fits = Math.abs(Math.log(a / frameAspect)) < 0.28; // close enough to fill the frame
  const dir = index % 2 === 0 ? 1 : -1;
  const zoom = 1.04 + t * 0.08;
  const drift = (t - 0.5) * 3 * dir; // percent
  if (fits) {
    return (
      <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#000" }}>
        <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom}) translateX(${drift}%)` }} />
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#000" }}>
      <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover", filter: "blur(40px) brightness(0.45) saturate(0.8)", transform: "scale(1.2)" }} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <Img
          src={src}
          style={{
            maxWidth: "92%",
            maxHeight: "84%",
            objectFit: "contain",
            borderRadius: 6,
            boxShadow: "0 30px 80px rgba(0,0,0,0.55)",
            transform: `scale(${1 + t * 0.06}) translateY(${(0.5 - t) * 1.5}%)`,
          }}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/**
 * 9:16 frame + landscape clip: the clip plays centred at full width, and the same
 * clip fills the rest of the frame blurred and dimmed behind it. (16:9 frames and
 * portrait clips are not affected: they fill the frame as before.)
 */
const LetterboxVideo: React.FC<{ scene: SceneSpec; push: number }> = ({ scene, push }) => {
  const src = staticFile(scene.src as string);
  const startFrom = scene.startFrom ?? 0;
  return (
    <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#000" }}>
      <OffthreadVideo
        muted
        startFrom={startFrom}
        src={src}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          filter: "blur(36px) brightness(0.45) saturate(0.85)",
          transform: `scale(${1.25 + (push - 1)})`,
        }}
      />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <OffthreadVideo
          muted
          startFrom={startFrom}
          src={src}
          style={{
            width: "100%",
            height: "auto",
            aspectRatio: String(scene.mediaAspect ?? 16 / 9),
            objectFit: "cover",
            boxShadow: "0 30px 80px rgba(0,0,0,0.55)",
            transform: `scale(${1 + (push - 1) * 0.5})`,
          }}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Backdrop: React.FC<{ scene: SceneSpec; index?: number }> = ({ scene, index = 0 }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  if (!scene.src) return null;
  const push = interpolate(frame, [0, Math.max(1, scene.durationInFrames)], [1.02, 1.08], clamp);
  const letterbox = scene.type !== "photo" && height > width && (scene.mediaAspect ?? 0) > 1.05;

  return (
    <>
      {scene.type === "photo" ? (
        <PhotoLayer scene={scene} index={index} />
      ) : letterbox ? (
        <LetterboxVideo scene={scene} push={push} />
      ) : (
        <AbsoluteFill style={{ overflow: "hidden", backgroundColor: "#000" }}>
          <OffthreadVideo
            muted
            startFrom={scene.startFrom ?? 0}
            src={staticFile(scene.src)}
            style={{ width: "100%", height: "100%", objectFit: "cover", scale: push }}
          />
        </AbsoluteFill>
      )}
      <AbsoluteFill
        style={{
          // lighter shade over a centred clip so the clip itself stays bright
          opacity: scene.overlay ?? (letterbox ? 0.55 : 1),
          background:
            "linear-gradient(180deg, rgba(4,6,10,0.68) 0%, rgba(4,6,10,0.28) 34%, rgba(4,6,10,0.55) 62%, rgba(4,6,10,0.94) 100%)",
        }}
      />
    </>
  );
};

const ColumnView: React.FC<{ column: Column; accent: string; fg: string; hairline: string }> = ({
  column,
  accent,
  fg,
  hairline,
}) => {
  const frame = useCurrentFrame();
  const { width: vw, height: vh } = useVideoConfig();
  const u = Math.min(vw, vh) / 1080; // scale with the canvas
  const bad = "#E45B5B";
  const tone = column.tone === "bad" ? bad : accent;

  return (
    <div
      style={{
        flex: 1,
        borderRadius: 18,
        background: "rgba(255,255,255,0.035)",
        border: `1px solid ${hairline}`,
        padding: Math.round(40 * u),
        overflow: "hidden",
      }}
    >
      <div
        style={{
          color: tone,
          fontSize: Math.round(40 * u),
          fontWeight: 600,
          marginBottom: Math.round(22 * u),
        }}
      >
        {column.title}
      </div>
      {column.items.map((item, i) => {
        const p = interpolate(frame, [5 + i * 5, 15 + i * 5], [0, 1], {
          ...clamp,
          easing: ease,
        });
        return (
          <div
            key={`${item}-${i}`}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 12,
              padding: "12px 0",
              opacity: p,
              transform: `translateX(${interpolate(p, [0, 1], [18, 0])}px)`,
              borderTop: i === 0 ? "none" : `1px solid ${hairline}`,
            }}
          >
            <span
              style={{
                width: "1em",
                height: "1em",
                marginTop: 3,
                flexShrink: 0,
                color: tone,
                fontSize: Math.round(34 * u),
                lineHeight: 1,
              }}
            >
              {column.tone === "bad" ? "\u00d7" : "\u2713"}
            </span>
            <span style={{ color: fg, fontSize: Math.round(40 * u), lineHeight: 1.3 }}>{item}</span>
          </div>
        );
      })}
    </div>
  );
};

const CopyStack: React.FC<{
  scene: SceneSpec;
  width: number;
  fg: string;
  muted: string;
  accent: string;
  align: "center" | "left";
  headlineSize: number;
  subSize: number;
  motion?: HeadlineMotion;
}> = ({ scene, width, fg, muted, accent, align, headlineSize, subSize, motion = "rise" }) => {
  const frame = useCurrentFrame();
  const subDelay = 12 + (scene.headline?.split(" ").length ?? 0) * 0.8;
  return (
    <>
      {scene.kicker ? (
        <div
          style={{
            color: accent,
            fontSize: Math.round(subSize * 0.85),
            fontWeight: 600,
            letterSpacing: "-0.01em",
            marginBottom: 18,
          }}
        >
          {scene.kicker}
        </div>
      ) : null}
      {scene.headline ? (
        <Headline
          text={scene.headline}
          motion={motion}
          color={fg}
          accent={accent}
          size={headlineSize}
          align={align}
          width={width}
        />
      ) : null}
      {scene.sub ? (
        <div
          style={{
            marginTop: 26,
            maxWidth: width,
            color: muted,
            fontSize: subSize,
            lineHeight: 1.42,
            fontWeight: 400,
            textAlign: align,
            opacity: interpolate(frame, [subDelay, subDelay + 8], [0, 1], {
              ...clamp,
              easing: ease,
            }),
            transform: `translateY(${interpolate(
              frame,
              [subDelay, subDelay + 10],
              [12, 0],
              { ...clamp, easing: ease },
            )}px)`,
          }}
        >
          {scene.sub}
        </div>
      ) : null}
    </>
  );
};

export const SceneView: React.FC<{ scene: SceneSpec; spec: VideoSpec }> = ({ scene, spec }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const theme = spec.theme;
  const bg = scene.bg ?? theme.bg;
  const fg = scene.fg ?? theme.fg;
  const muted = scene.muted ?? theme.muted;
  const accent = scene.accent ?? theme.accent;
  const capId = scene.captionId ?? scene.id;
  const onStock = scene.type === "stock";
  const look = pickDesign(spec, scene);
  const design = (
    <DesignBackdrop
      style={look.style}
      ghost={scene.headline || scene.value || scene.panelTitle}
      bg={bg}
      accent={accent}
      hairline={theme.hairline}
      durationInFrames={scene.durationInFrames}
    />
  );
  const pad = Math.round(width * 0.06);
  const base = Math.min(width, height);
  const captionText =
    scene.captionText ||
    scene.headline ||
    scene.panelTitle ||
    scene.value ||
    "";

  const caption = (
    <CaptionTrack
      id={capId}
      text={captionText}
      durationInFrames={scene.durationInFrames}
      pos={scene.captionPos}
      color="#FFFFFF"
      accent={accent}
      shadow={onStock}
    />
  );

  if (scene.type === "stock" || scene.type === "photo") {
    const align = scene.align ?? "center";
    const hasCopy = Boolean(scene.kicker || scene.headline || scene.sub);
    const index = spec.scenes.findIndex((s) => s.id === scene.id);
    return (
      <AbsoluteFill style={{ backgroundColor: "#000", fontFamily: inter }}>
        <Backdrop scene={scene} index={index} />
        {scene.credit ? (
          <div
            style={{
              position: "absolute",
              right: Math.round(width * 0.025),
              bottom: Math.round(height * 0.025),
              color: "rgba(255,255,255,0.55)",
              fontSize: Math.max(14, Math.round(base * 0.016)),
              letterSpacing: "0.01em",
            }}
          >
            {scene.credit}
          </div>
        ) : null}
        {hasCopy ? (
          <div
            style={{
              position: "absolute",
              left: pad,
              right: pad,
              top: scene.top ?? Math.round(height * 0.18),
              display: "flex",
              flexDirection: "column",
              alignItems: align === "center" ? "center" : "flex-start",
            }}
          >
            <CopyStack
              scene={scene}
              width={width - pad * 2}
              fg={fg}
              muted={muted}
              accent={accent}
              align={align}
              headlineSize={Math.round(base * 0.082)}
              subSize={Math.round(base * 0.038)}
            />
          </div>
        ) : null}
        {caption}
      </AbsoluteFill>
    );
  }

  if (scene.type === "text") {
    return (
      <AbsoluteFill style={{ backgroundColor: bg, fontFamily: inter }}>
        {design}
        <div
          style={{
            position: "absolute",
            left: pad,
            right: pad,
            top: scene.top ?? Math.round(height * 0.22),
            display: "flex",
            flexDirection: "column",
            alignItems: scene.align === "center" ? "center" : "flex-start",
          }}
        >
          <CopyStack
            motion={look.motion}
            scene={scene}
            width={width - pad * 2}
            fg={fg}
            muted={muted}
            accent={accent}
            align={scene.align ?? "left"}
            headlineSize={Math.round(base * 0.1)}
            subSize={Math.round(base * 0.042)}
          />
        </div>
        {caption}
      </AbsoluteFill>
    );
  }

  if (scene.type === "panel") {
    const rows = scene.rows ?? [];
    return (
      <AbsoluteFill style={{ backgroundColor: bg, fontFamily: inter }}>
        {design}
        <div
          style={{
            position: "absolute",
            left: pad,
            width: width - pad * 2,
            top: scene.top ?? Math.round(height * 0.2),
            borderRadius: 22,
            background: theme.surface,
            border: `1px solid ${theme.hairline}`,
            boxShadow: "0 40px 90px rgba(0,0,0,0.45)",
            padding: Math.round(width * 0.04),
            opacity: interpolate(frame, [0, 8], [0, 1], clamp),
          }}
        >
          {scene.panelTitle ? (
            <div style={{ color: fg, fontSize: Math.round(base * 0.05), fontWeight: 700, marginBottom: 26 }}>
              {scene.panelTitle}
            </div>
          ) : null}
          {rows.map((row, i) => {
            const p = interpolate(frame, [5 + i * 4, 15 + i * 4], [0, 1], clamp);
            return (
              <div
                key={`${row.label}-${i}`}
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 18,
                  padding: "13px 0",
                  borderTop: i === 0 ? "none" : `1px solid ${theme.hairline}`,
                  opacity: p,
                  transform: `translateX(${interpolate(p, [0, 1], [14, 0])}px)`,
                }}
              >
                <span style={{ color: muted, fontSize: Math.round(base * 0.04) }}>{row.label}</span>
                <span
                  style={{
                    color: row.accent ? accent : fg,
                    fontSize: Math.round(base * 0.045),
                    fontWeight: 500,
                    textAlign: "right",
                  }}
                >
                  {row.value}
                </span>
              </div>
            );
          })}
          {scene.badge ? (
            <div
              style={{
                display: "inline-block",
                marginTop: 22,
                padding: "10px 16px",
                borderRadius: 10,
                color: accent,
                background: `${accent}1f`,
                border: `1px solid ${accent}55`,
                fontSize: Math.round(base * 0.026),
                fontWeight: 600,
              }}
            >
              {scene.badge}
            </div>
          ) : null}
        </div>
        {caption}
      </AbsoluteFill>
    );
  }

  if (scene.type === "split") {
    return (
      <AbsoluteFill style={{ backgroundColor: bg, fontFamily: inter }}>
        {design}
        <div
          style={{
            position: "absolute",
            left: pad,
            right: pad,
            top: scene.top ?? Math.round(height * 0.24),
            display: "flex",
            gap: Math.round(base * 0.03),
            height: Math.round(height * 0.44),
          }}
        >
          {scene.left ? (
            <ColumnView column={scene.left} accent={accent} fg={fg} hairline={theme.hairline} />
          ) : null}
          {scene.right ? (
            <ColumnView column={scene.right} accent={accent} fg={fg} hairline={theme.hairline} />
          ) : null}
        </div>
        {caption}
      </AbsoluteFill>
    );
  }

  if (scene.type === "metric") {
    return (
      <AbsoluteFill style={{ backgroundColor: bg, fontFamily: inter }}>
        {design}
        <div
          style={{
            position: "absolute",
            left: pad,
            right: pad,
            top: scene.top ?? Math.round(height * 0.3),
          }}
        >
          <CountValue value={scene.value ?? "0"} color={accent} size={Math.round(base * 0.2)} />
          {scene.label ? (
            <div style={{ marginTop: 16, color: muted, fontSize: Math.round(base * 0.04), lineHeight: 1.4 }}>
              {scene.label}
            </div>
          ) : null}
          <MetricBar accent={accent} track={theme.hairline} />
        </div>
        {caption}
      </AbsoluteFill>
    );
  }

  // end card
  return (
    <AbsoluteFill style={{ backgroundColor: bg, fontFamily: inter }}>
      {design}
      <div
        style={{
          position: "absolute",
          left: pad,
          right: pad,
          top: scene.top ?? Math.round(height * 0.2),
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 48,
        }}
      >
        <Headline
          text={scene.headline || spec.title}
          motion={look.motion}
          color={fg}
          accent={accent}
          size={Math.round(base * 0.1)}
          align="center"
          width={width - pad * 2}
        />
        {scene.sub ? (
          <div
            style={{
              color: muted,
              fontSize: Math.round(base * 0.04),
              lineHeight: 1.4,
              textAlign: "center",
              maxWidth: width - pad * 2,
            }}
          >
            {scene.sub}
          </div>
        ) : null}
        {scene.cta ? (
          <div
            style={{
              background: accent,
              color: "#FFFFFF",
              padding: "18px 36px",
              borderRadius: 12,
              fontSize: Math.round(base * 0.034),
              fontWeight: 600,
              letterSpacing: "-0.01em",
              boxShadow: "0 10px 28px rgba(10, 14, 22, 0.14)",
            }}
          >
            {scene.cta}
          </div>
        ) : null}
      </div>
      {caption}
    </AbsoluteFill>
  );
};

const MetricBar: React.FC<{ accent: string; track: string }> = ({ accent, track }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [4, 34], [0, 1], { ...clamp, easing: ease });
  return (
    <div style={{ marginTop: 30, height: 6, width: "62%", background: track, borderRadius: 3, overflow: "hidden" }}>
      <div style={{ height: "100%", width: `${p * 100}%`, background: accent, borderRadius: 3 }} />
    </div>
  );
};

