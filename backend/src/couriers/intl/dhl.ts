/**
 * DHL Shipment Tracking – Unified API (official). Class B: free developer key (DHL_API_KEY) from developer.dhl.com.
 * Timestamps that carry an offset are converted exactly; timestamps without one are kept as the location's local time
 * (zone "LOCAL") rather than guessed. Mock-tested only.
 */
import { classify } from "../../core/status.js";
import type { Status, TrackingEvent } from "../../core/types.js";
import type { CourierAdapter } from "../types.js";
import { fail, failFromStatus } from "../util.js";

export const DHL_URL = "https://api-eu.dhl.com/track/shipments";

type Addr = { address?: { addressLocality?: string; countryCode?: string } };
type DhlEvent = { timestamp?: string; location?: Addr; statusCode?: string; status?: string; description?: string };

const CODE_MAP: Record<string, Status> = {
  "pre-transit": "LABEL_CREATED",
  transit: "IN_TRANSIT",
  delivered: "DELIVERED",
  failure: "EXCEPTION",
};

function place(a?: Addr) {
  const l = a?.address;
  return l ? [l.addressLocality, l.countryCode].filter(Boolean).join(", ") || null : null;
}

export function dhlTime(ts?: string): { iso: string | null; zone: string | null } {
  if (!ts) return { iso: null, zone: null };
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(ts)) {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? { iso: null, zone: null } : { iso: d.toISOString(), zone: "UTC" };
  }
  const d = new Date(ts + "Z");
  return Number.isNaN(d.getTime()) ? { iso: null, zone: null } : { iso: d.toISOString(), zone: "LOCAL" };
}

export function parseDhl(json: unknown, trackingNumber: string) {
  const s = (json as { shipments?: { status?: DhlEvent; events?: DhlEvent[]; origin?: Addr; destination?: Addr; estimatedTimeOfDelivery?: string }[] })
    ?.shipments?.[0];
  if (!s) return null;
  const events: TrackingEvent[] = (s.events || [])
    .filter((e) => e.description || e.status)
    .map((e) => {
      const t = dhlTime(e.timestamp);
      const desc = (e.description || e.status || "").trim();
      const byText = classify(desc);
      return {
        occurredAt: t.iso,
        timeZone: t.zone,
        description: desc,
        location: place(e.location),
        rawStatus: e.statusCode || e.status || null,
        // Text rules first; DHL's coarse code only fills in when the words are unclear. "delivered" code is trusted only with delivery words.
        status: byText !== "UNKNOWN" ? byText : e.statusCode && e.statusCode !== "delivered" ? CODE_MAP[e.statusCode] ?? "UNKNOWN" : "UNKNOWN",
        source: "official_api" as const,
      };
    });
  return {
    ok: true as const,
    courierId: "dhl",
    trackingNumber,
    rawStatus: s.status?.description || s.status?.status || null,
    events,
    estimatedDelivery: dhlTime(s.estimatedTimeOfDelivery).iso,
    origin: place(s.origin),
    destination: place(s.destination),
    raw: json,
  };
}

export const dhlAdapter: CourierAdapter = {
  courierId: "dhl",
  method: "official_api",
  credentialEnv: ["DHL_API_KEY"],
  async track(trackingNumber, ctx) {
    const key = ctx.env.DHL_API_KEY;
    if (!key) return fail("dhl", "credentials_missing", "Set DHL_API_KEY to use DHL's tracking API.", false);
    const res = await ctx.http(`${DHL_URL}?trackingNumber=${encodeURIComponent(trackingNumber)}`, {
      headers: { "DHL-API-Key": key, Accept: "application/json" },
    });
    const text = await res.text();
    const bad = failFromStatus("dhl", res, text);
    if (bad) return bad;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail("dhl", "unrecognized_response", "DHL answered with something other than JSON.", true);
    }
    return parseDhl(json, trackingNumber) ?? fail("dhl", "not_found", "DHL has no shipment for this number.", true);
  },
};
