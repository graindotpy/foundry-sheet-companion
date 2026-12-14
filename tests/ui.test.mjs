import test from "node:test";
import assert from "node:assert/strict";
import { pageIndexAt, startIndex } from "../web/ui/pager.mjs";

test("pageIndexAt snaps to the nearest page and stays in range", () => {
  assert.equal(pageIndexAt(0, 390, 7), 0);
  assert.equal(pageIndexAt(194, 390, 7), 0);
  assert.equal(pageIndexAt(196, 390, 7), 1);
  assert.equal(pageIndexAt(390 * 6 + 50, 390, 7), 6);
  assert.equal(pageIndexAt(99999, 390, 7), 6);
  assert.equal(pageIndexAt(-20, 390, 7), 0);
  assert.equal(pageIndexAt(100, 0, 7), 0);
  assert.equal(pageIndexAt(100, 390, 0), 0);
});

test("startIndex reopens the remembered page when it still exists", () => {
  assert.equal(startIndex(["abilities", "skills", "more"], "skills"), 1);
  assert.equal(startIndex(["abilities", "skills", "more"], "spells"), 0);
  assert.equal(startIndex([], "spells"), 0);
});
