import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("P3 admin adventure intelligence nav", () => {
  it("sidebar includes adventure intelligence links", () => {
    const sidebar = readFileSync(
      join(root, "components/admin/Sidebar.tsx"),
      "utf8",
    );
    assert.match(sidebar, /Adventure Intelligence/);
    assert.match(sidebar, /\/adventure-routes/);
    assert.match(sidebar, /\/scouting/);
    assert.match(sidebar, /\/offline-packs/);
    assert.match(sidebar, /\/live-convoy/);
    assert.match(sidebar, /\/recovery/);
  });

  it("admin pages exist for P3 modules", () => {
    for (const page of [
      "adventure-routes/page.tsx",
      "scouting/page.tsx",
      "offline-packs/page.tsx",
      "live-convoy/page.tsx",
      "recovery/page.tsx",
    ]) {
      const content = readFileSync(
        join(root, "app/(admin)", page),
        "utf8",
      );
      assert.ok(content.includes("PageHeader"));
    }
  });

  it("scouting page distinguishes verified safety facts", () => {
    const content = readFileSync(
      join(root, "app/(admin)/scouting/page.tsx"),
      "utf8",
    );
    assert.match(content, /safety fact/i);
    assert.match(content, /verificationLabel/);
  });

  it("live convoy page does not list coordinates", () => {
    const content = readFileSync(
      join(root, "app/(admin)/live-convoy/page.tsx"),
      "utf8",
    );
    assert.doesNotMatch(content, /latitude|longitude/i);
    assert.match(content, /opt-in/i);
  });
});
