// A community's colors, used only on the header inside that community, and only
// when they can be read.
import type { Community } from "./api/types";

const NAVY = "#071a33";
const WHITE = "#ffffff";
const DEFAULT_COLORS = { background: NAVY, text: "#f5a800" };

function channel(hex: string) {
  const c = parseInt(hex, 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a #rrggbb color. */
export function relativeLuminance(hex: string) {
  return 0.2126 * channel(hex.slice(1, 3)) + 0.7152 * channel(hex.slice(3, 5)) + 0.0722 * channel(hex.slice(5, 7));
}

export function contrastRatio(a: string, b: string) {
  const [low, high] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/**
 * The community's color with white or navy text, whichever reads better. A color
 * where neither reaches 4.5 to 1 gets the default navy and gold.
 */
export function communityColors(branding: Pick<Community["branding"], "accentColor"> | undefined): {
  background: string;
  text: string;
} {
  const background = branding?.accentColor.toLowerCase() ?? "";
  if (!/^#[0-9a-f]{6}$/.test(background)) return DEFAULT_COLORS;
  const text = contrastRatio(background, WHITE) > contrastRatio(background, NAVY) ? WHITE : NAVY;
  return contrastRatio(background, text) >= 4.5 ? { background, text } : DEFAULT_COLORS;
}
