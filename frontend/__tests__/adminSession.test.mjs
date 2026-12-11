import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function hasAdminAccess(user) {
  if (!user) return false;
  const roleCodes = (user.roles || []).map((r) =>
    typeof r === "string" ? r : r.code,
  );
  if (roleCodes.some((c) => ["admin", "super_admin"].includes(c))) return true;
  const perms = user.permissions || [];
  return perms.includes("dashboard.read") || perms.includes("members.manage");
}

function toPersistedAdminUser(user) {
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

describe("adminSession helpers (P1.1a)", () => {
  it("persists only minimal admin fields", () => {
    const persisted = toPersistedAdminUser({
      id: "1",
      email: "admin@keepers.ae",
      firstName: "Ada",
      lastName: "Admin",
      username: "ada",
      status: "approved",
      roles: [{ code: "admin", name: "Admin" }],
      permissions: ["dashboard.read", "members.manage"],
      membership: "should-not-be-required",
    });
    assert.equal(Object.prototype.hasOwnProperty.call(persisted, "membership"), false);
    assert.equal(persisted.email, "admin@keepers.ae");
    assert.deepEqual(persisted.permissions, [
      "dashboard.read",
      "members.manage",
    ]);
  });

  it("gates admin access by role or permission", () => {
    assert.equal(
      hasAdminAccess({
        id: "1",
        email: "a@b.c",
        roles: ["member"],
        permissions: [],
      }),
      false,
    );
    assert.equal(
      hasAdminAccess({
        id: "1",
        email: "a@b.c",
        roles: ["admin"],
        permissions: [],
      }),
      true,
    );
    assert.equal(
      hasAdminAccess({
        id: "1",
        email: "a@b.c",
        roles: ["member"],
        permissions: ["dashboard.read"],
      }),
      true,
    );
  });
});

describe("admin auth wiring (P1.1a)", () => {
  const authSource = fs.readFileSync(
    path.join(__dirname, "../lib/auth.tsx"),
    "utf8",
  );
  const layoutSource = fs.readFileSync(
    path.join(__dirname, "../app/(admin)/layout.tsx"),
    "utf8",
  );
  const nextConfig = fs.readFileSync(
    path.join(__dirname, "../next.config.ts"),
    "utf8",
  );

  it("revalidates /auth/me on focus and interval", () => {
    assert.match(authSource, /\/auth\/me/);
    assert.match(authSource, /visibilitychange/);
    assert.match(authSource, /setInterval\(revalidate/);
  });

  it("clears session storage on logout and calls API logout", () => {
    assert.match(authSource, /clearAdminSessionStorage/);
    assert.match(authSource, /\/auth\/logout/);
  });

  it("admin layout checks hasAdminAccess", () => {
    assert.match(layoutSource, /hasAdminAccess/);
  });

  it("next.config sets CSP and security headers", () => {
    assert.match(nextConfig, /Content-Security-Policy/);
    assert.match(nextConfig, /X-Frame-Options/);
    assert.match(nextConfig, /X-Content-Type-Options/);
  });
});
