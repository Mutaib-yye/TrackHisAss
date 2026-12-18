/**
 * Unified status engine. Deterministic: the same courier text always maps to the same status.
 * English and Bahasa Indonesia. When nothing matches clearly, the answer is UNKNOWN.
 * Order matters: returns and problems are tested before progress, and DELIVERED needs a clear delivery line
 * (a parcel "delivered to the hub" is not delivered).
 */
import type { Status, TrackingEvent } from "./types.js";

const HUB_WORDS = "hub|sorting|sortir|dc|facility|branch|warehouse|station|gateway|gudang|agen|counter|drop ?point|cabang|kantor|origin|destination|pickup hub|delivery center|delivery centre";

type Rule = [Status, RegExp];

const RULES: Rule[] = [
  ["CANCELLED", /\b(shipment|order|pesanan|pengiriman|awb)\s+(is\s+|has been\s+|telah\s+|sudah\s+)?(cancel+ed|dibatalkan)\b|\bcancel+ed\b|\bdibatalkan\b/i],
  ["RETURNED_TO_SENDER", /\b(returned|delivered)\s+to\s+(the\s+)?(sender|shipper|seller|merchant|origin|consignor)\b|\brto\s+delivered\b|\b(retur|paket)\s+(telah\s+|sudah\s+)?(diterima|sampai)\s+(oleh\s+|di\s+)?(pengirim|penjual|seller)|\btelah\s+dikembalikan\s+ke\s+pengirim\b/i],
  ["RETURN_IN_TRANSIT", /\brto\s+(in[- ]?transit|dispatched|bagged|received|connected|out)\b|\breturn\s+(in[- ]?transit|shipment|dispatched)\b|\b(dalam\s+proses\s+retur|proses\s+retur|retur\s+dalam\s+perjalanan|sedang\s+dikembalikan)\b/i],
  ["RETURN_TO_ORIGIN", /\brto\b|return(ed|ing)?\s+to\s+(the\s+)?(origin|sender|shipper|seller)|\breturn\s+initiated\b|\b(dikembalikan|diretur|retur\s+ke|kembali\s+ke\s+pengirim)\b/i],
  ["CUSTOMS_HOLD", /\b(held|hold|on hold|detained|ditahan)\b.*\b(customs|bea\s*cukai)\b|\b(customs|bea\s*cukai)\b.*\b(held|hold|detained|ditahan|tertahan|pending documents)\b/i],
  ["CUSTOMS_CLEARANCE", /\bcustoms\b|\bbea\s*cukai\b|\bclearance\b/i],
  ["DELIVERY_FAILED", /\bundeliver(ed|able)\b|\bdelivery\s+failed\b|\bcould not be delivered\b|\bunable to deliver\b|\b(gagal\s+(kirim|dikirim|antar|diantar|pengiriman))\b|\bpengiriman\s+gagal\b/i],
  ["DELIVERY_ATTEMPTED", /\b(delivery\s+)?attempt(ed)?\b|\b(consignee|customer|receiver|recipient)\s+(not\s+available|unavailable|refused|not\s+reachable|not\s+responding)\b|\brefused\s+by\b|\bdoor\s*lock|\bpremises\s+closed\b|\bpenerima\s+tidak\b|\balamat\s+tidak\s+(ditemukan|lengkap|jelas)\b|\bditolak\b|\brumah\s+(kosong|tutup)\b|\bpengiriman\s+tertunda\b/i],
  [
    "DELIVERED",
    new RegExp(
      String.raw`\b(has been|was|successfully|is)\s+delivered\b(?!\s+to\s+(the\s+)?(${HUB_WORDS}))` +
        String.raw`|^\s*delivered\b(?!\s+to\s+(the\s+)?(${HUB_WORDS}))` +
        String.raw`|\b(shipment|parcel|package|item|order|consignment)\s+delivered\b(?!\s+to\s+(the\s+)?(${HUB_WORDS}))` +
        String.raw`|\bdelivered\s+to\s+(the\s+)?(customer|consignee|recipient|receiver|buyer|addressee|security|neighbou?r|family|reception)` +
        String.raw`|\bditerima\s+oleh\s+(?!.*\b(${HUB_WORDS})\b)` +
        String.raw`|\b(paket|pesanan|kiriman)\s+(telah|sudah)\s+(diterima|sampai\s+di\s+alamat)(?!\s+di\s+(${HUB_WORDS}))` +
        String.raw`|\bterkirim\b|\bberhasil\s+(dikirim|diantar|diterima)\b|\bproof of delivery\b`,
      "i",
    ),
  ],
  ["OUT_FOR_DELIVERY", /\bout\s+for\s+delivery\b|\bofd\b|\bwith\s+(the\s+)?(delivery\s+)?(courier|agent|rider|associate|executive)\s+for\s+delivery\b|\bdispatched\s+for\s+delivery\b|\bitem\s+out\s+for\s+delivery\b|\bsedang\s+(diantar|dikirim\s+ke\s+alamat|dalam\s+pengantaran)\b|\bdalam\s+pengantaran\b|\bdibawa\s+(oleh\s+)?kurir\b|\bkurir\s+(sedang\s+)?(menuju|mengantar)\b|\bproses\s+pengantaran\b|\bwith\s+delivery\s+courier\b/i],
  ["ARRIVED_AT_FACILITY", new RegExp(String.raw`\b(arrived|reached|received|in[- ]?scan(ned)?|inscan)\b.*\b(at|in)\b|\b(tiba|sampai|diterima)\s+di\s+(${HUB_WORDS}|transit|lokasi)\b|\bitem\s+received\b|\bdelivered\s+to\s+(the\s+)?(${HUB_WORDS})`, "i")],
  ["DEPARTED_FACILITY", /\b(departed|dispatched|left|forwarded|despatched|outscan(ned)?|bag(ged)?\s+dispatched|connected)\b|\b(berangkat|diberangkatkan|dikirim\s+dari|diteruskan|keluar\s+dari)\b|\bitem\s+dispatched\b/i],
  ["PICKED_UP", /\bpicked\s*up\b|\bpickup\s+(done|completed|success(ful)?)\b|\bshipment\s+picked\b|\b(telah\s+|sudah\s+)?di-?\s?pick\s?up\b|\bdiambil\s+(oleh\s+)?kurir\b|\bdijemput\b/i],
  ["ACCEPTED", /\b(item\s+)?booked\b|\baccepted\b|\bitem\s+accepted\b|\bshipment\s+received\s+from\s+(the\s+)?(shipper|seller)\b|\bditerima\s+(dari|oleh)\s+(pengirim|counter|agen)\b|\bdiserahkan\s+ke\s+(jasa\s+kirim|kurir)\b|\bhanded\s+(over\s+)?to\s+(the\s+)?(courier|carrier)\b/i],
  ["LABEL_CREATED", /\b(order|shipment|awb|label|manifest)\s+(has\s+been\s+)?(created|placed|generated|printed|manifested)\b|\bmanifested\b|\bshipment\s+(information|details?)\s+received\b|\bsoft\s*data\b|\bawaiting\s+pick\s?up\b|\bpesanan\s+dibuat\b|\bmenunggu\s+(pick\s?up|penjemputan|diserahkan)\b|\bpengirim\s+telah\s+mengatur\s+pengiriman\b/i],
  ["IN_TRANSIT", /\bin[- ]?transit\b|\btransit\b|\bon\s+the\s+way\b|\blinehaul\b|\bshipped\b|\bdalam\s+perjalanan\b|\bmenuju\b|\bsedang\s+dikirim\b|\bsorting\b|\bsortir\b|\bdiproses\b|\bprocessed\b|\bmoving\b/i],
  ["EXCEPTION", /\bexception\b|\bdamaged?\b|\blost\b|\bmisrouted\b|\bdelay(ed)?\b|\bhilang\b|\brusak\b|\bterlambat\b|\bkendala\b|\bmasalah\b/i],
];

