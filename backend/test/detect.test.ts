import { test } from "node:test";
import assert from "node:assert/strict";
import { detect, numberShape } from "../src/core/detect.js";

test("unique prefixes are detected with high confidence", () => {
  assert.equal(detect("SPXID012345678901").best?.courierId, "spx");
  assert.equal(detect("JP1234567890").best?.courierId, "jnt");
  assert.equal(detect("FMPP1234567890").best?.courierId, "ekart");
  assert.equal(detect("EE123456789IN").best?.courierId, "india-post");
  assert.equal(detect("RR123456789ID").best?.courierId, "pos-indonesia");
  assert.equal(detect("1Z999AA10123456784").best?.courierId, "ups");
  assert.equal(detect("IDS1234567890").best?.courierId, "idexpress");
  assert.equal(detect("jp 1234-567-890").number, "JP1234567890");
});

test("overlapping formats are ranked and marked ambiguous", () => {
  const r = detect("12345678901234");
  assert.ok(r.candidates.length >= 2);
  const r2 = detect("123456789012");
  assert.ok(r2.ambiguous);
});

test("country context resolves Xpressbees vs Anteraja", () => {
  assert.equal(detect("14123456789012", { countryHint: "IN" }).best?.courierId, "xpressbees");
  assert.equal(detect("14123456789012", { countryHint: "ID" }).best?.courierId, "anteraja");
});

test("remembered manual corrections outrank patterns", () => {
  const n = "123456789012";
  const r = detect(n, { learned: [{ shape: numberShape(n), courierId: "tiki", count: 2 }] });
  assert.equal(r.best?.courierId, "tiki");
  assert.equal(r.ambiguous, false);
});

test("garbage gives no candidates", () => {
  assert.equal(detect("hello!").best, null);
  assert.equal(detect("12").best, null);
});
