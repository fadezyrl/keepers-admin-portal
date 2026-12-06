import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("admin marshall specialization module", () => {
  it("keeps accent map on disk", () => {
    const path = join(root, "lib/marshallSpecializations.ts");
    assert.equal(existsSync(path), true);
    const src = readFileSync(path, "utf8");
    assert.match(src, /SPECIALIZATION_ACCENTS/);
    assert.match(src, /dune|sand|trail|forest/);
  });

  it("keeps specialization badges component on disk", () => {
    const path = join(root, "components/members/SpecializationBadges.tsx");
    assert.equal(existsSync(path), true);
  });
});
