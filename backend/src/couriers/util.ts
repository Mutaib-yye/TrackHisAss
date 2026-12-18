/**
 * Helpers shared by adapters: turning HTTP responses into honest failures, and a defensive extractor for JSON
 * responses whose exact shape has not been confirmed. The extractor only returns events it can read a date AND a
 * description from; otherwise the adapter reports unrecognized_response instead of guessing.
 */
import { classify } from "../core/status.js";
import { parseCourierTime } from "../core/time.js";
import type { AdapterFailure, AdapterErrorCode, TrackingEvent } from "../core/types.js";

export function fail(courierId: string, code: AdapterErrorCode, message: string, retryable: boolean): AdapterFailure {
  return { ok: false, courierId, code, message, retryable };
}

export function failFromStatus(courierId: string, res: Response, bodyText = ""): AdapterFailure | null {
  if (res.ok) {
    if (/captcha|recaptcha|hcaptcha|cf-challenge|are you a robot|verify you are human/i.test(bodyText) && !/^\s*[{[]/.test(bodyText))
      return fail(courierId, "captcha_required", "The courier asked for a human check. Use the courier page and paste the result.", false);
    return null;
  }
  if (res.status === 404) return fail(courierId, "not_found", "The courier has no record of this number yet.", true);
  if (res.status === 401) return fail(courierId, "credentials_missing", "The courier rejected the API credentials.", false);
  if (res.status === 429) return fail(courierId, "rate_limited", "The courier asked us to slow down.", true);
  if (res.status === 403) return fail(courierId, "blocked", "The courier refused the request.", false);
  if (res.status >= 500) return fail(courierId, "network", `The courier's server returned an error (${res.status}).`, true);
  return fail(courierId, "unrecognized_response", `Unexpected response status ${res.status}.`, true);
}

const DATE_KEY = /(date|time|timestamp|datetime|tanggal|waktu)/i;
const DESC_KEY = /(status|desc|description|remark|remarks|activity|event|message|keterangan|scan|detail)/i;
const LOC_KEY = /(location|city|hub|place|lokasi|kota|branch|station|facility)/i;

function stringFields(o: Record<string, unknown>) {
  return Object.entries(o).filter(([, v]) => typeof v === "string" && (v as string).trim()) as [string, string][];
}

/** Finds the first array of objects that look like scan events and reads them. */
export function extractEventsFromJson(json: unknown, zone: string | null, source: TrackingEvent["source"]): TrackingEvent[] | null {
  const arrays: Record<string, unknown>[][] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      const objs = v.filter((x) => x && typeof x === "object" && !Array.isArray(x)) as Record<string, unknown>[];
      if (objs.length && objs.length === v.length) arrays.push(objs);
      v.forEach((x) => walk(x, depth + 1));
    } else Object.values(v as object).forEach((x) => walk(x, depth + 1));
  };
  walk(json, 0);
  for (const arr of arrays) {
    const events: TrackingEvent[] = [];
    for (const o of arr) {
      const fields = stringFields(o);
      const dateF = fields.filter(([k]) => DATE_KEY.test(k));
      const descF = fields.find(([k]) => DESC_KEY.test(k) && !DATE_KEY.test(k));
      const locF = fields.find(([k]) => LOC_KEY.test(k));
      if (!dateF.length || !descF) continue;
      const when = dateF.map(([, v]) => v).join(" ");
      const t = parseCourierTime(when, zone);
      if (!t) continue;
      events.push({
        occurredAt: t.iso,
        timeZone: t.zone,
        description: descF[1].trim(),
        location: locF ? locF[1].trim() : null,
        rawStatus: descF[1].trim(),
        status: classify(descF[1]),
        source,
      });
    }
    if (events.length && events.length >= Math.ceil(arr.length / 2)) return events;
  }
  return null;
}
