/**
 * Ekart public lookup. Class A (no key, no login, no CAPTCHA). Switched off until the owner records a terms review.
 *
 * It makes the same two requests Ekart's own tracking page makes in a browser:
 *   1. GET  https://ekartlogistics.com/ekartlogistics-web/shipmenttrack/<id>   (the public page; gives session cookies
 *      and the page's csrf-token meta tag)
 *   2. POST https://ekartlogistics.com/ekartlogistics-web-routes-api/ekartlogistics-web-proxy/trackings/v2
 *      body {"tracking_ids": "<id>"} with that token and those cookies.
 * The answer is keyed by tracking id: { "<ID>": { shipmentTrackingDetails: [{ statusDetails, date (epoch ms), city }],
 * expectedDeliveryDate } }, oldest scan first. An empty object means Ekart shows nothing for the number.
 * Request flow and field names were cross-checked against a public open-source tracker; this file is written from
 * scratch. Not live-tested: the build machine cannot reach Ekart. Anything unexpected is reported, never guessed.
 */
import { classify } from "../../core/status.js";
import { TZ_IN } from "../../core/time.js";
import type { TrackingEvent } from "../../core/types.js";
import type { CourierAdapter } from "../types.js";
import { fail, failFromStatus } from "../util.js";

export const EKART_BASE = "https://ekartlogistics.com";
export const EKART_PAGE = (id: string) => `${EKART_BASE}/ekartlogistics-web/shipmenttrack/${encodeURIComponent(id)}`;
export const EKART_API = `${EKART_BASE}/ekartlogistics-web-routes-api/ekartlogistics-web-proxy/trackings/v2`;

function cookiesFrom(res: Response): string {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return list.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
}

function csrfFrom(html: string): string | null {
  const tags = html.match(/<meta[^>]+name=["']csrf-token["'][^>]*>/gi) ?? [];
  if (tags.length !== 1) return null;
  const m = tags[0].match(/content=["']([^"']{1,2000})["']/i);
  return m ? m[1] : null;
}

export function parseEkart(json: unknown, trackingNumber: string): { events: TrackingEvent[]; estimatedDelivery: string | null } | "empty" | null {
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const keys = Object.keys(json);
  if (!keys.length) return "empty";
  if (keys.length !== 1 || keys[0].toUpperCase() !== trackingNumber.toUpperCase()) return null;
  const ship = (json as Record<string, any>)[keys[0]];
  const rows = ship?.shipmentTrackingDetails;
  if (!Array.isArray(rows)) return null;
  if (!rows.length) return "empty";
  const events: TrackingEvent[] = [];
  for (const r of rows) {
    const desc = typeof r?.statusDetails === "string" ? r.statusDetails.trim() : "";
    const ms = typeof r?.date === "number" && Number.isSafeInteger(r.date) && r.date >= 1e12 ? r.date : null;
    if (!desc || ms === null) continue; // no readable time or wording: not turned into an event
    events.push({
      occurredAt: new Date(ms).toISOString(),
      timeZone: TZ_IN,
      description: desc.slice(0, 1000),
      location: typeof r.city === "string" && r.city.trim() ? r.city.trim().slice(0, 200) : null,
      rawStatus: desc.slice(0, 1000),
      status: classify(desc),
      source: "public_lookup",
    });
  }
  if (!events.length) return null;
  events.reverse(); // newest first, like every other adapter
  const eta = typeof ship.expectedDeliveryDate === "number" && ship.expectedDeliveryDate >= 1e12 ? new Date(ship.expectedDeliveryDate).toISOString() : null;
  return { events, estimatedDelivery: eta };
}

export const ekartAdapter: CourierAdapter = {
  courierId: "ekart",
  method: "public_lookup",
  async track(trackingNumber, ctx) {
    const page = await ctx.http(EKART_PAGE(trackingNumber), { headers: { Accept: "text/html" } });
    const html = await page.text();
    const pageBad = failFromStatus("ekart", page, html);
    if (pageBad) return pageBad;
    const token = csrfFrom(html);
    if (!token) return fail("ekart", "unrecognized_response", "Ekart's tracking page did not look as expected (no session token).", true);
    const cookie = cookiesFrom(page);
    const res = await ctx.http(EKART_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "csrf-token": token, ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify({ tracking_ids: trackingNumber }),
    });
    const text = await res.text();
    if (res.status === 205) return fail("ekart", "unrecognized_response", "Ekart asked for a fresh page session; will try again later.", true);
    const bad = failFromStatus("ekart", res, text);
    if (bad) return bad;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail("ekart", "unrecognized_response", "Ekart answered with something other than JSON.", true);
    }
    const parsed = parseEkart(json, trackingNumber);
    if (parsed === "empty") return fail("ekart", "not_found", "Ekart shows nothing for this number yet.", true);
    if (!parsed) return fail("ekart", "unrecognized_response", "Ekart's answer did not contain readable scans for this number.", true);
    return {
      ok: true, courierId: "ekart", trackingNumber, rawStatus: parsed.events[0]?.rawStatus ?? null,
      events: parsed.events, estimatedDelivery: parsed.estimatedDelivery, origin: null, destination: null, raw: json,
    };
  },
};
