"use client";

import {
  TRIP_CATEGORIES,
  TRIP_CATEGORY_CATALOG,
  type TripCategory,
} from "@/lib/tripCategories";

type Props = {
  value: TripCategory[];
  onChange: (next: TripCategory[]) => void;
  disabled?: boolean;
};

export function CategoryMultiSelect({ value, onChange, disabled }: Props) {
  function toggle(name: TripCategory) {
    if (disabled) return;
    if (value.includes(name)) {
      if (value.length <= 1) return;
      onChange(value.filter((item) => item !== name));
      return;
    }
    onChange([...value, name]);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {TRIP_CATEGORIES.map((name) => {
          const active = value.includes(name);
          const meta = TRIP_CATEGORY_CATALOG.find((item) => item.name === name);
          return (
            <button
              key={name}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              title={meta?.description}
              onClick={() => toggle(name)}
              className={`btn btn-sm ${active ? "btn-secondary" : "btn-ghost"}`}
            >
              {active ? `✓ ${name}` : name}
            </button>
          );
        })}
      </div>
      <p className="m-0 text-xs text-[var(--keepers-muted)]">
        Select one or more categories. At least one is required.
      </p>
    </div>
  );
}
