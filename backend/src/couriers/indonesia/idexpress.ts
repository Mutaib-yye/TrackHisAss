/**
 * ID Express public lookup. Class A (no key, no login, no CAPTCHA seen), switched off until the owner records a terms
 * review. ID Express's own tracker at www.idexpress.com/lacak-paket asks the visitor for the last 4 digits of the
 * recipient's or sender's phone before it shows a parcel. This adapter keeps that requirement: it never takes a route
 * that skips the phone check. The owner types the digits on the shipment, as they would on the page.
 *
 * Requests (the ones the tracker page makes):
 *   GET https://rest.idexpress.com/client/overt/track/validate/<waybill>            -> is the waybill known (no phone)
 *   GET https://rest.idexpress.com/client/overt/track/attest/web/<waybill>,<digits>  -> the history
 * The history lists scans newest first in data[0].scanLineVOS, each with recordTime ("YYYY-MM-DD HH:MM:SS", read as
 * UTC as the page and app do), operationType (a code the page turns into a sentence) and branch names.
 * Request flow, codes and field names were cross-checked against a public open-source tracker whose own samples are
 * synthetic; this file is written from scratch. Not live-tested.
 */
import { TZ_WIB } from "../../core/time.js";
import type { Status, TrackingEvent } from "../../core/types.js";
import type { CourierAdapter } from "../types.js";
import { fail, failFromStatus } from "../util.js";

export const IDX_BASE = "https://rest.idexpress.com/client/overt/track";
const HEADERS = { Accept: "application/json, text/plain, */*", "Accept-Language": "id", "X-Platform-Type": "Website", Timezone: "GMT+0000" };
const REFUSED = /pastikan input sudah sesuai/i;
const THROTTLED = /too many|too frequent|rate limit|terlalu (banyak|sering)/i;
const PHONE = /\d(?:[\s().-]?\d){6}/;

/** The page's sentence for each scan code it labels, with its normalised status. People's names are left out. */
const CODES: Record<string, { text: (r: Record<string, any>) => string; status: Status }> = {
  "67": { text: () => "Paket belum diserahkan ke pihak IDexpress", status: "LABEL_CREATED" },
  "00": { text: () => "Picked Up", status: "PICKED_UP" },
  "28": { text: (r) => join("Paket telah di dropoff ke", r.operationBranchName), status: "ACCEPTED" },
  "04": { text: (r) => join("Dikirim ke", r.nextLocationName), status: "DEPARTED_FACILITY" },
  "05": { text: (r) => join("Sampai di", r.operationBranchName), status: "ARRIVED_AT_FACILITY" },
  "09": { text: () => "Dalam pengiriman", status: "OUT_FOR_DELIVERY" },
  "10": { text: () => "Paket sudah diterima", status: "DELIVERED" },
  "11": { text: () => "Paket sudah diterima", status: "DELIVERED" },
  "16": { text: () => "Paket retur sudah diterima", status: "RETURNED_TO_SENDER" },
  "17": { text: () => "Paket retur sudah diterima", status: "RETURNED_TO_SENDER" },
  "18": { text: () => "Masalah dalam pengiriman", status: "EXCEPTION" },
  "47": { text: () => "Masalah dalam pengiriman", status: "EXCEPTION" },
  "48": { text: () => "Masalah dalam pengiriman", status: "EXCEPTION" },
  "49": { text: () => "Masalah dalam pengiriman", status: "EXCEPTION" },
  "19": { text: () => "Paket telah terdaftar untuk dikembalikan", status: "RETURN_TO_ORIGIN" },
  "20": { text: () => "Paket sudah dikonfirmasi untuk dikembalikan", status: "RETURN_TO_ORIGIN" },
  "54": { text: (r) => join("Batal karena", r.registerReasonBahasa), status: "CANCELLED" },
};

function place(v: unknown): string {
  const t = typeof v === "string" ? v.trim().slice(0, 100) : "";
  return t && !PHONE.test(t) ? t : "";
}
function join(label: string, v: unknown) {
  const p = place(v);
  return p ? `${label} ${p}` : label;
}

