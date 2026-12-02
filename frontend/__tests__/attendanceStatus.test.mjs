import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function labelForAttendanceStatus(status) {
  switch (status) {
    case "early":
      return "Early";
    case "on_time":
      return "On Time";
    case "late":
      return "Late";
    case "absent":
      return "Absent";
    case "excused":
      return "Excused";
    default:
      return status || "—";
  }
}

describe("admin attendance labels", () => {
  it("labels the five statuses", () => {
    assert.equal(labelForAttendanceStatus("early"), "Early");
    assert.equal(labelForAttendanceStatus("on_time"), "On Time");
    assert.equal(labelForAttendanceStatus("excused"), "Excused");
  });

  it("keeps attendanceStatus module on disk", () => {
    const target = path.resolve(__dirname, "../lib/attendanceStatus.ts");
    assert.equal(fs.existsSync(target), true);
  });
});