/** Status of one courier line. UNKNOWN when nothing clearly matches. */
export function classify(text: string | null | undefined): Status {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (!t) return "UNKNOWN";
  for (const [status, re] of RULES) if (re.test(t)) return status;
  return "UNKNOWN";
}

/** Progress rank for normal forward movement. Problems and returns are not ranked. */
const RANK: Partial<Record<Status, number>> = {
  LABEL_CREATED: 1,
  ACCEPTED: 2,
  PICKED_UP: 3,
  IN_TRANSIT: 4,
  DEPARTED_FACILITY: 4,
  ARRIVED_AT_FACILITY: 4,
  CUSTOMS_CLEARANCE: 5,
  OUT_FOR_DELIVERY: 6,
  DELIVERED: 7,
};

const TERMINAL: Status[] = ["DELIVERED", "RETURNED_TO_SENDER", "CANCELLED"];
export const isTerminal = (s: Status) => TERMINAL.includes(s);

const PROBLEM: Status[] = ["DELIVERY_ATTEMPTED", "DELIVERY_FAILED", "CUSTOMS_HOLD", "EXCEPTION"];
const RETURNS: Status[] = ["RETURN_TO_ORIGIN", "RETURN_IN_TRANSIT", "RETURNED_TO_SENDER"];

/** Newest first, by time; events without a time keep their reported order after timed ones. */
export function sortNewestFirst<T extends { occurredAt: string | null }>(events: T[]): T[] {
  return events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const ta = a.e.occurredAt ? Date.parse(a.e.occurredAt) : NaN;
      const tb = b.e.occurredAt ? Date.parse(b.e.occurredAt) : NaN;
      if (Number.isNaN(ta) && Number.isNaN(tb)) return a.i - b.i;
      if (Number.isNaN(ta)) return 1;
      if (Number.isNaN(tb)) return -1;
      return tb - ta || a.i - b.i;
    })
    .map((x) => x.e);
}