async function readJson(res: Response): Promise<{ json: any; text: string }> {
  const text = await res.text();
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

export function parseIdxCheck(json: any, waybill: string): "valid" | "invalid" | null {
  if (!json || json.code !== 0 || !json.data || typeof json.data !== "object") return null;
  const listed = (key: "valid" | "invalid") =>
    Array.isArray(json.data[key]) && json.data[key].some((e: any) => typeof e?.requestNumber === "string" && e.requestNumber.toUpperCase() === waybill);
  const v = listed("valid"), i = listed("invalid");
  if (v === i) return null;
  return v ? "valid" : "invalid";
}

export function parseIdxHistory(json: any, waybill: string): TrackingEvent[] | "empty" | null {
  if (!json || json.code !== 0) return null;
  const records = json.data ?? [];
  if (!Array.isArray(records) || records.length > 1) return null;
  if (!records.length) return "empty";
  const rec = records[0];
  if (typeof rec?.waybillNo === "string" && rec.waybillNo.toUpperCase() !== waybill) return null;
  const rows = rec?.scanLineVOS ?? [];
  if (!Array.isArray(rows)) return null;
  const events: TrackingEvent[] = [];
  for (const r of rows) {
    if (typeof r?.waybillNo === "string" && r.waybillNo && r.waybillNo.toUpperCase() !== waybill) return null;
    const m = typeof r?.recordTime === "string" ? r.recordTime.trim().match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/) : null;
    const code = typeof r?.operationType === "string" ? r.operationType.trim() : "";
    const def = CODES[code];
    if (!m || !def) continue; // the page itself shows no line for unlabelled codes
    const d = new Date(`${m[1]}T${m[2]}Z`);
    if (Number.isNaN(d.getTime())) continue;
    const text = def.text(r);
    events.push({
      occurredAt: d.toISOString(), timeZone: TZ_WIB, description: text,
      location: place(r.operationBranchName) || null, rawStatus: `${code} ${text}`, status: def.status, source: "public_lookup",
    });
  }
  return events.length ? events : "empty";
}

function refusal(courier: string, res: Response, json: any, text: string) {
  const msg = typeof json?.desc === "string" && json.desc ? json.desc : typeof json?.message === "string" ? json.message : "";
  if (THROTTLED.test(msg) || res.status === 429) return fail(courier, "rate_limited", "ID Express asked us to slow down.", true);
  if (json === null && /^\s*</.test(text)) {
    return failFromStatus(courier, new Response(null, { status: 200 }), text)
      ?? fail(courier, "blocked", "ID Express answered with a web page instead of its lookup.", false);
  }
  return null;
}

export const idexpressAdapter: CourierAdapter = {
  courierId: "idexpress",
  method: "public_lookup",
  async track(raw, ctx) {
    const waybill = raw.trim().toUpperCase();
    if (!/^ID[A-Z]\d{12,13}$/.test(waybill)) return fail("idexpress", "not_found", "This does not look like an ID Express waybill (ID, a letter and 12 or 13 digits).", false);
    const digits = ctx.shipment?.phoneLast4 ?? null;

    if (digits && /^\d{4}$/.test(digits)) {
      const res = await ctx.http(`${IDX_BASE}/attest/web/${waybill},${digits}`, { headers: HEADERS });
      const { json, text } = await readJson(res);
      const r = refusal("idexpress", res, json, text);
      if (r) return r;
      if (res.ok || res.status === 400) {
        const parsed = res.ok ? parseIdxHistory(json, waybill) : null;
        if (parsed && parsed !== "empty") {
          return { ok: true, courierId: "idexpress", trackingNumber: waybill, rawStatus: parsed[0].rawStatus, events: parsed,
            estimatedDelivery: null, origin: null, destination: null, raw: json };
        }
        if (res.ok && parsed === null) return fail("idexpress", "unrecognized_response", "ID Express's answer did not look as expected.", true);
        // Refused or empty: the page's own check tells a wrong phone number from an unknown waybill.
      } else {
        const bad = failFromStatus("idexpress", res, text);
        if (bad) return bad;
      }
    }

    const res = await ctx.http(`${IDX_BASE}/validate/${waybill}`, { headers: HEADERS });
    const { json, text } = await readJson(res);
    const r = refusal("idexpress", res, json, text);
    if (r) return r;
    if (!res.ok && !(res.status === 400 && REFUSED.test(json?.message ?? ""))) {
      const bad = failFromStatus("idexpress", res, text);
      if (bad) return bad;
    }
    const check = parseIdxCheck(json, waybill);
    if (check === "valid") {
      return digits
        ? fail("idexpress", "needs_input", "ID Express did not accept the phone digits saved for this parcel. Check the last 4 digits of the recipient's or sender's phone.", false)
        : fail("idexpress", "needs_input", "ID Express shows this parcel only with the last 4 digits of the recipient's or sender's phone. Add them in Edit.", false);
    }
    if (check === "invalid") return fail("idexpress", "not_found", "ID Express shows nothing for this waybill (unknown, or older than its tracking window).", true);
    return fail("idexpress", "unrecognized_response", "ID Express's check did not look as expected.", true);
  },
};
