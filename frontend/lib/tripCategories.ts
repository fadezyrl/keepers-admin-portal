export const TRIP_CATEGORY_CATALOG = [
  {
    code: "desert_drives",
    name: "Desert Drives",
    description: "Desert driving adventures and dune exploration.",
  },
  {
    code: "mountain_drives",
    name: "Mountain Drives",
    description:
      "Mountain routes, high-altitude drives and mountain adventures.",
  },
  {
    code: "campings",
    name: "Campings",
    description: "Camping trips, outdoor stays and overnight adventures.",
  },
  {
    code: "off_road_classes",
    name: "Off-Road Classes",
    description:
      "Driving lessons, off-road training, practical sessions and skill development.",
  },
  {
    code: "cross_countries_trips",
    name: "Cross-Countries Trips",
    description:
      "Adventures involving travel across countries and international routes.",
  },
  {
    code: "events",
    name: "Events",
    description:
      "Community gatherings, special activities, organized events and other Keepers experiences.",
  },
] as const;

export const TRIP_CATEGORIES = TRIP_CATEGORY_CATALOG.map(
  (item) => item.name,
) as unknown as readonly [
  "Desert Drives",
  "Mountain Drives",
  "Campings",
  "Off-Road Classes",
  "Cross-Countries Trips",
  "Events",
];

export type TripCategory = (typeof TRIP_CATEGORIES)[number];

const LEGACY_MAP: Record<string, TripCategory> = {
  "Camping Drives": "Campings",
  "Trips & Events": "Events",
};

export const normalizeTripCategory = (
  value: string | null | undefined,
): TripCategory | null => {
  if (!value) return null;
  const trimmed = value.trim();
  const mapped = LEGACY_MAP[trimmed] || trimmed;
  return (TRIP_CATEGORIES as readonly string[]).includes(mapped)
    ? (mapped as TripCategory)
    : null;
};

export const normalizeTripCategories = (
  values: Array<string | null | undefined> | null | undefined,
  fallback?: string | null,
): TripCategory[] => {
  const raw = [...(values || [])];
  if (fallback) raw.push(fallback);
  const out: TripCategory[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const name = normalizeTripCategory(item);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
};