/**
 * The shipment's overall status from its events.
 * - The newest event decides delivered, returns, cancellations and problems. A shipment is DELIVERED only when its newest
 *   event clearly says delivered, never from an older line.
 * - Once a return starts, later return lines keep it in the return family.
 * - Otherwise the furthest normal stage reached wins, so a late "sorting" rescan does not drag "out for delivery" back.
 * - With no classifiable events, UNKNOWN.
 */
export function overallStatus(events: Pick<TrackingEvent, "occurredAt" | "status">[]): Status {
  const sorted = sortNewestFirst(events);
  const known = sorted.filter((e) => e.status !== "UNKNOWN");
  if (!known.length) return "UNKNOWN";
  const newest = known[0].status;
  if (TERMINAL.includes(newest) || RETURNS.includes(newest) || PROBLEM.includes(newest)) return newest;
  if (known.some((e) => RETURNS.includes(e.status))) return "RETURN_IN_TRANSIT";
  let best: Status = newest;
  for (const e of known) {
    const r = RANK[e.status];
    if (r !== undefined && e.status !== "DELIVERED" && r > (RANK[best] ?? 0)) best = e.status;
  }
  return best;
}

/** Transitions that make no sense (a parcel moving again after delivery). Flagged, never auto-corrected. */
export function suspiciousTransitions(events: Pick<TrackingEvent, "occurredAt" | "status" | "description">[]): string[] {
  const oldestFirst = sortNewestFirst(events).reverse();
  const out: string[] = [];
  let deliveredAt: string | null = null;
  for (const e of oldestFirst) {
    if (e.status === "DELIVERED") deliveredAt = e.occurredAt;
    else if (deliveredAt && e.status !== "UNKNOWN" && !RETURNS.includes(e.status)) {
      out.push(`"${e.description}" comes after a delivered event (${deliveredAt}).`);
    }
  }
  return out;
}

/** Stable identity of an event for de-duplication: same time, same words, same place. */
export function eventKey(e: Pick<TrackingEvent, "occurredAt" | "description" | "location">): string {
  const norm = (s: string | null) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const t = e.occurredAt ? new Date(e.occurredAt).toISOString() : "notime";
  return `${t}|${norm(e.description)}|${norm(e.location)}`;
}

export function dedupe<T extends Pick<TrackingEvent, "occurredAt" | "description" | "location">>(events: T[]): T[] {
  const seen = new Set<string>();
  return events.filter((e) => {
    const k = eventKey(e);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Plain-English label for the dashboard. */
export const STATUS_LABEL: Record<Status, string> = {
  LABEL_CREATED: "Label created",
  PICKED_UP: "Picked up",
  ACCEPTED: "Accepted by courier",
  IN_TRANSIT: "In transit",
  ARRIVED_AT_FACILITY: "Arrived at facility",
  DEPARTED_FACILITY: "Left facility",
  CUSTOMS_CLEARANCE: "In customs",
  CUSTOMS_HOLD: "Held at customs",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERY_ATTEMPTED: "Delivery attempted",
  DELIVERY_FAILED: "Delivery failed",
  DELIVERED: "Delivered",
  RETURN_TO_ORIGIN: "Returning to sender",
  RETURN_IN_TRANSIT: "Return in transit",
  RETURNED_TO_SENDER: "Returned to sender",
  CANCELLED: "Cancelled",
  EXCEPTION: "Problem reported",
  UNKNOWN: "Status unclear",
};
