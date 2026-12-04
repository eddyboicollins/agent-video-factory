import React, { useMemo } from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { captions } from "../captions";
import { inter } from "../fonts";
import type { CaptionChunk, CaptionPos } from "./types";

type Props = {
  id: string;
  /** The scene line. Used to build word timings when captions.ts has none. */
  text?: string;
  durationInFrames?: number;
  pos?: CaptionPos;
  size?: number;
  color: string;
  accent?: string;
  weight?: number;
  shadow?: boolean;
};

const fallbackWords = (text: string, duration: number): CaptionChunk[] => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || duration <= 0) return [];
  const total = words.reduce((n, word) => n + word.length + 1, 0);
  let cursor = 0;
  return words.map((word) => {
    const span = ((word.length + 1) / total) * duration;
    const start = cursor;
    cursor += span;
    return { text: word, start, end: cursor };
  });
};

/** Index of the word that should be active at `time`, including gaps. */
const activeIndex = (words: CaptionChunk[], time: number) => {
  if (!words.length) return -1;
  if (time < words[0].start) return 0;
  for (let i = 0; i < words.length; i++) {
    if (time >= words[i].start && time < words[i].end) return i;
  }
  let last = 0;
  for (let i = 0; i < words.length; i++) {
    if (time >= words[i].start) last = i;
  }
  return last;
};

export const CaptionTrack: React.FC<Props> = ({
  id,
  text = "",
  durationInFrames = 0,
  pos = "lower",
  size,
  color,
  accent = "#E4572E",
  weight = 700,
  shadow = true,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();

  const duration = durationInFrames / fps;
  const generated = useMemo(
    () => fallbackWords(text, duration),
    [text, duration],
  );
  const words = captions[id]?.length ? captions[id] : generated;

  if (!words.length) return null;

  const time = frame / fps;
  const index = activeIndex(words, time);
  if (index < 0) return null;

  // A short rolling line keeps the caption readable while still changing on
  // every word. The active word is highlighted; neighbours stay visible.
  const first = Math.max(0, index - 1);
  const last = Math.min(words.length, index + 2);
  const visible = words.slice(first, last);

  const fontSize = size ?? Math.round(Math.min(width, height) * 0.058);
  const ratio = pos === "upper" ? 0.28 : pos === "center" ? 0.5 : 0.72;
  const top = Math.max(
    height * 0.15,
    Math.min(height * 0.82, height * ratio),
  );
  const local = (time - words[index].start) * fps;
  const pop = interpolate(local, [0, 6], [1.06, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        position: "absolute",
        left: Math.round(width * 0.045),
        right: Math.round(width * 0.045),
        top,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "inline-flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "baseline",
          columnGap: "0.28em",
          maxWidth: "100%",
          padding: "10px 20px 12px",
          borderRadius: 12,
          background: "rgba(8, 10, 14, 0.62)",
          border: "1px solid rgba(255,255,255,0.10)",
          backdropFilter: "blur(10px)",
          boxShadow: shadow ? "0 8px 30px rgba(0,0,0,0.28)" : undefined,
          fontFamily: inter,
          fontSize,
          fontWeight: weight,
          lineHeight: 1.08,
          letterSpacing: "-0.025em",
          color,
          textAlign: "center",
        }}
      >
        {visible.map((word, i) => {
          const absolute = first + i;
          const active = absolute === index;
          return (
            <span
              key={`${word.text}-${absolute}`}
              style={{
                color,
                opacity: active ? 1 : 0.56,
                borderBottom: active
                  ? `3px solid ${accent}`
                  : "3px solid transparent",
                paddingBottom: 2,
                transform: active ? `scale(${pop})` : undefined,
                transformOrigin: "center bottom",
              }}
            >
              {word.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};
