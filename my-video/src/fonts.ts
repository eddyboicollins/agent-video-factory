import { loadFont } from "@remotion/google-fonts/Inter";

const interFont = loadFont("normal", {
  weights: ["400", "500", "600", "700", "800", "900"],
  subsets: ["latin"],
});

export const inter = interFont.fontFamily;
export const display = interFont.fontFamily;
