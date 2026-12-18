import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, dedupe, overallStatus, suspiciousTransitions } from "../src/core/status.js";

const cases: [string, string][] = [
  ["Shipment Delivered", "DELIVERED"],
  ["Delivered to consignee", "DELIVERED"],
  ["Paket telah diterima oleh YANTI (Keluarga)", "DELIVERED"],
  ["Delivered to hub - Gurgaon", "ARRIVED_AT_FACILITY"],
  ["Paket telah diterima di gudang Jakarta", "ARRIVED_AT_FACILITY"],
  ["Out for Delivery", "OUT_FOR_DELIVERY"],
  ["Paket sedang diantar oleh kurir", "OUT_FOR_DELIVERY"],
  ["Shipment picked up", "PICKED_UP"],
  ["Paket telah di pick up oleh kurir", "PICKED_UP"],
  ["Departed from facility", "DEPARTED_FACILITY"],
  ["Paket diberangkatkan dari Medan", "DEPARTED_FACILITY"],
  ["Arrived at Delhi_Hub", "ARRIVED_AT_FACILITY"],
  ["Consignee not available", "DELIVERY_ATTEMPTED"],
  ["Penerima tidak di tempat", "DELIVERY_ATTEMPTED"],
  ["Undelivered - address incomplete", "DELIVERY_FAILED"],
  ["RTO Initiated", "RETURN_TO_ORIGIN"],
  ["RTO In-Transit", "RETURN_IN_TRANSIT"],
  ["Returned to shipper", "RETURNED_TO_SENDER"],
  ["Held by customs", "CUSTOMS_HOLD"],
  ["Customs clearance in progress", "CUSTOMS_CLEARANCE"],
  ["Shipment information received", "LABEL_CREATED"],
  ["Pesanan dibuat", "LABEL_CREATED"],
  ["In transit", "IN_TRANSIT"],
  ["Dalam perjalanan ke Banda Aceh", "IN_TRANSIT"],
  ["Order cancelled", "CANCELLED"],
  ["Paket hilang", "EXCEPTION"],
  ["lorem ipsum", "UNKNOWN"],
  ["", "UNKNOWN"],
];

test("classify maps English and Bahasa Indonesia lines deterministically", () => {
  for (const [text, want] of cases) assert.equal(classify(text), want, text);
});

const ev = (t: string | null, status: any, description = status) => ({ occurredAt: t, status, description, location: null });

test("delivered only when the newest event says so", () => {
  assert.equal(overallStatus([ev("2026-12-01T10:00:00Z", "DELIVERED"), ev("2026-12-02T10:00:00Z", "IN_TRANSIT")]), "IN_TRANSIT");
  assert.equal(overallStatus([ev("2026-12-01T10:00:00Z", "IN_TRANSIT"), ev("2026-12-02T10:00:00Z", "DELIVERED")]), "DELIVERED");
});

test("a late rescan does not move out-for-delivery backwards", () => {
  assert.equal(
    overallStatus([ev("2026-12-01T08:00:00Z", "OUT_FOR_DELIVERY"), ev("2026-12-01T09:00:00Z", "ARRIVED_AT_FACILITY")]),
    "OUT_FOR_DELIVERY",
  );
});

test("problems on the newest event win; returns stay returns", () => {
  assert.equal(overallStatus([ev("2026-12-01T08:00:00Z", "OUT_FOR_DELIVERY"), ev("2026-12-01T12:00:00Z", "DELIVERY_ATTEMPTED")]), "DELIVERY_ATTEMPTED");
  assert.equal(overallStatus([ev("2026-12-01T08:00:00Z", "RETURN_TO_ORIGIN"), ev("2026-12-02T08:00:00Z", "IN_TRANSIT")]), "RETURN_IN_TRANSIT");
});

test("unknown when nothing is classifiable", () => {
  assert.equal(overallStatus([ev("2026-12-01T08:00:00Z", "UNKNOWN")]), "UNKNOWN");
  assert.equal(overallStatus([]), "UNKNOWN");
});

test("out-of-order input is sorted by time", () => {
  assert.equal(overallStatus([ev("2026-12-03T08:00:00Z", "OUT_FOR_DELIVERY"), ev("2026-12-01T08:00:00Z", "PICKED_UP")]), "OUT_FOR_DELIVERY");
});

test("movement after delivery is flagged as suspicious", () => {
  const s = suspiciousTransitions([ev("2026-12-01T08:00:00Z", "DELIVERED", "Delivered"), ev("2026-12-02T08:00:00Z", "IN_TRANSIT", "In transit")]);
  assert.equal(s.length, 1);
});

test("duplicates are removed by time, words and place", () => {
  const a = { occurredAt: "2026-12-01T08:00:00.000Z", description: "Picked  up", location: "Delhi" };
  const b = { occurredAt: "2026-12-01T08:00:00Z", description: "picked up", location: "delhi" };
  assert.equal(dedupe([a, b]).length, 1);
});
