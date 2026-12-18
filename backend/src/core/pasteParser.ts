/**
 * "Paste result" fallback: the person opens the courier's own page (solving any CAPTCHA themselves, as any visitor does),
 * selects the tracking history and pastes it here. This turns that text into timeline events.
 *
 * Rules: an event needs a real date found in the text. Lines with no date are attached to the event above them as
 * detail, or dropped if they come before the first dated line (page headers, menus). Nothing is invented: no date,
 * no event. The full pasted text is kept separately as the raw record.
 */
import { classify, dedupe } from "./status.js";
import { indonesiaZone, parseCourierTime, TZ_IN } from "./time.js";
import type { Country, TrackingEvent } from "./types.js";

const DATE_HINT = /(\d{4}-\d{1,2}-\d{1,2})|(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})|(\d{1,2}[-\s][A-Za-z]{3,9}\.?[-\s,]+\d{4})|([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})/;
const TIME_ONLY = /^\s*(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(am|pm|wib|wita|wit|ist)?\s*$/i;
const DAY_NAME = /^(mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu)[,.]?\s*/i;
const NOISE = /^(track(ing)?( your)?( shipment| parcel| order)?|lacak( paket| kiriman)?|cek resi|status|date|time|tanggal|waktu|keterangan|description|location|lokasi|history|riwayat|copy|share|back|kembali)\s*:?$/i;

function zoneDefault(country: Country, text: string): string | null {
  if (country === "IN") return TZ_IN;
  if (country === "ID") return indonesiaZone(text);
  return null;
}

function stripDateTime(line: string): string {
  return line
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}([T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?/g, " ")
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, " ")
    .replace(/\b\d{1,2}[-\s][A-Za-z]{3,9}\.?[-\s,]+\d{4}\b/g, " ")
    .replace(/\b[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}\b/g, " ")
    .replace(/\b\d{1,2}[:.]\d{2}([:.]\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?/gi, " ")
    .replace(/\b(WIB|WITA|WIT|IST|GMT[+-]?\d*|UTC)\b/g, " ")
    .replace(DAY_NAME, "")
    .replace(/^[\s,|:–—-]+|[\s,|:–—-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extractLocation(text: string): { description: string; location: string | null } {
  let m = text.match(/\b(?:location|lokasi|origin|destinasi|tujuan)\s*[:\-]\s*([^|;\n]+)$/i);
  if (m) return { description: text.slice(0, m.index).replace(/[\s,|;–—-]+$/, "").trim() || text, location: m[1].trim() };
  m = text.match(/\[([^\]]{2,60})\]\s*$/);
  if (m) return { description: text.slice(0, m.index).trim() || text, location: m[1].trim() };
  m = text.match(/\s[|–—]\s([A-Z][A-Za-z .()/'-]{2,50})$/);
  if (m) return { description: text.slice(0, m.index).trim(), location: m[1].trim() };
  return { description: text, location: null };
}

export interface PasteParseResult {
  events: TrackingEvent[];
  skippedLines: number;
}

export function parsePastedHistory(text: string, country: Country): PasteParseResult {
  const lines = text
    .replace(/\r/g, "")
    .split(/\n|\t{2,}/)
    .map((l) => l.replace(/\t/g, " | ").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  type Draft = { when: string; detail: string[] };
  const drafts: Draft[] = [];
  let skipped = 0;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (NOISE.test(line)) {
      skipped++;
      continue;
    }
    if (DATE_HINT.test(line)) {
      // A date on its own line followed by a time on its own line: join them.
      if (!/\d{1,2}[:.]\d{2}/.test(line) && i + 1 < lines.length && TIME_ONLY.test(lines[i + 1])) {
        line = `${line} ${lines[i + 1]}`;
        i++;
      }
      const rest = stripDateTime(line);
      drafts.push({ when: line, detail: rest ? [rest] : [] });
    } else if (drafts.length) {
      if (drafts[drafts.length - 1].detail.length < 4) drafts[drafts.length - 1].detail.push(line);
      else skipped++;
    } else {
      skipped++;
    }
  }

  const events: TrackingEvent[] = [];
  for (const d of drafts) {
    const joined = d.detail.join(" | ").trim();
    if (!joined) {
      skipped++;
      continue;
    }
    const { description, location } = extractLocation(joined);
    const t = parseCourierTime(d.when, zoneDefault(country, `${d.when} ${joined}`));
    if (!t) {
      skipped++;
      continue;
    }
    events.push({
      occurredAt: t.iso,
      timeZone: t.zone,
      description,
      location,
      rawStatus: joined,
      status: classify(description),
      source: "manual",
    });
  }
  return { events: dedupe(events), skippedLines: skipped };
}
