import type { AdminUser } from "./types";

export const ADMIN_TOKEN_KEY = "keepers_admin_token";
export const ADMIN_USER_KEY = "keepers_admin_user";

/** Minimal fields persisted for UX bootstrap — never cache full profiles. */
export type PersistedAdminUser = Pick<
  AdminUser,
  "id" | "email" | "firstName" | "lastName" | "username" | "roles" | "permissions" | "status"
>;

export function toPersistedAdminUser(user: AdminUser): PersistedAdminUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    status: user.status,
    roles: user.roles || [],
    permissions: user.permissions || [],
  };
}

export function hasAdminAccess(user: AdminUser | PersistedAdminUser | null): boolean {
  if (!user) return false;
  const roleCodes = (user.roles || []).map((r) =>
    typeof r === "string" ? r : r.code,
  );
  if (roleCodes.some((c) => ["admin", "super_admin"].includes(c))) return true;
  const perms = user.permissions || [];
  return perms.includes("dashboard.read") || perms.includes("members.manage");
}

export function clearAdminSessionStorage(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_USER_KEY);
  } catch {
    /* ignore */
  }
}
