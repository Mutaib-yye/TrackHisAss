import { test } from "node:test";
import assert from "node:assert/strict";
import { getCourier } from "../src/core/registry.js";
import { chooseMethod, DEFAULT_CONFIG, isStale, nextCheckAfterFailure, nextCheckAfterSuccess } from "../src/tracking/schedule.js";

const now = new Date("2026-12-18T00:00:00Z");
const mins = (d: Date | null) => (d ? (d.getTime() - now.getTime()) / 60000 : null);

test("intervals follow status", () => {
  assert.equal(mins(nextCheckAfterSuccess("IN_TRANSIT", now, DEFAULT_CONFIG)), 30);
  assert.equal(mins(nextCheckAfterSuccess("OUT_FOR_DELIVERY", now, DEFAULT_CONFIG)), 15);
  assert.equal(mins(nextCheckAfterSuccess("EXCEPTION", now, { ...DEFAULT_CONFIG, exception_interval_min: 90 })), 90);
  assert.equal(nextCheckAfterSuccess("DELIVERED", now, DEFAULT_CONFIG), null);
  assert.equal(nextCheckAfterSuccess("CANCELLED", now, DEFAULT_CONFIG), null);
});

test("backoff doubles, caps, and stops for non-retryable errors", () => {
  assert.equal(mins(nextCheckAfterFailure(1, true, now)), 30);
  assert.equal(mins(nextCheckAfterFailure(2, true, now)), 60);
  assert.equal(mins(nextCheckAfterFailure(10, true, now)), 720);
  assert.equal(nextCheckAfterFailure(1, false, now), null);
});

test("public lookups need both the switch and a terms review", () => {
  const ek = getCourier("ekart");
  assert.equal(chooseMethod(ek, DEFAULT_CONFIG, {}).adapter, null);
  assert.equal(chooseMethod(ek, { ...DEFAULT_CONFIG, public_lookup_enabled: true }, {}).adapter, null);
  assert.equal(chooseMethod(ek, { ...DEFAULT_CONFIG, public_lookup_enabled: true, terms_reviewed_at: new Date() }, {}).adapter?.courierId, "ekart");
});

test("official APIs need their credentials; CAPTCHA couriers have no automatic method", () => {
  assert.equal(chooseMethod(getCourier("dhl"), DEFAULT_CONFIG, {}).adapter, null);
  assert.equal(chooseMethod(getCourier("dhl"), DEFAULT_CONFIG, { DHL_API_KEY: "x" }).adapter?.method, "official_api");
  assert.equal(chooseMethod(getCourier("bluedart"), DEFAULT_CONFIG, {}).adapter, null);
  assert.equal(chooseMethod(getCourier("india-post"), DEFAULT_CONFIG, {}).adapter, null);
});

test("stale after 72 hours without a new event", () => {
  assert.equal(isStale("IN_TRANSIT", new Date(now.getTime() - 73 * 3600_000), now, now), true);
  assert.equal(isStale("IN_TRANSIT", new Date(now.getTime() - 3600_000), now, now), false);
  assert.equal(isStale("DELIVERED", new Date(0), now, now), false);
});
