/**
 * Delhivery official tracking API. Class B: optional, needs the client token Delhivery issues to business accounts
 * (DELHIVERY_API_TOKEN). Public tracking pages are disallowed by robots.txt, so there is no public lookup.
 * Response shape follows Delhivery's published "Shipment Tracking" API; mock-tested only.
 */
import { classify } from "../../core/status.js";
import { parseCourierTime, TZ_IN } from "../../core/time.js";
import type { TrackingEvent } from "../../core/types.js";
import type { CourierAdapter } from "../types.js";
import { fail, failFromStatus } from "../util.js";

export const DELHIVERY_URL = "https://track.delhivery.com/api/v1/packages/json/";

type Scan = { ScanDetail?: { ScanDateTime?: string; StatusDateTime?: string; Scan?: string; Instructions?: string; ScannedLocation?: string } };
type Shipment = {
  AWB?: string;
  Status?: { Status?: string; StatusDateTime?: string; StatusLocation?: string; Instructions?: string };
  Origin?: string;
  Destination?: string;
  ExpectedDeliveryDate?: string | null;
  PromisedDeliveryDate?: string | null;
  Scans?: Scan[];
};

export function parseDelhivery(json: unknown, trackingNumber: string) {
  const sd = (json as { ShipmentData?: { Shipment?: Shipment }[] })?.ShipmentData;
  const s = Array.isArray(sd) ? sd[0]?.Shipment : undefined;
  if (!s) return null;
  const events: TrackingEvent[] = [];
  for (const scan of s.Scans || []) {
    const d = scan.ScanDetail;
    if (!d) continue;
    const when = d.ScanDateTime || d.StatusDateTime;
    const t = when ? parseCourierTime(when, TZ_IN) : null;
    const desc = [d.Scan, d.Instructions].filter(Boolean).join(" – ") || d.Scan || "";
    if (!desc) continue;
    events.push({
      occurredAt: t?.iso ?? null,
      timeZone: t?.zone ?? TZ_IN,
      description: desc,
      location: d.ScannedLocation || null,
      rawStatus: d.Scan || null,
      status: classify(d.Instructions && classify(d.Instructions) !== "UNKNOWN" ? d.Instructions : desc),
      source: "official_api",
    });
  }
  const eta = s.ExpectedDeliveryDate || s.PromisedDeliveryDate;
  const etaT = eta ? parseCourierTime(eta, TZ_IN) : null;
  return {
    ok: true as const,
    courierId: "delhivery",
    trackingNumber,
    rawStatus: s.Status?.Status ?? null,
    events,
    estimatedDelivery: etaT?.iso ?? null,
    origin: s.Origin || null,
    destination: s.Destination || null,
    raw: json,
  };
}

export const delhiveryAdapter: CourierAdapter = {
  courierId: "delhivery",
  method: "official_api",
  credentialEnv: ["DELHIVERY_API_TOKEN"],
  async track(trackingNumber, ctx) {
    const token = ctx.env.DELHIVERY_API_TOKEN;
    if (!token) return fail("delhivery", "credentials_missing", "Set DELHIVERY_API_TOKEN to use Delhivery's API.", false);
    const res = await ctx.http(`${DELHIVERY_URL}?waybill=${encodeURIComponent(trackingNumber)}`, {
      headers: { Authorization: `Token ${token}`, Accept: "application/json" },
    });
    const text = await res.text();
    const bad = failFromStatus("delhivery", res, text);
    if (bad) return bad;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail("delhivery", "unrecognized_response", "Delhivery answered with something other than JSON.", true);
    }
    const out = parseDelhivery(json, trackingNumber);
    if (!out) {
      const err = (json as { Error?: string })?.Error;
      return err && /not\s*found|no\s*data|invalid/i.test(err)
        ? fail("delhivery", "not_found", "Delhivery has no record of this number.", true)
        : fail("delhivery", "unrecognized_response", err ? `Delhivery said: ${err.slice(0, 120)}` : "Delhivery's answer had no shipment.", true);
    }
    return out;
  },
};
