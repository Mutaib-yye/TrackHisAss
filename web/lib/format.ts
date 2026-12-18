import type { Status } from "./types";

export const STATUS_LABEL: Record<Status, string> = {
  LABEL_CREATED: "Label created", PICKED_UP: "Picked up", ACCEPTED: "Accepted", IN_TRANSIT: "In transit",
  ARRIVED_AT_FACILITY: "At facility", DEPARTED_FACILITY: "Left facility", CUSTOMS_CLEARANCE: "In customs", CUSTOMS_HOLD: "Held at customs",
  OUT_FOR_DELIVERY: "Out for delivery", DELIVERY_ATTEMPTED: "Delivery attempted", DELIVERY_FAILED: "Delivery failed", DELIVERED: "Delivered",
  RETURN_TO_ORIGIN: "Returning", RETURN_IN_TRANSIT: "Return in transit", RETURNED_TO_SENDER: "Returned", CANCELLED: "Cancelled",
  EXCEPTION: "Problem", UNKNOWN: "No data yet",
};

export type Tone = "green" | "blue" | "violet" | "amber" | "red" | "zinc";
export function tone(s: Status): Tone {
  if (s === "DELIVERED") return "green";
  if (s === "OUT_FOR_DELIVERY") return "violet";
  if (["DELIVERY_ATTEMPTED", "CUSTOMS_HOLD", "RETURN_TO_ORIGIN", "RETURN_IN_TRANSIT"].includes(s)) return "amber";
  if (["DELIVERY_FAILED", "EXCEPTION", "CANCELLED", "RETURNED_TO_SENDER"].includes(s)) return "red";
  if (s === "UNKNOWN") return "zinc";
  return "blue";
}

export const TONE_CLASS: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-400",
  blue: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-500/10 dark:text-sky-400",
  violet: "bg-violet-50 text-violet-700 ring-violet-600/20 dark:bg-violet-500/10 dark:text-violet-400",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-400",
  red: "bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-500/10 dark:text-rose-400",
  zinc: "bg-zinc-100 text-zinc-600 ring-zinc-500/20 dark:bg-zinc-800 dark:text-zinc-400",
};
export const TONE_BAR: Record<Tone, string> = { green: "bg-emerald-500", blue: "bg-sky-500", violet: "bg-violet-500", amber: "bg-amber-500", red: "bg-rose-500", zinc: "bg-zinc-300 dark:bg-zinc-700" };

/** 0–5 steps along the normal path. Problems keep the step reached before them where we can tell; returns show 0. */
export function progressStep(s: Status): number {
  switch (s) {
    case "LABEL_CREATED": case "ACCEPTED": return 1;
    case "PICKED_UP": return 2;
    case "IN_TRANSIT": case "ARRIVED_AT_FACILITY": case "DEPARTED_FACILITY": case "CUSTOMS_CLEARANCE": case "CUSTOMS_HOLD": case "EXCEPTION": return 3;
    case "OUT_FOR_DELIVERY": case "DELIVERY_ATTEMPTED": case "DELIVERY_FAILED": return 4;
    case "DELIVERED": return 5;
    default: return 0;
  }
}

const ZONE_ABBR: Record<string, string> = { "Asia/Kolkata": "IST", "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT", UTC: "UTC" };

/** Courier event time, shown in the parcel's local zone (IST / WIB / WITA / WIT). */
export function eventTime(iso: string | null, zone: string | null): string {
  if (!iso) return "Time not given";
  const d = new Date(iso);
  if (zone === "LOCAL") {
    return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(d) + " local time";
  }
  const tz = zone && ZONE_ABBR[zone] ? zone : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const s = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(d);
  return `${s} ${ZONE_ABBR[tz] ?? ""}`.trim();
}

export function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 0) {
    const f = -s;
    if (f < 90) return "in a minute";
    if (f < 3600) return `in ${Math.round(f / 60)} min`;
    return `in ${Math.round(f / 3600)} h`;
  }
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const COUNTRY_LABEL: Record<string, string> = { IN: "India", ID: "Indonesia", INTL: "International" };
export const COUNTRY_FLAG: Record<string, string> = { IN: "🇮🇳", ID: "🇮🇩", INTL: "🌐" };

export const SOURCE_LABEL: Record<string, string> = { public_lookup: "courier website", official_api: "courier API", manual: "pasted by you" };
