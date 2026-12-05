export type CaptionChunk = { text: string; start: number; end: number };

export type SceneType =
  | "stock"
  | "photo"
  | "text"
  | "panel"
  | "split"
  | "metric"
  | "end";

export type CaptionPos = "upper" | "center" | "lower";

export type Row = {
  label: string;
  value: string;
  accent?: boolean;
};

export type Column = {
  title: string;
  items: string[];
  tone?: "bad" | "good";
};

export type SceneSpec = {
  id: string;
  type: SceneType;
  /** Final length in frames. Set by the pipeline from measured audio. */
  durationInFrames: number;
  /** public/ path to the voiceover wav, e.g. vo/my-slug/01-hook.wav */
  vo?: string;
  captionId?: string;
  /** The spoken line. Used as a fallback when captions.ts is empty. */
  captionText?: string;
  captionPos?: CaptionPos;

  // stock (Pexels video) / photo (still image)
  credit?: string;
  mediaAspect?: number;
  src?: string;
  startFrom?: number;
  overlay?: number;

  // text
  kicker?: string;
  headline?: string;
  sub?: string;
  align?: "center" | "left";

  // panel
  panelTitle?: string;
  rows?: Row[];
  badge?: string;

  // split
  left?: Column;
  right?: Column;

  // metric
  value?: string;
  label?: string;

  // end
  cta?: string;

  // CSS design screens: backdrop + headline motion (auto-rotated when omitted)
  style?: string;
  motion?: string;

  // per-scene overrides
  bg?: string;
  fg?: string;
  muted?: string;
  accent?: string;
  top?: number;
};

export type Theme = {
  bg: string;
  fg: string;
  muted: string;
  accent: string;
  surface: string;
  hairline: string;
};

export type VideoSpec = {
  slug: string;
  title: string;
  width: number;
  height: number;
  fps: number;
  theme: Theme;
  /** Optional bed track. src is a public/ path (e.g. audio/my-slug/bed.mp3). */
  music?: { src: string; volume?: number };
  scenes: SceneSpec[];
};

export const defaultTheme: Theme = {
  bg: "#0B0D12",
  fg: "#F4F6F8",
  muted: "#98A2B3",
  accent: "#E4572E",
  surface: "#151922",
  hairline: "rgba(255,255,255,0.10)",
};