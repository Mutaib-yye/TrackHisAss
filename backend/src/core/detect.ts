/**
 * Courier detection. Format patterns only: no network calls, so detection never queries every courier.
 * - Country context (a hint from the user or the dashboard filter) lowers candidates from other countries.
 * - Manual corrections are remembered by number "shape" (prefix letters + digit count) and outrank patterns next time.
 * - Results are ranked by confidence. When the top two are close, the result is marked ambiguous so the UI can ask.
 */
import { COURIERS, getCourier } from "./registry.js";
import type { Country, DetectionCandidate } from "./types.js";

export function normalizeNumber(raw: string): string {
  return raw.replace(/[\s\-_.]/g, "").toUpperCase();
}

/** "JP1234567890" -> "JP#10"; "SPXID012345678901" -> "SPXID#12"; "1Z999..." -> "1Z#…" keeps a leading digit run then letters. */
export function numberShape(n: string): string {
  const m = n.match(/^([A-Z]*)(\d*)(.*)$/);
  if (!m) return n;
  const [, letters, digits, rest] = m;
  const restShape = rest.replace(/\d+/g, (s) => `#${s.length}`);
  return `${letters}#${digits.length}${restShape}`;
}

export interface LearnedOverride {
  shape: string;
  courierId: string;
  count: number;
}

export interface DetectionResult {
  number: string;
  candidates: DetectionCandidate[];
  best: DetectionCandidate | null;
  ambiguous: boolean;
}

export function detect(raw: string, opts: { countryHint?: Country | null; learned?: LearnedOverride[] } = {}): DetectionResult {
  const number = normalizeNumber(raw);
  const scores = new Map<string, DetectionCandidate>();
  const add = (c: DetectionCandidate) => {
    const prev = scores.get(c.courierId);
    if (!prev || c.confidence > prev.confidence) scores.set(c.courierId, c);
  };

  if (number.length >= 6 && number.length <= 40 && /^[A-Z0-9]+$/.test(number)) {
    for (const courier of COURIERS) {
      for (const pat of courier.patterns) {
        if (!pat.re.test(number)) continue;
        let conf = pat.confidence;
        if (opts.countryHint && courier.country !== opts.countryHint && courier.country !== "INTL") conf *= 0.45;
        if (opts.countryHint && courier.country === opts.countryHint) conf = Math.min(1, conf + 0.1);
        add({ courierId: courier.id, confidence: round(conf), reason: pat.note });
      }
    }
    const shape = numberShape(number);
    const learned = (opts.learned || []).filter((l) => l.shape === shape && getCourier(l.courierId));
    const total = learned.reduce((s, l) => s + l.count, 0);
    for (const l of learned) {
      const share = l.count / total;
      add({ courierId: l.courierId, confidence: round(Math.min(0.99, 0.8 + 0.19 * share)), reason: `you chose this courier for ${shape} numbers before` });
    }
  }

  const candidates = [...scores.values()].sort((a, b) => b.confidence - a.confidence);
  const best = candidates[0] ?? null;
  const ambiguous = !best || best.confidence < 0.6 || (candidates.length > 1 && best.confidence - candidates[1].confidence < 0.15);
  return { number, candidates, best, ambiguous };
}

const round = (n: number) => Math.round(n * 100) / 100;
