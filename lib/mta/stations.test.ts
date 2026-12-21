import assert from "node:assert/strict";
import { test } from "node:test";
import { railOptions, SUBWAY_OPTIONS } from "./stations";

test("station search labels are unique", () => {
  for (const options of [SUBWAY_OPTIONS, railOptions("lirr"), railOptions("mnr")]) {
    const labels = options.map((option) => option.label.toLowerCase());
    assert.equal(new Set(labels).size, labels.length);
  }
});

test("subway labels name the station and its daytime lines", () => {
  assert.equal(SUBWAY_OPTIONS.find((option) => option.value === "127")?.label, "Times Sq-42 St (1 2 3)");
});
