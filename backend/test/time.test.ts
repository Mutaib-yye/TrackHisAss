import { test } from "node:test";
import assert from "node:assert/strict";
import { formatInZone, indonesiaZone, parseCourierTime, TZ_IN, TZ_WIB, TZ_WIT, TZ_WITA } from "../src/core/time.js";

test("India times are IST", () => {
  assert.equal(parseCourierTime("18-12-2026 14:05", TZ_IN)?.iso, "2026-12-18T08:35:00.000Z");
  assert.equal(parseCourierTime("18 Dec 2026, 02:05 PM", TZ_IN)?.iso, "2026-12-18T08:35:00.000Z");
  assert.equal(parseCourierTime("2026-12-18T14:05:09.123", TZ_IN)?.iso, "2026-12-18T08:35:09.000Z");
  assert.equal(parseCourierTime("18.12.2026 14.05", TZ_IN)?.iso, "2026-12-18T08:35:00.000Z");
  assert.equal(parseCourierTime("14.05.09", TZ_IN), null);
});

test("Indonesian month names and zones", () => {
  assert.equal(parseCourierTime("Kamis, 18 Desember 2026 14.05 WIB", null)?.iso, "2026-12-18T07:05:00.000Z");
  assert.equal(parseCourierTime("18 Des 2026 14:05", TZ_WIB)?.iso, "2026-12-18T07:05:00.000Z");
  assert.equal(parseCourierTime("05 Agu 2026 09:00 WITA", TZ_WIB)?.iso, "2026-08-05T01:00:00.000Z");
  assert.equal(parseCourierTime("1 Okt 2026 09:00 WIT", null)?.iso, "2026-10-01T00:00:00.000Z");
});

test("location picks the Indonesian zone", () => {
  assert.equal(indonesiaZone("DENPASAR, BALI"), TZ_WITA);
  assert.equal(indonesiaZone("Jayapura"), TZ_WIT);
  assert.equal(indonesiaZone("Banda Aceh"), TZ_WIB);
});

test("explicit offsets are trusted; impossible or missing dates give null", () => {
  assert.equal(parseCourierTime("2026-12-18T14:05:00+07:00", TZ_IN)?.iso, "2026-12-18T07:05:00.000Z");
  assert.equal(parseCourierTime("31-02-2026 10:00", TZ_IN), null);
  assert.equal(parseCourierTime("14:05", TZ_IN), null);
  assert.equal(parseCourierTime("18-12-2026 10:00", null), null);
});

test("formatting shows the local zone", () => {
  assert.equal(formatInZone("2026-12-18T07:05:00.000Z", TZ_WIB), "18 Dec 2026, 14:05 WIB");
  assert.equal(formatInZone("2026-12-18T08:35:00.000Z", TZ_IN), "18 Dec 2026, 14:05 IST");
});
