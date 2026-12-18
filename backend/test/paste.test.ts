import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePastedHistory } from "../src/core/pasteParser.js";

test("English India page copy becomes events in IST", () => {
  const text = `Track your shipment
AWB 1234567890123
18 Dec 2026, 09:15 AM
Out for delivery
Location: Gurgaon_Sector37
17 Dec 2026, 11:40 PM
Arrived at Gurgaon hub
17 Dec 2026, 02:05 PM
Shipment picked up [Mumbai]`;
  const r = parsePastedHistory(text, "IN");
  assert.equal(r.events.length, 3);
  assert.equal(r.events[0].status, "OUT_FOR_DELIVERY");
  assert.equal(r.events[0].location, "Gurgaon_Sector37");
  assert.equal(r.events[0].occurredAt, "2026-12-18T03:45:00.000Z");
  assert.equal(r.events[2].location, "Mumbai");
  assert.equal(r.events[2].status, "PICKED_UP");
});

test("Bahasa Indonesia copy with date and time on separate lines", () => {
  const text = `Riwayat
18 Des 2026
14:05
Paket telah diterima oleh RINA
17-12-2026 20:10
Paket sedang diantar oleh kurir BANDA ACEH`;
  const r = parsePastedHistory(text, "ID");
  assert.equal(r.events.length, 2);
  assert.equal(r.events[0].status, "DELIVERED");
  assert.equal(r.events[0].occurredAt, "2026-12-18T07:05:00.000Z");
  assert.equal(r.events[1].status, "OUT_FOR_DELIVERY");
});

test("text with no dates produces no events", () => {
  const r = parsePastedHistory("Delivered\nThanks for shopping", "IN");
  assert.equal(r.events.length, 0);
});

test("pasting the same history twice gives the same events once", () => {
  const block = "18-12-2026 10:00 Shipment picked up\n18-12-2026 10:00 Shipment picked up";
  assert.equal(parsePastedHistory(block, "IN").events.length, 1);
});
