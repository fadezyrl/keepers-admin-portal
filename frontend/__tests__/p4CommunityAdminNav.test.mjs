import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("P4 admin community ecosystem nav", () => {
  it("sidebar includes community ecosystem links", () => {
    const sidebar = readFileSync(
      join(root, "components/admin/Sidebar.tsx"),
      "utf8",
    );
    assert.match(sidebar, /Community Ecosystem/);
    assert.match(sidebar, /\/community/);
    assert.match(sidebar, /\/passport/);
    assert.match(sidebar, /\/rewards/);
    assert.match(sidebar, /\/marketplace/);
  });

  it("admin pages exist for P4 modules", () => {
    for (const page of [
      "community/page.tsx",
      "passport/page.tsx",
      "rewards/page.tsx",
      "marketplace/page.tsx",
    ]) {
      const full = join(root, "app/(admin)", page);
      assert.equal(existsSync(full), true, `missing ${page}`);
      const content = readFileSync(full, "utf8");
      assert.ok(content.includes("PageHeader"));
    }
  });

  it("preserves Adventure Academy under Content", () => {
    const sidebar = readFileSync(
      join(root, "components/admin/Sidebar.tsx"),
      "utf8",
    );
    assert.match(sidebar, /Adventure Academy/);
    assert.match(sidebar, /href: "\/academy"/);
  });
});
