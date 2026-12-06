import {
  BRAND_ALT,
  BRAND_ASPECT,
  brandSrc,
  type BrandTone,
  type BrandVariant,
} from "@/lib/brand";

/** Official Keepers brand mark — same assets as the mobile app. */
export function BrandLogo({
  variant = "complete",
  tone = "dark",
  className = "",
  height = 32,
}: {
  variant?: BrandVariant;
  /** Surface the logo sits on: dark surface → light mark. */
  tone?: BrandTone;
  className?: string;
  height?: number;
}) {
  const width = Math.round(height * BRAND_ASPECT[variant]);
  const src = brandSrc(variant, tone);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={BRAND_ALT}
      width={width}
      height={height}
      className={className}
      style={{ width, height, objectFit: "contain" }}
    />
  );
}
