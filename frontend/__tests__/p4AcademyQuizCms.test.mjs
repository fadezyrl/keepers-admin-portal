import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("P4 Academy quiz CMS", () => {
  it("academy page wires assessment PUT and question editor affordances", () => {
    const page = readFileSync(
      join(root, "app/(admin)/academy/page.tsx"),
      "utf8",
    );

    assert.match(page, /api\.put<AssessmentApiPack>\(/);
    assert.match(page, /\/academy\/admin\/manuals\/\$\{manualId\}\/assessment/);
    assert.match(page, /passingScore/);
    assert.match(page, /correct/);
    assert.match(page, /questionType/);
    assert.match(page, /Save draft/);
    assert.match(page, /Publish quiz/);
    assert.match(page, /QuizQuestionsEditor/);

    assert.doesNotMatch(page, /Trooper/i);
  });
});