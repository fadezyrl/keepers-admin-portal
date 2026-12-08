/**
 * User-facing club role labels.
 * Internal codes stay marshall / pre_marshall for APIs & permissions.
 */

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  super_admin: "Super Admin",
  admin: "Admin",
  marshall: "Ranger",
  pre_marshall: "Pre-Ranger",
  member: "Member",
};

export function roleDisplayName(code: string | null | undefined): string {
  if (!code) return "—";
  const key = String(code).trim().toLowerCase();
  return ROLE_DISPLAY_NAMES[key] || code;
}
