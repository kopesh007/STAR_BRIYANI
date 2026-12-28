import assert from "node:assert/strict";
import test from "node:test";
import { salesRange } from "../lib/sales";

test("Calendar weeks start Monday and include Sunday, even over New Year", () => {
  for (const day of ["2024-12-30", "2025-01-01", "2025-01-05"])
    assert.deepEqual(salesRange("Week", day), {
      start: "2024-12-30",
      end: "2025-01-05",
    });
  assert.deepEqual(salesRange("Week", "2025-01-05", undefined, 1), {
    start: "2025-01-06",
    end: "2025-01-12",
  });
});
test("Report navigation handles leap days, months of different lengths and custom dates", () => {
  assert.deepEqual(salesRange("Month", "2024-03-31", undefined, -1), {
    start: "2024-02-01",
    end: "2024-02-29",
  });
  assert.deepEqual(salesRange("Day", "2026-12-31", undefined, 1), {
    start: "2027-01-01",
    end: "2027-01-01",
  });
  assert.deepEqual(salesRange("Custom", "2026-12-02", "2026-12-11"), {
    start: "2026-12-02",
    end: "2026-12-11",
  });
});
