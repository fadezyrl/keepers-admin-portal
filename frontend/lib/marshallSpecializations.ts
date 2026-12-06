export type MarshallSpecialization = {
  id?: string;
  code: string;
  name: string;
  description?: string;
  iconKey?: string;
  accentToken?: string;
  displayOrder?: number;
  assignedAt?: string | null;
};

/** Keepers brand-aligned accents for specialization chips (not purple/glow). */
export const SPECIALIZATION_ACCENTS: Record<
  string,
  { bg: string; fg: string; border: string }
> = {
  sand: {
    bg: "rgba(196, 154, 90, 0.16)",
    fg: "#7a5a2e",
    border: "rgba(196, 154, 90, 0.4)",
  },
  ember: {
    bg: "rgba(139, 58, 47, 0.12)",
    fg: "#8b3a2f",
    border: "rgba(139, 58, 47, 0.32)",
  },
  slate: {
    bg: "rgba(84, 96, 107, 0.14)",
    fg: "#3f4a54",
    border: "rgba(84, 96, 107, 0.35)",
  },
  forest: {
    bg: "rgba(61, 90, 69, 0.14)",
    fg: "#3d5a45",
    border: "rgba(61, 90, 69, 0.35)",
  },
  dune: {
    bg: "rgba(170, 128, 64, 0.16)",
    fg: "#8a6228",
    border: "rgba(170, 128, 64, 0.4)",
  },
  ink: {
    bg: "rgba(28, 27, 25, 0.08)",
    fg: "#1c1b19",
    border: "rgba(28, 27, 25, 0.22)",
  },
  trail: {
    bg: "rgba(90, 110, 86, 0.14)",
    fg: "#4a5c46",
    border: "rgba(90, 110, 86, 0.35)",
  },
  stone: {
    bg: "rgba(169, 164, 155, 0.18)",
    fg: "#5c574f",
    border: "rgba(169, 164, 155, 0.4)",
  },
};

export function specializationAccent(token?: string | null) {
  return SPECIALIZATION_ACCENTS[token || ""] || SPECIALIZATION_ACCENTS.stone;
}
