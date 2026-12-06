/**
 * Central Keepers Adventures brand asset registry (Admin Portal).
 * Mirrors mobile assets/brand — light = white mark, dark = black mark.
 */

export type BrandVariant = "complete" | "emblem" | "wordmark";
export type BrandTone = "light" | "dark";

/** width / height from brand-meta.json */
export const BRAND_ASPECT: Record<BrandVariant, number> = {
  complete: 1.2083,
  emblem: 1.0104,
  wordmark: 6.9363,
};

export const BRAND_PATHS: Record<
  BrandVariant,
  Record<"light" | "dark", string>
> = {
  complete: {
    light: "/brand/logo-complete-light.png",
    dark: "/brand/logo-complete-dark.png",
  },
  emblem: {
    light: "/brand/logo-emblem-light.png",
    dark: "/brand/logo-emblem-dark.png",
  },
  wordmark: {
    light: "/brand/logo-wordmark-light.png",
    dark: "/brand/logo-wordmark-dark.png",
  },
};

export const BRAND_ALT = "Keepers Adventures";

export const brandSrc = (
  variant: BrandVariant,
  tone: BrandTone,
): string => {
  // tone="dark" means rendered on a dark surface → light (white) mark
  return tone === "dark"
    ? BRAND_PATHS[variant].light
    : BRAND_PATHS[variant].dark;
};
