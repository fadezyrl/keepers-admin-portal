"use client";

import type { MarshallSpecialization } from "@/lib/types";
import { specializationAccent } from "@/lib/marshallSpecializations";

export function SpecializationBadges({
  items,
  emptyLabel,
  dense = false,
}: {
  items?: MarshallSpecialization[] | null;
  emptyLabel?: string;
  dense?: boolean;
}) {
  const list = items || [];
  if (list.length === 0) {
    return emptyLabel ? (
      <span className="text-sm text-[var(--keepers-muted)]">{emptyLabel}</span>
    ) : null;
  }

  return (
    <div className={`flex flex-wrap ${dense ? "gap-1.5" : "gap-2"}`}>
      {list.map((spec) => {
        const accent = specializationAccent(spec.accentToken);
        return (
          <span
            key={spec.code}
            className="spec-badge"
            title={spec.description || spec.name}
            style={{
              background: accent.bg,
              color: accent.fg,
              borderColor: accent.border,
            }}
          >
            {spec.name}
          </span>
        );
      })}
    </div>
  );
}
