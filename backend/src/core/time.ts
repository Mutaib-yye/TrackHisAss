/**
 * Time handling. Courier pages print local wall-clock times with no zone, so the zone comes from the courier's country
 * and, for Indonesia, from the event's location (WIB / WITA / WIT). Times are stored as ISO instants plus the zone name
 * used, so the dashboard can show them in the parcel's local time.
 */

export const TZ_IN = "Asia/Kolkata"; // IST, UTC+05:30, no DST
export const TZ_WIB = "Asia/Jakarta"; // UTC+07:00
export const TZ_WITA = "Asia/Makassar"; // UTC+08:00
export const TZ_WIT = "Asia/Jayapura"; // UTC+09:00

const OFFSET_MIN: Record<string, number> = {
  [TZ_IN]: 330,
  [TZ_WIB]: 420,
  [TZ_WITA]: 480,
  [TZ_WIT]: 540,
  UTC: 0,
  LOCAL: 0, // courier gave local time with no zone; shown as-is
};

export const ZONE_ABBR: Record<string, string> = {
  [TZ_IN]: "IST",
  [TZ_WIB]: "WIB",
  [TZ_WITA]: "WITA",
  [TZ_WIT]: "WIT",
  UTC: "UTC",
  LOCAL: "local time",
};

const WITA_PLACES =
  /\b(bali|denpasar|badung|gianyar|tabanan|buleleng|lombok|mataram|ntb|nusa tenggara|ntt|kupang|flores|sumbawa|bima|makassar|sulawesi|manado|palu|kendari|gorontalo|mamuju|kalimantan selatan|kalsel|banjarmasin|banjarbaru|kalimantan timur|kaltim|samarinda|balikpapan|bontang|kalimantan utara|kaltara|tarakan|labuan bajo|ende|maumere)\b/i;
const WIT_PLACES = /\b(papua|jayapura|sorong|manokwari|merauke|timika|biak|nabire|wamena|fakfak|maluku|ambon|ternate|tual|tidore|halmahera|sofifi)\b/i;

/** The zone for an Indonesian event location. WIB unless the place clearly lies in WITA or WIT. */
export function indonesiaZone(location: string | null | undefined): string {
  const l = location || "";
  if (WIT_PLACES.test(l)) return TZ_WIT;
  if (WITA_PLACES.test(l)) return TZ_WITA;
  return TZ_WIB;
}

export function zoneFor(country: "IN" | "ID" | "INTL", location?: string | null): string | null {
  if (country === "IN") return TZ_IN;
  if (country === "ID") return indonesiaZone(location);
  return null;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, januari: 1,
  feb: 2, february: 2, februari: 2, peb: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, agu: 8, agt: 8, agustus: 8, ags: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, okt: 10, oktober: 10,
  nov: 11, november: 11, nop: 11, nopember: 11,
  dec: 12, december: 12, des: 12, desember: 12,
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** Wall-clock parts in a known zone → ISO instant. Returns null for impossible dates. */
export function wallToIso(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): string | null {
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h >= 0 && h <= 23 && mi >= 0 && mi <= 59 && s >= 0 && s <= 59)) return null;
  const off = OFFSET_MIN[zone];
  if (off === undefined) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s) - off * 60_000;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCDate() !== d) return null; // 31 Feb etc.
  return new Date(ms).toISOString();
}

/**
 * Parses the date and time formats courier pages print, in English or Bahasa Indonesia:
 * 2026-12-18 14:05[:09], 18-12-2026 14:05, 18/12/2026 2:05 PM, 18 Dec 2026 14:05, 18 Des 2026, 14:05,
 * Dec 18, 2026 2:05 PM, Kamis, 18 Desember 2026 14.05 WIB.
 * Day-first is assumed for numeric dates (India and Indonesia both write day first).
 * An explicit zone in the text (WIB, WITA, WIT, IST, +07:00, Z) wins over the default.
 * Returns null when no full date is found, so nothing is invented.
 */
export function parseCourierTime(text: string, defaultZone: string | null): { iso: string; zone: string } | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, " ").trim();

  // ISO with an explicit offset or Z: trust it.
  const isoOff = t.match(/\b(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})\b/);
  if (isoOff) {
    const d = new Date(isoOff[0].replace(" ", "T"));
    if (!Number.isNaN(d.getTime())) return { iso: d.toISOString(), zone: defaultZone || "UTC" };
  }

  const tt = t.replace(/(\d{4}-\d{1,2}-\d{1,2})T(?=\d)/, "$1 ").replace(/(\d{1,2}:\d{2}:\d{2})\.\d+/, "$1");
  let zone = defaultZone;
  if (/\bWITA\b/i.test(t)) zone = TZ_WITA;
  else if (/\bWIT\b/i.test(t)) zone = TZ_WIT;
  else if (/\bWIB\b/i.test(t)) zone = TZ_WIB;
  else if (/\bIST\b/.test(t)) zone = TZ_IN;
  if (!zone) return null;

  let y: number | undefined, mo: number | undefined, d: number | undefined;
  let m: RegExpMatchArray | null;
  let dateText = "";
  if ((m = tt.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/))) {
    y = +m[1]; mo = +m[2]; d = +m[3];
  } else if ((m = tt.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/))) {
    d = +m[1]; mo = +m[2]; y = +m[3];
  } else if ((m = tt.match(/\b(\d{1,2})[-\s]([A-Za-z]{3,9})\.?[-\s,]+(\d{4})\b/))) {
    d = +m[1]; mo = MONTHS[m[2].toLowerCase()]; y = +m[3];
  } else if ((m = tt.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/))) {
    mo = MONTHS[m[1].toLowerCase()]; d = +m[2]; y = +m[3];
  } else if ((m = tt.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2})\b/))) {
    d = +m[1]; mo = +m[2]; y = 2000 + +m[3];
  }
  if (m) dateText = m[0];
  const time = (dateText ? tt.replace(dateText, " ") : tt).match(/\b(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d])/i);
  let h = 0, mi = 0, s = 0;
  if (time) {
    h = Number(time[1]);
    mi = Number(time[2]);
    s = time[3] ? Number(time[3]) : 0;
    const ap = time[4]?.toLowerCase().replace(/\./g, "");
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
  }

  if (!y || !mo || !d) return null;
  // Never trust a time-of-day number as part of the date (e.g. "14.05" must not become a date).
  const iso = wallToIso(y, mo, d, h, mi, s, zone);
  return iso ? { iso, zone } : null;
}

/** Formats an ISO instant in a zone for display, e.g. "18 Dec 2026, 14:05 WIB". */
export function formatInZone(iso: string, zone: string | null): string {
  const z = zone && OFFSET_MIN[zone] !== undefined ? zone : "UTC";
  const ms = Date.parse(iso) + OFFSET_MIN[z] * 60_000;
  const d = new Date(ms);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} ${ZONE_ABBR[z]}`;
}
